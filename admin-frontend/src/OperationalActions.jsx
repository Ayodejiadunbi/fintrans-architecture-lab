import React, { useEffect, useState } from 'react';

function feedback(error) {
    return ({
        400: 'Check the reference and decision details.',
        403: 'This action requires the assigned permission and fresh authentication.',
        404: 'The record or required preceding decision is unavailable.',
        409: 'The decision conflicts with the current record.'
    })[error?.status] ?? 'The service is temporarily unavailable.';
}

function useAction() {
    const [status, setStatus] = useState({});
    async function perform(event, execute) {
        event.preventDefault();
        if (status.busy) return;
        const form = event.currentTarget;
        const fields = Object.fromEntries(new FormData(form));
        setStatus({busy:true});
        try {
            setStatus({notice:await execute(fields)});
            form.reset();
        } catch (error) { setStatus({error:feedback(error)}); }
    }
    return { status, perform };
}

function Feedback({ status }) {
    return <>{status.error && <p role="alert">{status.error}</p>}
        {status.notice && <p role="status">{status.notice}</p>}</>;
}

export function FreshFactor({ api }) {
    const { status, perform } = useAction();
    return <form onSubmit={event => perform(event, async fields => {
        await api.post('/session/step-up', fields);
        return 'Fresh staff authentication confirmed for five minutes.';
    })}>
        <label>Fresh authenticator code<input name="otp" required inputMode="numeric" pattern="[0-9]{6}" /></label>
        <button disabled={status.busy}>Verify staff factor</button><Feedback status={status} />
    </form>;
}

function useResource(api, path, revision = 0) {
    const [result, setResult] = useState({});
    useEffect(() => {
        const controller = new AbortController();
        if (path) api.get(path, controller.signal).then(data => {
            if (!controller.signal.aborted) setResult({path,data});
        }).catch(error => {
            if (!controller.signal.aborted) setResult({path,error});
        });
        return () => controller.abort();
    }, [api,path,revision]);
    return result.path === path ? result : {};
}

export function PayInvestigation({ api, permissions, disputes }) {
    const [operation, setOperation] = useState('');
    const [revision, setRevision] = useState(0);
    const section = disputes ? '/disputes/' : '/payments/';
    const state = useResource(api, operation && section + encodeURIComponent(operation), revision);
    const record = state.data?.record;
    const reviewer = permissions.includes('pay.dispute.review');
    const approver = permissions.includes('pay.dispute.approve');
    const { status, perform } = useAction();
    async function decide(workflow, step, fields = {}) {
        const {status: outcome} = await api.post('/disputes/' + operation + '/' + workflow + '/' + step, fields);
        setRevision(count => count + 1);
        return 'Pay status · ' + outcome;
    }
    return <section className="panel"><h2>Pay investigation</h2>
        <form onSubmit={event => {
            event.preventDefault();
            setOperation(new FormData(event.currentTarget).get('operation').trim());
        }}>
            <label>Payment operation ID<input name="operation" required maxLength={36} /></label><button>Inspect payment</button>
        </form>
        {operation && state.error && <p role="alert">{feedback(state.error)}</p>}
        {operation && !record && !state.error && <p role="status">Loading payment…</p>}
        {record && <>
            <dl>
                <dt>Principal</dt><dd>{record.currency} {record.amount}</dd>
                <dt>Shipment reference</dt><dd>{record.shipment_reference ?? 'Unavailable'}</dd>
                <dt>Merchant settlement</dt><dd>{record.settled ? 'Settled' : 'Unsettled'}</dd>
                <dt>Protected dispute</dt><dd>{record.protected_status ?? 'No dispute'}</dd>
                <dt>Reviewer decision</dt><dd>{record.proposed_outcome ?? 'None'}{record.proposed_refund && ' · ' + record.currency + ' ' + record.proposed_refund}</dd>
                <dt>Post-settlement refund</dt><dd>{record.settled_refund_status ?? 'No case'}</dd>
            </dl>
            {(reviewer || approver) && <FreshFactor api={api} />}
            {reviewer && record.protected_status === 'awaiting review' && <form onSubmit={event => perform(event, fields =>
                decide('protected','review',{outcome:fields.outcome,...(fields.outcome === 'split' && {refund_amount:fields.refund_amount})}))}>
                <label>Protected payment decision<select name="outcome">
                    <option value="release">Release to merchant</option><option value="refund">Refund buyer</option>
                    <option value="split">Split in one resolution</option>
                </select></label>
                <label>Buyer refund amount for split<input name="refund_amount" inputMode="decimal" /></label>
                <button disabled={status.busy}>Record protected review</button>
            </form>}
            {approver && record.protected_status === 'reviewed' &&
                <form onSubmit={event => perform(event, () => decide('protected','approve'))}>
                    <button disabled={status.busy}>Approve protected resolution</button></form>}
            {reviewer && record.settled_refund_status === 'authorised' &&
                <form onSubmit={event => perform(event, () => decide('settled','review'))}>
                    <button disabled={status.busy}>Review merchant-authorised refund</button></form>}
            {approver && ['reviewed','outstanding'].includes(record.settled_refund_status) &&
                <form onSubmit={event => perform(event, () => decide('settled','approve'))}>
                    <button disabled={status.busy}>{record.settled_refund_status === 'outstanding' ?
                        'Retry funded refund' : 'Approve merchant-funded refund'}</button></form>}
            <Feedback status={status} />
        </>}
    </section>;
}

