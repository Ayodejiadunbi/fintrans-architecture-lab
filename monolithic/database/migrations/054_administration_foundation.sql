\set ON_ERROR_STOP on
BEGIN;

-- A dedicated LOGIN must be separately provisioned and granted this group.
DO $role$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='fintrans_staff_runtime') THEN
        CREATE ROLE fintrans_staff_runtime NOLOGIN;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='fintrans_staff_runtime'
               AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
       OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member='fintrans_staff_runtime'::regrole)
       OR pg_has_role('fintrans_app','fintrans_staff_runtime','MEMBER') THEN
        RAISE EXCEPTION 'Unsafe staff runtime role';
    END IF;
END;
$role$;
CREATE SCHEMA administration;
REVOKE ALL ON SCHEMA administration FROM PUBLIC;
GRANT USAGE ON SCHEMA administration TO fintrans_staff_runtime;

CREATE TABLE administration.roles (code text PRIMARY KEY, title text NOT NULL);
CREATE TABLE administration.permissions (code text PRIMARY KEY);
CREATE TABLE administration.role_permissions (
    role text REFERENCES administration.roles(code),
    permission text REFERENCES administration.permissions(code),
    PRIMARY KEY (role, permission)
);
CREATE TABLE administration.staff (
    id uuid PRIMARY KEY,
    email text NOT NULL UNIQUE CHECK (email = lower(email)),
    display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 120),
    role text NOT NULL REFERENCES administration.roles(code),
    password_hash text NOT NULL,
    encrypted_totp text NOT NULL,
    last_counter bigint NOT NULL DEFAULT -1,
    suspended_at timestamptz
);
CREATE TABLE administration.sessions (
    digest text PRIMARY KEY CHECK (digest ~ '^[0-9a-f]{64}$'),
    staff_id uuid NOT NULL REFERENCES administration.staff(id),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    step_up_at timestamptz,
    revoked_at timestamptz
);
CREATE INDEX staff_sessions ON administration.sessions(staff_id);

