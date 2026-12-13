\set ON_ERROR_STOP on
BEGIN;
CREATE VIEW administration.pay_investigation WITH (security_barrier=true) AS
SELECT o.id,i.mode,i.amount,i.currency,o.completed_at,
       e.shipment_reference,
       EXISTS(SELECT 1 FROM public.pay_postings p WHERE p.operation_id=o.id AND p.stage='settle') AS settled,
       CASE WHEN a.operation_id IS NOT NULL THEN 'approved'
            WHEN r.operation_id IS NOT NULL THEN 'reviewed'
            WHEN d.operation_id IS NOT NULL THEN 'awaiting review' END AS protected_status,
       r.outcome AS proposed_outcome,r.refund_amount AS proposed_refund,
       CASE WHEN refunded.operation_id IS NOT NULL THEN 'refunded'
            WHEN s_a.operation_id IS NOT NULL THEN 'outstanding'
            WHEN s_r.operation_id IS NOT NULL THEN 'reviewed'
            WHEN s.operation_id IS NOT NULL THEN 'authorised'
            WHEN c.operation_id IS NOT NULL THEN 'awaiting merchant authorisation' END AS settled_refund_status
FROM public.pay_operations o JOIN public.pay_checkout_intents i ON i.id=o.intent_id
LEFT JOIN public.pay_shipment_evidence e ON e.operation_id=o.id
LEFT JOIN public.pay_disputes d ON d.operation_id=o.id
LEFT JOIN public.pay_dispute_reviews r ON r.operation_id=d.operation_id
LEFT JOIN public.pay_dispute_approvals a ON a.operation_id=r.operation_id
LEFT JOIN public.settled_pay_cases c ON c.operation_id=o.id
LEFT JOIN public.settled_pay_refund_authorisations s ON s.operation_id=c.operation_id
LEFT JOIN public.settled_pay_refund_reviews s_r ON s_r.operation_id=s.operation_id
LEFT JOIN public.settled_pay_refund_approvals s_a ON s_a.operation_id=s_r.operation_id
LEFT JOIN public.pay_postings refunded ON refunded.operation_id=o.id AND refunded.stage='settled_refund';