export function ReviewWorkspace({ api, permissions, kind, Table }) {
    const onboarding = kind === 'onboarding';
    const maker = permissions.includes(onboarding ? 'onboarding.propose' : 'reversal.request');
    const checker = permissions.includes(onboarding ? 'onboarding.approve' : 'reversal.review');
    const path = '/reviews/' + kind;
    const [revision, setRevision] = useState(0);
    const history = useResource(api, maker || checker ? path : null, revision);
    const queue = useResource(api, maker && onboarding ? '/onboarding-queue' : null, revision);
    const {status,perform} = useAction();
    async function record(suffix, fields) {
        const {id} = await api.post(path + suffix, fields);
        setRevision(count => count + 1);
        return 'Recorded review ' + id;
    }
    if (!maker && !checker) return null;
    return <section className="panel"><h2>{onboarding ? 'Simulated onboarding review' : 'Banking reversal investigation requests'}</h2>
        <p>{onboarding ? 'Records an independently reviewed recommendation. Account eligibility is evaluated separately.' :
            'Records an independently reviewed investigation request. Existing Banking reversal execution remains separate.'}</p>
        {queue.data && <Table caption="Pending onboarding" items={queue.data.items}
            columns={['id','residence_country_code','contacts_verified','kyc_status','aml_status','jurisdiction_eligible']} />}
        {history.data && <Table caption="Review history" items={history.data.items}
            columns={['id','target','recommendation','evidence','maker','checker','decision','decided_at']} />}
        {history.error && <p role="alert">{feedback(history.error)}</p>}
        <FreshFactor api={api} />
        {maker && <form onSubmit={event => perform(event, fields => record('', {
            ...fields, answer:onboarding ? fields.answer : 'investigate'
        }))}>
            <label>{onboarding ? 'Customer ID' : 'Completed Banking transaction ID'}<input name="target" required maxLength={36} /></label>
            <label>Synthetic evidence reference<input name="evidence" required maxLength={36} /></label>
            {onboarding && <label>Recommendation<select name="answer"><option value="approve">Approve</option><option value="reject">Reject</option></select></label>}
            <button disabled={status.busy}>Submit for independent review</button>
        </form>}
        {checker && <form onSubmit={event => perform(event, ({id,answer}) => record('/' + encodeURIComponent(id) + '/decision', {answer}))}>
            <label>Review request ID<input name="id" required maxLength={36} /></label>
            <label>Independent decision<select name="answer"><option value="accept">Accept recommendation</option><option value="reject">Reject recommendation</option></select></label>
            <button disabled={status.busy}>Record independent decision</button>
        </form>}
        <Feedback status={status} />
    </section>;
}

export function SupplementalTable({ api, path, Table, ...props }) {
    const {data,error} = useResource(api,path);
    return <section className="panel">
        {error ? <p role="alert">{feedback(error)}</p> :
            data ? <Table items={data.items} {...props} /> : <p role="status">Loading…</p>}
    </section>;
}