CREATE TABLE administration.audit (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor uuid REFERENCES administration.staff(id),
    event text NOT NULL CHECK (event IN ('provisioned','login_failed','login','logout','denied','step_up','step_up_failed','suspension_requested','suspension_approved')),
    resource uuid,
    correlation_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX staff_audit_time ON administration.audit(occurred_at DESC, id DESC);

CREATE TABLE administration.suspension_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    target uuid NOT NULL REFERENCES administration.staff(id),
    maker uuid NOT NULL REFERENCES administration.staff(id),
    approver uuid REFERENCES administration.staff(id),
    reason text NOT NULL CHECK (reason IN ('security_incident','employment_status','access_review')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    decided_at timestamptz,
    CHECK (maker <> target AND (approver IS NULL OR (approver <> maker AND approver <> target))),
    CHECK ((approver IS NULL) = (decided_at IS NULL))
);
CREATE UNIQUE INDEX pending_staff_suspension ON administration.suspension_requests(target) WHERE decided_at IS NULL;

INSERT INTO administration.roles VALUES
  ('super_admin','Super Administrator'), ('executive','Executive Management'),
  ('operations','Financial Operations Officer'), ('treasury','Treasury Officer'),
  ('compliance','Compliance Officer'), ('fraud','Fraud Analyst'),
  ('dispute','Dispute Officer'), ('approver','Senior Approver'),
  ('support','Customer Support Officer'), ('security','Security Administrator'),
  ('auditor','Auditor'), ('devops','DevOps Engineer');
INSERT INTO administration.permissions VALUES
  ('customers.read'),('transactions.read'),('compliance.read'),('audit.read'),
  ('staff.read'),('staff.suspension.request'),('staff.suspension.approve'),('health.read');
INSERT INTO administration.role_permissions VALUES
  ('super_admin','staff.read'),('super_admin','audit.read'),('super_admin','staff.suspension.request'),('super_admin','health.read'),
  ('executive','transactions.read'),('executive','health.read'),
  ('operations','customers.read'),('operations','transactions.read'),
  ('treasury','transactions.read'),('treasury','health.read'),
  ('compliance','customers.read'),('compliance','compliance.read'),
  ('fraud','transactions.read'),('fraud','audit.read'),
  ('approver','staff.read'),('approver','staff.suspension.approve'),
  ('security','staff.read'),('security','staff.suspension.request'),('security','audit.read'),
  ('auditor','audit.read'),('devops','health.read');

-- Explicit, minimised projections. No account numbers, identity material or balances.
CREATE VIEW administration.customers WITH (security_barrier=true) AS
SELECT u.id, u.full_name AS display_name, u.is_active, u.created_at,
       p.kyc_status, p.aml_status, p.residence_country_code,
       r.user_id IS NOT NULL AS contact_verified
FROM public.users u LEFT JOIN public.customer_regulatory_profiles p ON p.user_id=u.id
LEFT JOIN public.registered_personal_profiles r ON r.user_id=u.id
WHERE u.role='customer';
CREATE VIEW administration.transactions WITH (security_barrier=true) AS
SELECT id, reference, transaction_type, currency, status, amount, created_at, completed_at
FROM public.transactions;
CREATE VIEW administration.staff_directory WITH (security_barrier=true) AS
SELECT id, display_name, role, suspended_at FROM administration.staff;

-- The actor comes from a live, stepped-up staff session. The database enforces
-- both policy and state in the same transaction as the suspension.
CREATE FUNCTION administration.suspend_staff(p_session text, p_resource uuid, p_reason text, p_correlation uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, administration, pg_temp
AS $function$
DECLARE
    actor administration.staff%ROWTYPE;
    request administration.suspension_requests%ROWTYPE;
    permission_code text;
BEGIN
    SELECT s.* INTO actor
    FROM administration.sessions x JOIN administration.staff s ON s.id=x.staff_id
    WHERE x.digest=p_session AND x.revoked_at IS NULL AND s.suspended_at IS NULL
      AND x.created_at > clock_timestamp()-interval '30 minutes'
      AND x.last_seen_at > clock_timestamp()-interval '10 minutes'
      AND x.step_up_at > clock_timestamp()-interval '5 minutes';
    permission_code := CASE WHEN p_reason IS NULL THEN 'staff.suspension.approve' ELSE 'staff.suspension.request' END;
    IF actor.id IS NULL OR NOT EXISTS (
        SELECT 1 FROM administration.role_permissions rp WHERE rp.role=actor.role AND rp.permission=permission_code
    ) THEN RAISE EXCEPTION 'Staff approval not permitted' USING ERRCODE='42501'; END IF;

    IF p_reason IS NOT NULL THEN
        IF actor.id=p_resource THEN RAISE EXCEPTION 'Cannot target yourself' USING ERRCODE='42501'; END IF;
        PERFORM 1 FROM administration.staff WHERE id=p_resource AND suspended_at IS NULL FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Staff unavailable' USING ERRCODE='P0002'; END IF;
        INSERT INTO administration.suspension_requests(target,maker,reason)
        VALUES (p_resource,actor.id,p_reason) RETURNING * INTO request;
    ELSE
        SELECT * INTO request FROM administration.suspension_requests WHERE id=p_resource FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Request unavailable' USING ERRCODE='P0002'; END IF;
        IF actor.id IN (request.target,request.maker) THEN
            RAISE EXCEPTION 'Independent approver required' USING ERRCODE='42501';
        END IF;
        IF request.approver IS NOT NULL THEN
            IF actor.id=request.approver THEN RETURN request.id; END IF;
            RAISE EXCEPTION 'Request decided' USING ERRCODE='23505';
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM administration.staff m JOIN administration.role_permissions rp ON rp.role=m.role
            WHERE m.id=request.maker AND m.suspended_at IS NULL AND rp.permission='staff.suspension.request'
        ) THEN RAISE EXCEPTION 'Maker permission revoked' USING ERRCODE='42501'; END IF;
        UPDATE administration.staff SET suspended_at=clock_timestamp() WHERE id=request.target AND suspended_at IS NULL;
        IF NOT FOUND THEN RAISE EXCEPTION 'Target state changed' USING ERRCODE='23505'; END IF;
        UPDATE administration.sessions SET revoked_at=clock_timestamp() WHERE staff_id=request.target AND revoked_at IS NULL;
        UPDATE administration.suspension_requests SET approver=actor.id,decided_at=clock_timestamp() WHERE id=request.id;
    END IF;
    INSERT INTO administration.audit(actor,event,resource,correlation_id)
    VALUES (actor.id, CASE WHEN p_reason IS NULL THEN 'suspension_approved' ELSE 'suspension_requested' END,request.id,p_correlation);
    RETURN request.id;
END;
$function$;

REVOKE ALL ON FUNCTION administration.suspend_staff(text,uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION administration.suspend_staff(text,uuid,text,uuid),
    public.consume_security_budget(text,text) TO fintrans_staff_runtime;
GRANT SELECT ON administration.roles, administration.role_permissions, administration.staff,
    administration.sessions, administration.audit, administration.suspension_requests,
    administration.customers, administration.transactions, administration.staff_directory TO fintrans_staff_runtime;
GRANT UPDATE (last_counter) ON administration.staff TO fintrans_staff_runtime;
GRANT INSERT (digest,staff_id), UPDATE (last_seen_at,step_up_at,revoked_at) ON administration.sessions TO fintrans_staff_runtime;
GRANT INSERT (actor,event,resource,correlation_id) ON administration.audit TO fintrans_staff_runtime;
COMMIT;
