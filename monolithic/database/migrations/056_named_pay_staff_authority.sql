\set ON_ERROR_STOP on
BEGIN;

ALTER TABLE public.users ADD COLUMN is_staff_actor boolean NOT NULL DEFAULT false;
ALTER TABLE public.users ADD CONSTRAINT staff_actor_cannot_have_credentials
    CHECK (NOT is_staff_actor OR (role='admin' AND password_hash='STAFF_ACTOR_NO_LOGIN'));

CREATE TABLE administration.pay_staff_authorities (
    staff_id uuid PRIMARY KEY REFERENCES administration.staff(id),
    actor_id uuid UNIQUE NOT NULL REFERENCES public.pay_dispute_authorities(user_id),
    capacity text NOT NULL CHECK (capacity IN ('reviewer','approver')),
    assigned_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Owner-maintained, verified employee/customer relationships. Do not infer these from email.
CREATE TABLE administration.staff_customer_conflicts (
    staff_id uuid REFERENCES administration.staff(id),
    customer_id uuid REFERENCES public.users(id),
    PRIMARY KEY(staff_id,customer_id)
);
ALTER TABLE administration.audit DROP CONSTRAINT audit_event_check;
ALTER TABLE administration.audit ADD CHECK(event IN ('provisioned','login_failed','login','logout','denied',
    'step_up','step_up_failed','suspension_requested','suspension_approved','pay_authority_assigned',
    'protected_pay_review','protected_pay_approval','settled_refund_review','settled_refund_outstanding','settled_refund_posted'));
CREATE UNIQUE INDEX pay_staff_audit_transition ON administration.audit(event,resource)
WHERE event IN ('protected_pay_review','protected_pay_approval','settled_refund_review',
                'settled_refund_outstanding','settled_refund_posted');

INSERT INTO administration.permissions VALUES ('pay.dispute.review'),('pay.dispute.approve');
INSERT INTO administration.role_permissions VALUES ('dispute','pay.dispute.review'),('approver','pay.dispute.approve');

CREATE FUNCTION administration.assign_pay_staff(p_staff uuid,p_capacity text,p_correlation uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,administration,pg_temp
AS $assign$
DECLARE actor uuid := gen_random_uuid();
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM administration.staff s WHERE s.id=p_staff AND s.suspended_at IS NULL
        AND ((s.role='dispute' AND p_capacity='reviewer') OR (s.role='approver' AND p_capacity='approver'))
    ) THEN RAISE EXCEPTION 'Named staff authority unavailable' USING ERRCODE='42501'; END IF;
    INSERT INTO public.users(id,email,full_name,password_hash,role,is_staff_actor)
    VALUES(actor,'pay-actor-'||actor||'@example.invalid','Named Pay staff actor','STAFF_ACTOR_NO_LOGIN','admin',true);
    INSERT INTO public.pay_dispute_authorities(user_id,capacity) VALUES(actor,p_capacity);
    INSERT INTO administration.pay_staff_authorities(staff_id,actor_id,capacity) VALUES(p_staff,actor,p_capacity);
    INSERT INTO administration.audit(actor,event,resource,correlation_id)
    VALUES(p_staff,'pay_authority_assigned',actor,p_correlation);
    RETURN actor;
END;
$assign$;
REVOKE ALL ON FUNCTION administration.assign_pay_staff(uuid,text,uuid) FROM PUBLIC;

CREATE FUNCTION administration.reject_staff_customer_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $deny$
BEGIN
    IF EXISTS (SELECT 1 FROM public.users WHERE id=NEW.user_id AND is_staff_actor) THEN
        RAISE EXCEPTION 'Staff actors cannot own customer accounts or sessions' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
END;
$deny$;
REVOKE ALL ON FUNCTION administration.reject_staff_customer_identity() FROM PUBLIC;
CREATE TRIGGER no_staff_customer_session BEFORE INSERT OR UPDATE OF user_id ON public.auth_sessions
FOR EACH ROW EXECUTE FUNCTION administration.reject_staff_customer_identity();
CREATE TRIGGER no_staff_customer_account BEFORE INSERT OR UPDATE OF user_id ON public.accounts
FOR EACH ROW EXECUTE FUNCTION administration.reject_staff_customer_identity();

CREATE OR REPLACE FUNCTION public.read_auth_identity(p_user uuid,p_session uuid)
RETURNS TABLE(role varchar(20)) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $identity$
    SELECT u.role FROM public.users u WHERE u.id=p_user AND u.is_active AND NOT u.is_staff_actor
      AND (p_session IS NULL OR EXISTS (
        SELECT 1 FROM public.auth_sessions s WHERE s.user_id=u.id AND s.id=p_session
          AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
      ))
$identity$;

CREATE OR REPLACE FUNCTION public.request_account_recovery(p_email TEXT,p_kind TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $request$
DECLARE customer UUID; request_id UUID;
BEGIN
    SELECT id INTO customer FROM public.users WHERE email = p_email AND is_active AND NOT is_staff_actor FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    IF EXISTS (SELECT 1 FROM public.account_recovery_requests WHERE user_id = customer AND kind = p_kind
        AND consumed_at IS NULL AND expires_at > clock_timestamp())
    THEN RETURN; END IF;
    INSERT INTO public.account_recovery_requests(user_id,kind) VALUES (customer,p_kind) RETURNING id INTO request_id;
    PERFORM public.record_account_recovery_event(customer,request_id,'ACCOUNT_RECOVERY_REQUESTED',p_kind,
        'A recovery request was received. Contact the Help Centre if you did not request it.');
END;
$request$;

-- Keep the existing financial bodies and their locks intact. Only the gated names
-- remain reachable from application roles. The four-argument legacy overload
-- continues to dispatch to the public five-argument entry point.
ALTER FUNCTION public.process_pay_dispute(uuid,uuid,text,text,numeric) RENAME TO process_pay_dispute_core;
ALTER FUNCTION public.process_settled_pay_refund(uuid,uuid,text) RENAME TO process_settled_pay_refund_core;
REVOKE ALL ON FUNCTION public.process_pay_dispute_core(uuid,uuid,text,text,numeric),
    public.process_settled_pay_refund_core(uuid,uuid,text) FROM PUBLIC,fintrans_app,fintrans_staff_runtime;

CREATE FUNCTION public.process_pay_dispute(p_actor uuid,p_operation uuid,p_step text,p_outcome text,p_refund numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $gate$
BEGIN
    IF NOT pg_has_role(session_user,'fintrans_staff_runtime','MEMBER')
       AND EXISTS (SELECT 1 FROM public.users WHERE id=p_actor AND is_staff_actor)
    THEN RAISE EXCEPTION 'Pay authority unavailable' USING ERRCODE='PD003'; END IF;
    PERFORM public.process_pay_dispute_core(p_actor,p_operation,p_step,p_outcome,p_refund);
END;
$gate$;
CREATE FUNCTION public.process_settled_pay_refund(p_actor uuid,p_operation uuid,p_step text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $gate$
BEGIN
    IF NOT pg_has_role(session_user,'fintrans_staff_runtime','MEMBER')
       AND EXISTS (SELECT 1 FROM public.users WHERE id=p_actor AND is_staff_actor)
    THEN RAISE EXCEPTION 'Pay authority unavailable' USING ERRCODE='PD003'; END IF;
    RETURN public.process_settled_pay_refund_core(p_actor,p_operation,p_step);
END;
$gate$;
REVOKE ALL ON FUNCTION public.process_pay_dispute(uuid,uuid,text,text,numeric),
    public.process_settled_pay_refund(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_pay_dispute(uuid,uuid,text,text,numeric),
    public.process_settled_pay_refund(uuid,uuid,text) TO fintrans_app;

CREATE FUNCTION administration.pay_staff_decision(
    p_token text,p_operation uuid,p_workflow text,p_step text,p_outcome text,p_refund numeric,p_correlation uuid
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,administration,pg_temp
AS $decision$
DECLARE operator record;
        result text;
        audit_event text;
BEGIN
    IF p_workflow IS NULL OR p_workflow NOT IN ('protected','settled') OR p_step IS NULL OR p_step NOT IN ('review','approve')
       OR ((p_workflow='settled' OR p_step='approve') AND (p_outcome IS NOT NULL OR p_refund IS NOT NULL))
    THEN RAISE EXCEPTION 'Invalid Pay decision' USING ERRCODE='22023'; END IF;

    SELECT s.id,a.actor_id INTO operator
    FROM administration.sessions x JOIN administration.staff s ON s.id=x.staff_id
    JOIN administration.pay_staff_authorities a ON a.staff_id=s.id
    JOIN public.pay_dispute_authorities legacy ON legacy.user_id=a.actor_id AND legacy.capacity=a.capacity
    WHERE x.digest=encode(sha256(convert_to(p_token,'UTF8')),'hex')
      AND x.revoked_at IS NULL AND s.suspended_at IS NULL
      AND x.created_at > clock_timestamp()-interval '30 minutes'
      AND x.last_seen_at > clock_timestamp()-interval '10 minutes'
      AND x.step_up_at > clock_timestamp()-interval '5 minutes'
      AND a.capacity=CASE p_step WHEN 'review' THEN 'reviewer' ELSE 'approver' END
      AND EXISTS (SELECT 1 FROM administration.role_permissions rp
                  WHERE rp.role=s.role AND rp.permission='pay.dispute.'||p_step)
    FOR SHARE OF s,a,legacy;
    IF NOT FOUND THEN RAISE EXCEPTION 'Staff Pay permission or recent MFA required' USING ERRCODE='42501'; END IF;

    IF EXISTS (
        SELECT 1 FROM administration.staff_customer_conflicts conflict
        JOIN public.pay_operations o ON o.id=p_operation
        JOIN public.pay_checkout_intents i ON i.id=o.intent_id
        JOIN public.pay_merchants m ON m.id=i.merchant_id
        WHERE conflict.staff_id=operator.id AND conflict.customer_id IN (o.payer_id,m.owner_id)
    ) THEN RAISE EXCEPTION 'Independent staff member required' USING ERRCODE='42501'; END IF;

    IF p_workflow='protected' THEN
        PERFORM public.process_pay_dispute(operator.actor_id,p_operation,p_step,p_outcome,p_refund);
        result := CASE p_step WHEN 'review' THEN 'reviewed' ELSE 'approved' END;
        audit_event := CASE p_step WHEN 'review' THEN 'protected_pay_review' ELSE 'protected_pay_approval' END;
    ELSE
        result := public.process_settled_pay_refund(operator.actor_id,p_operation,p_step);
        audit_event := CASE result WHEN 'reviewed' THEN 'settled_refund_review'
            WHEN 'outstanding' THEN 'settled_refund_outstanding' ELSE 'settled_refund_posted' END;
    END IF;
    INSERT INTO administration.audit(actor,event,resource,correlation_id)
    VALUES(operator.id,audit_event,p_operation,p_correlation) ON CONFLICT DO NOTHING;
    RETURN result;
END;
$decision$;
REVOKE ALL ON FUNCTION administration.pay_staff_decision(text,uuid,text,text,text,numeric,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION administration.pay_staff_decision(text,uuid,text,text,text,numeric,uuid) TO fintrans_staff_runtime;
COMMIT;