CREATE VIEW administration.merchants WITH (security_barrier=true) AS
SELECT id,name,active FROM public.pay_merchants;
CREATE VIEW administration.fraud_intake WITH (security_barrier=true) AS
SELECT id,status,created_at FROM public.support_cases WHERE category='fraud';
CREATE FUNCTION administration.compare_pay_postings()
RETURNS TABLE(id varchar(3),posting_count bigint,mismatched_postings bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,administration,pg_temp
AS $compare$
SELECT c.code AS id,count(p.operation_id) AS posting_count,
       count(*) FILTER (WHERE p.operation_id IS NOT NULL AND
            (e.operation_id IS NULL OR ROW(p.debit_account,p.credit_account,p.amount)
              IS DISTINCT FROM ROW(e.debit_account,e.credit_account,e.amount))) AS mismatched_postings
FROM public.currencies c LEFT JOIN public.pay_postings p ON p.currency=c.code
LEFT JOIN LATERAL public.expected_pay_posting(p.operation_id,p.stage) e
    ON e.operation_id=p.operation_id AND e.stage=p.stage AND e.currency=p.currency
WHERE c.is_active
GROUP BY c.code
$compare$;
REVOKE ALL ON FUNCTION administration.compare_pay_postings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION administration.compare_pay_postings() TO fintrans_staff_runtime;
CREATE VIEW administration.pay_reconciliation WITH (security_barrier=true) AS
SELECT id::character(3),posting_count,mismatched_postings FROM administration.compare_pay_postings();

INSERT INTO administration.permissions VALUES ('reversal.request'),('reversal.review'),
 ('onboarding.propose'),('onboarding.approve'),('fraud.read');
INSERT INTO administration.role_permissions VALUES
 ('operations','reversal.request'),('approver','reversal.review'),('compliance','onboarding.propose'),
 ('approver','onboarding.approve'),('fraud','fraud.read');

CREATE VIEW administration.onboarding_queue WITH (security_barrier=true) AS
SELECT u.id,u.full_name AS display_name,s.submitted_at,
       r.user_id IS NOT NULL AS contacts_verified,
       p.residence_country_code,p.nationality_country_code,p.kyc_status,p.aml_status,
       p.risk_level,public.is_country_service_eligible(p.residence_country_code::text,'ACCOUNT_OPENING') AS jurisdiction_eligible
FROM public.users u JOIN public.customer_regulatory_profiles p ON p.user_id=u.id
JOIN public.customer_onboarding_submissions s ON s.user_id=u.id
LEFT JOIN public.registered_personal_profiles r ON r.user_id=u.id
WHERE u.role='customer' AND u.is_active AND p.is_simulated AND p.kyc_status='pending';

CREATE TABLE administration.review_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK (kind IN ('onboarding','reversal')),
    target uuid NOT NULL,
    maker uuid NOT NULL REFERENCES administration.staff(id),
    recommendation text NOT NULL CHECK (recommendation IN ('approve','reject','investigate')),
    evidence uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(kind,target)
);
CREATE TABLE administration.review_decisions (
    request_id uuid PRIMARY KEY REFERENCES administration.review_requests(id),
    checker uuid NOT NULL REFERENCES administration.staff(id),
    decision text NOT NULL CHECK (decision IN ('accept','reject')),
    decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE VIEW administration.review_history AS
SELECT r.*,d.checker,d.decision,d.decided_at FROM administration.review_requests r
LEFT JOIN administration.review_decisions d ON d.request_id=r.id;

CREATE FUNCTION administration.record_review(
    p_token text,p_kind text,p_target uuid,p_answer text,p_evidence uuid,p_correlation uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,administration,pg_temp
AS $record$
DECLARE actor uuid;
        assigned text;
        request administration.review_requests%ROWTYPE;
        decision administration.review_decisions%ROWTYPE;
BEGIN
    IF p_kind IS NULL OR p_kind NOT IN ('onboarding','reversal') OR p_answer IS NULL THEN
        RAISE EXCEPTION 'Invalid review request' USING ERRCODE='22023';
    END IF;
    assigned := CASE p_kind WHEN 'onboarding' THEN
        CASE WHEN p_evidence IS NULL THEN 'onboarding.approve' ELSE 'onboarding.propose' END
        ELSE CASE WHEN p_evidence IS NULL THEN 'reversal.review' ELSE 'reversal.request' END END;
    SELECT s.id INTO actor FROM administration.sessions x
    JOIN administration.staff s ON s.id=x.staff_id
    WHERE x.digest=encode(sha256(convert_to(p_token,'UTF8')),'hex')
      AND x.revoked_at IS NULL AND s.suspended_at IS NULL
      AND x.created_at > clock_timestamp()-interval '30 minutes'
      AND x.last_seen_at > clock_timestamp()-interval '10 minutes'
      AND x.step_up_at > clock_timestamp()-interval '5 minutes'
      AND EXISTS (SELECT 1 FROM administration.role_permissions rp WHERE rp.role=s.role AND rp.permission=assigned)
    FOR SHARE OF s;
    IF actor IS NULL THEN RAISE EXCEPTION 'Independent review authority required' USING ERRCODE='42501'; END IF;

    IF p_evidence IS NOT NULL THEN
        IF NOT ((p_kind='onboarding' AND p_answer IN ('approve','reject')) OR
                (p_kind='reversal' AND p_answer='investigate')) THEN
            RAISE EXCEPTION 'Invalid recommendation' USING ERRCODE='22023';
        END IF;
        IF (p_kind='onboarding' AND NOT EXISTS(SELECT 1 FROM administration.onboarding_queue WHERE id=p_target))
           OR (p_kind='reversal' AND NOT EXISTS(SELECT 1 FROM public.transactions WHERE id=p_target AND status='completed'))
        THEN RAISE EXCEPTION 'Review target unavailable' USING ERRCODE='P0002'; END IF;
        INSERT INTO administration.review_requests(kind,target,maker,recommendation,evidence)
        VALUES(p_kind,p_target,actor,p_answer,p_evidence)
        ON CONFLICT DO NOTHING RETURNING * INTO request;
        IF NOT FOUND THEN
            SELECT * INTO STRICT request FROM administration.review_requests WHERE kind=p_kind AND target=p_target;
            IF ROW(request.maker,request.recommendation,request.evidence) IS DISTINCT FROM ROW(actor,p_answer,p_evidence)
            THEN RAISE EXCEPTION 'Review already requested' USING ERRCODE='23505'; END IF;
            RETURN request.id;
        END IF;
    ELSE
        IF p_answer NOT IN ('accept','reject') THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
        SELECT * INTO request FROM administration.review_requests WHERE kind=p_kind AND id=p_target FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0002'; END IF;
        IF request.maker=actor THEN RAISE EXCEPTION 'Independent reviewer required' USING ERRCODE='42501'; END IF;
        SELECT * INTO decision FROM administration.review_decisions WHERE request_id=request.id;
        IF FOUND THEN
            IF ROW(decision.checker,decision.decision) IS DISTINCT FROM ROW(actor,p_answer)
            THEN RAISE EXCEPTION 'Review already decided' USING ERRCODE='23505'; END IF;
            RETURN request.id;
        END IF;
        INSERT INTO administration.review_decisions(request_id,checker,decision) VALUES(request.id,actor,p_answer);
    END IF;
    INSERT INTO administration.audit(actor,event,resource,correlation_id)
    VALUES(actor,CASE WHEN p_evidence IS NULL THEN 'operational_review_decided' ELSE 'operational_review_requested' END,
           request.id,p_correlation);
    RETURN request.id;
END;
$record$;
ALTER TABLE administration.audit DROP CONSTRAINT audit_event_check;
ALTER TABLE administration.audit ADD CHECK(event IN ('provisioned','login_failed','login','logout','denied',
    'step_up','step_up_failed','suspension_requested','suspension_approved','pay_authority_assigned',
    'protected_pay_review','protected_pay_approval','settled_refund_review','settled_refund_outstanding','settled_refund_posted',
    'operational_review_requested','operational_review_decided'));
REVOKE ALL ON FUNCTION administration.record_review(text,text,uuid,text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION administration.record_review(text,text,uuid,text,uuid,uuid) TO fintrans_staff_runtime;
GRANT SELECT ON administration.pay_investigation,administration.merchants,administration.fraud_intake,
    administration.pay_reconciliation,administration.onboarding_queue,administration.review_history TO fintrans_staff_runtime;
COMMIT;
