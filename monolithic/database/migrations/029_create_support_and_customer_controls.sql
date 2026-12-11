\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised support migration'; END IF;
END;
$guard$;

CREATE TABLE public.support_agents (
    user_id UUID PRIMARY KEY REFERENCES public.users(id),
    active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE public.support_cases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.users(id),
    category TEXT NOT NULL CHECK (category IN ('general','payment','complaint','fraud','escalation')),
    subject TEXT NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 120),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
    assigned_to UUID REFERENCES public.support_agents(user_id),
    transaction_id UUID REFERENCES public.transactions(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_case_owner ON public.support_cases(owner_id, created_at DESC);
CREATE TABLE public.support_case_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES public.support_cases(id),
    author_id UUID NOT NULL REFERENCES public.users(id),
    internal BOOLEAN NOT NULL DEFAULT FALSE,
    body TEXT NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX support_message_case ON public.support_case_messages(case_id,created_at,id);
CREATE TRIGGER support_append_only BEFORE UPDATE OR DELETE ON public.support_case_messages
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();

CREATE FUNCTION public.is_support_agent(p_actor UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $agent$
    SELECT EXISTS (
        SELECT 1 FROM public.support_agents a JOIN public.users u ON u.id = a.user_id
        WHERE a.user_id = p_actor AND a.active AND u.is_active
    )
$agent$;

CREATE FUNCTION public.open_support_case(p_actor UUID,p_category TEXT,p_subject TEXT,p_body TEXT,p_transaction UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $open$
DECLARE new_id UUID;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_actor AND is_active AND role = 'customer')
       OR (p_transaction IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM public.transactions t JOIN public.accounts a
               ON a.id IN (t.source_account_id,t.destination_account_id)
           WHERE t.id = p_transaction AND a.user_id = p_actor
       )) THEN RAISE EXCEPTION 'Support reference unavailable' USING ERRCODE = 'SP003'; END IF;
    INSERT INTO public.support_cases(owner_id,category,subject,transaction_id)
    VALUES(p_actor,p_category,btrim(p_subject),p_transaction) RETURNING id INTO new_id;
    INSERT INTO public.support_case_messages(case_id,author_id,body) VALUES(new_id,p_actor,btrim(p_body));
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES(p_actor,'SUPPORT_CASE_OPENED','support_case',new_id,jsonb_build_object('category',p_category),'success');
    RETURN new_id;
END;
$open$;

CREATE FUNCTION public.read_support_cases(p_actor UUID,p_case UUID DEFAULT NULL,p_queue BOOLEAN DEFAULT FALSE)
RETURNS TABLE(id UUID,category TEXT,subject TEXT,status TEXT,assigned BOOLEAN,transaction_id UUID,created_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $cases$
    SELECT c.id,c.category,c.subject,c.status,c.assigned_to IS NOT NULL,c.transaction_id,c.created_at
    FROM public.support_cases c
    WHERE (p_case IS NULL OR c.id = p_case)
      AND ((p_queue AND public.is_support_agent(p_actor) AND
            (c.assigned_to = p_actor OR c.assigned_to IS NULL))
           OR (NOT p_queue AND c.owner_id = p_actor AND EXISTS (
             SELECT 1 FROM public.users WHERE id = p_actor AND is_active AND role = 'customer'
           )))
    ORDER BY (c.category = 'fraud') DESC,c.created_at DESC,c.id LIMIT 100
$cases$;

CREATE FUNCTION public.read_support_messages(p_actor UUID,p_case UUID)
RETURNS TABLE(id UUID,body TEXT,sender TEXT,internal BOOLEAN,created_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $messages$
    SELECT m.id,m.body,CASE WHEN m.author_id = c.owner_id THEN 'customer' ELSE 'agent' END,m.internal,m.created_at
    FROM public.support_case_messages m JOIN public.support_cases c ON c.id = m.case_id
    WHERE c.id = p_case AND (
        (c.assigned_to = p_actor AND public.is_support_agent(p_actor))
        OR (c.owner_id = p_actor AND NOT m.internal AND EXISTS (
            SELECT 1 FROM public.users WHERE id = p_actor AND is_active AND role = 'customer'
        ))
    )
    ORDER BY m.created_at DESC,m.id DESC LIMIT 100
$messages$;

CREATE FUNCTION public.update_support_case(p_actor UUID,p_case UUID,p_action TEXT,p_body TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $update$
DECLARE c public.support_cases;
        agent BOOLEAN;
BEGIN
    SELECT * INTO c FROM public.support_cases WHERE id = p_case FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Case unavailable' USING ERRCODE = 'SP003'; END IF;
    agent := public.is_support_agent(p_actor);
    IF p_action = 'claim' AND agent AND c.assigned_to IS NULL AND c.status = 'open' THEN
        UPDATE public.support_cases SET assigned_to = p_actor,status = 'in_progress' WHERE id = p_case;
    ELSIF p_action = 'resolve' AND agent AND c.assigned_to = p_actor AND c.status = 'in_progress' THEN
        UPDATE public.support_cases SET status = 'resolved' WHERE id = p_case;
    ELSIF p_action = 'reopen' AND c.owner_id = p_actor AND c.status = 'resolved' AND EXISTS (
        SELECT 1 FROM public.users WHERE id = p_actor AND is_active AND role = 'customer'
    ) THEN
        UPDATE public.support_cases SET status = 'open',assigned_to = NULL WHERE id = p_case;
    ELSIF c.status <> 'resolved' AND (
        (p_action IN ('reply','note') AND agent AND c.assigned_to = p_actor)
        OR (p_action = 'reply' AND c.owner_id = p_actor AND EXISTS (
            SELECT 1 FROM public.users WHERE id = p_actor AND is_active AND role = 'customer'
        ))
    ) THEN
        INSERT INTO public.support_case_messages(case_id,author_id,internal,body)
        VALUES(p_case,p_actor,p_action = 'note',btrim(p_body));
    ELSE
        RAISE EXCEPTION 'Case action unavailable' USING ERRCODE = 'SP003';
    END IF;
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES(p_actor,'SUPPORT_CASE_ACTION','support_case',p_case,jsonb_build_object('action',p_action),'success');
END;
$update$;

CREATE FUNCTION public.list_security_sessions(p_actor UUID)
RETURNS TABLE(id UUID,created_at TIMESTAMPTZ,expires_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $sessions$
    SELECT s.id,s.created_at,s.expires_at FROM public.auth_sessions s
    JOIN public.users u ON u.id = s.user_id
    WHERE s.user_id = p_actor AND u.is_active AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
    ORDER BY s.created_at DESC LIMIT 100
$sessions$;

CREATE FUNCTION public.revoke_security_sessions(p_actor UUID,p_session UUID DEFAULT NULL)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $revoke$
DECLARE affected INTEGER;
BEGIN
    UPDATE public.auth_sessions SET revoked_at = clock_timestamp()
    WHERE user_id = p_actor AND (p_session IS NULL OR id = p_session)
      AND revoked_at IS NULL AND expires_at > statement_timestamp();
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected > 0 THEN
        INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
        VALUES(p_actor,'SECURITY_SESSION_REVOCATION','user',p_actor,jsonb_build_object('count',affected),'success');
    END IF;
    RETURN affected;
END;
$revoke$;

REVOKE ALL ON public.support_agents,public.support_cases,public.support_case_messages FROM PUBLIC,fintrans_app;
REVOKE ALL ON FUNCTION public.is_support_agent(UUID),public.open_support_case(UUID,TEXT,TEXT,TEXT,UUID),
    public.read_support_cases(UUID,UUID,BOOLEAN),public.read_support_messages(UUID,UUID),
    public.update_support_case(UUID,UUID,TEXT,TEXT),public.list_security_sessions(UUID),
    public.revoke_security_sessions(UUID,UUID) FROM PUBLIC,fintrans_app;
GRANT EXECUTE ON FUNCTION public.open_support_case(UUID,TEXT,TEXT,TEXT,UUID),
    public.read_support_cases(UUID,UUID,BOOLEAN),public.read_support_messages(UUID,UUID),
    public.update_support_case(UUID,UUID,TEXT,TEXT),public.list_security_sessions(UUID),
    public.revoke_security_sessions(UUID,UUID) TO fintrans_app;

COMMIT;
