\set ON_ERROR_STOP on
BEGIN;
INSERT INTO administration.permissions VALUES
    ('metrics.read'),('connect.read'),('fx.read'),('payments.read'),('cards.read'),('disputes.read'),
    ('support.read'),('treasury.read');
DELETE FROM administration.role_permissions WHERE role='executive' AND permission='transactions.read';
INSERT INTO administration.role_permissions VALUES
    ('executive','metrics.read'),('operations','connect.read'),('operations','payments.read'),
    ('operations','cards.read'),('treasury','fx.read'),('treasury','treasury.read'),
    ('dispute','disputes.read'),('approver','disputes.read'),('support','support.read');

CREATE VIEW administration.remittance WITH (security_barrier=true) AS
SELECT t.id,t.initiated_at,coalesce(o.outcome,'pending') AS status
FROM public.remittance_transfers t LEFT JOIN public.remittance_outcomes o ON o.transfer_id=t.id;
CREATE VIEW administration.fx WITH (security_barrier=true) AS
SELECT id,kind,source_currency,destination_currency,principal,fee,destination_credit,completed_at
FROM public.fx_operations;
CREATE VIEW administration.payments WITH (security_barrier=true) AS
SELECT o.id,i.currency,i.amount,o.completed_at
FROM public.pay_operations o JOIN public.pay_checkout_intents i ON i.id=o.intent_id;
CREATE VIEW administration.cards WITH (security_barrier=true) AS
SELECT c.id,c.status,a.currency,c.spending_limit,c.created_at
FROM public.simulated_cards c JOIN public.accounts a ON a.id=c.account_id;
CREATE VIEW administration.disputes WITH (security_barrier=true) AS
SELECT d.operation_id AS id,d.opened_at,'protected' AS kind,
       CASE WHEN a.operation_id IS NOT NULL THEN 'approved'
            WHEN r.operation_id IS NOT NULL THEN 'reviewed' ELSE 'awaiting review' END AS status
FROM public.pay_disputes d LEFT JOIN public.pay_dispute_reviews r USING(operation_id)
LEFT JOIN public.pay_dispute_approvals a USING(operation_id)
UNION ALL
SELECT operation_id,opened_at,'post-settlement','case recorded' FROM public.settled_pay_cases;
CREATE VIEW administration.support WITH (security_barrier=true) AS
SELECT id,category,status,created_at FROM public.support_cases;
CREATE VIEW administration.treasury WITH (security_barrier=true) AS
SELECT currency AS id,available FROM public.fx_treasury_reserves;
CREATE VIEW administration.executive_metrics WITH (security_barrier=true) AS
SELECT 'new_customers_30d' AS metric,count(*) AS value
FROM public.users WHERE role='customer' AND created_at >= statement_timestamp()-interval '30 days'
UNION ALL
SELECT 'completed_banking_30d',count(*) FROM public.transactions
WHERE status='completed' AND completed_at >= statement_timestamp()-interval '30 days';
CREATE VIEW administration.banking_daily_metrics WITH (security_barrier=true) AS
SELECT (completed_at AT TIME ZONE 'UTC')::date AS day,count(*) AS completed
FROM public.transactions WHERE status='completed'
AND completed_at >= date_trunc('day',statement_timestamp(),'UTC')-interval '6 days'
GROUP BY 1;
GRANT SELECT ON administration.remittance,administration.fx,administration.payments,
    administration.cards,administration.disputes,administration.support,administration.treasury,
    administration.executive_metrics,administration.banking_daily_metrics TO fintrans_staff_runtime;
COMMIT;
