import React, { useEffect, useRef, useState } from 'react';

const amountPattern = '[0-9]{1,15}([.][0-9]{1,3})?';
const errorMessage = error => ({
    400: 'Check the information you entered.',
    403: 'This action requires permission or a valid transaction PIN.',
    404: 'This account, quote or reference is unavailable.',
    409: 'The operation conflicts with the current balance, quote or status.',
    429: 'Too many attempts. Wait before retrying.'
})[error?.status] ?? 'The result is unconfirmed. Check activity before proceeding.';

function Amount({ name = 'principal', label = 'Amount' }) {
    return <label>{label}<input name={name} inputMode="decimal" pattern={amountPattern} required /></label>;
}
function Account({ accounts, name, label, currency, optional }) {
    return <label>{label}<select name={name} defaultValue="" required={!optional}>
        <option value="">{optional ? 'No source account' : 'Select account'}</option>
        {accounts.filter(account => !currency || account.currency === currency).map(account =>
            <option key={account.id} value={account.id}>{account.currency} • {account.account_number?.slice(-4)}</option>)}
    </select></label>;
}
const codeInput = (name, label, size) => <label>{label}<input name={name} minLength={size} maxLength={size} pattern={`[A-Z]{${size}}`} required /></label>;
const quoteSummary = quote => `Debit ${quote.source_currency} ${quote.total_debit}; credit ${quote.destination_currency} ${quote.destination_credit}; expires ${new Date(quote.expires_at).toLocaleTimeString('en-GB')}.`;

export function ConfirmedAction({ title, children, prepare, execute, describe, refresh, requiresPin = true, retrySafe = true }) {
    const [draft, setDraft] = useState(null);
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const [needsCheck, setNeedsCheck] = useState(false);
    const inFlight = useRef(false);
    async function run(event) {
        event.preventDefault();
        if (inFlight.current) return;
        inFlight.current = true;
        setBusy(true);
        setMessage('');
        const values = Object.fromEntries(new FormData(event.currentTarget));
        try {
            if (!draft) {
                const id = crypto.randomUUID();
                setDraft({ values: prepare ? await prepare(values, id) : values, id });
            } else {
                const result = await execute(draft.values, values.pin, draft.id);
                setDraft(null);
                setMessage(typeof result === 'string' ? result : 'The server recorded the operation.');
                refresh?.();
            }
        } catch (error) {
            if (draft && !retrySafe && (!error?.status || error.status >= 500)) setNeedsCheck(true);
            setMessage(errorMessage(error));
        } finally {
            setBusy(false);
            inFlight.current = false;
        }
    }
    return <section className="panel">
        <div className="panel-head"><h2>{title}</h2></div>
        <form key={draft ? 'review' : 'entry'} className="entry-form" onSubmit={run}>
            {draft ? <>
                <p>{describe(draft.values)}</p>
                {requiresPin && <label>Transaction PIN<input name="pin" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" required /></label>}
                <button type="button" className="text-action" disabled={busy} onClick={() => { setDraft(null); setNeedsCheck(false); }}>Back to details</button>
            </> : children}
            <button className="primary-button" disabled={busy || needsCheck}>{busy ? 'Please wait…' : draft ? 'Confirm' : 'Review'}</button>
        </form>
        {message && <p className="notice" role="status">{message}</p>}
    </section>;
}

export function Exchange({ api, accounts, pairs, refresh }) {
    const [pairId, setPairId] = useState('');
    const pair = pairs.find(item => item.id === pairId);
    return <ConfirmedAction title="Exchange currencies"
        prepare={async ({ source_account_id, destination_account_id, principal }, key) => {
            const { quote } = await api.fxQuote({ pair_id: pairId, principal }, key);
            return { quote, source_account_id, destination_account_id };
        }}
        execute={({ quote, ...accounts }, pin, key) => api.convertFx({ quote_id: quote.id, ...accounts }, pin, key)}
        describe={({ quote }) => quoteSummary(quote)} refresh={refresh}>
        <label>Currency pair<select value={pairId} onChange={event => setPairId(event.target.value)} required>
            <option value="">Select pair</option>{pairs.map(item => <option key={item.id} value={item.id}>
                {item.source_currency} to {item.destination_currency}</option>)}</select></label>
        <Account key={pairId + 'src'} accounts={accounts} name="source_account_id" label="Debit account" currency={pair?.source_currency} />
        <Account key={pairId + 'dst'} accounts={accounts} name="destination_account_id" label="Credit account" currency={pair?.destination_currency} />
        <Amount />
    </ConfirmedAction>;
}

export function ConnectWorkflows({ api, accounts, refresh }) {
    const [beneficiaries, setBeneficiaries] = useState([]);
    const [corridors, setCorridors] = useState([]);
    const [loadError, setLoadError] = useState('');
    const [fundingId, setFundingId] = useState('');
    const [funding, setFunding] = useState(null);
    const [method, setMethod] = useState('fintrans_banking');
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        Promise.all([api.beneficiaries(controller.signal), api.corridors(controller.signal)]).then(([b, c]) => {
            if (!controller.signal.aborted) { setBeneficiaries(b.beneficiaries); setCorridors(c.corridors); setLoadError(''); }
        }).catch(error => { if (!controller.signal.aborted) setLoadError(errorMessage(error)); });
        return () => controller.abort();
    }, [api, revision]);
    function changeBeneficiaries() { setRevision(value => value + 1); }
    return <div className="view-stack">
        {loadError && <p role="alert">{loadError}</p>}
        <ConfirmedAction title="Add a beneficiary" requiresPin={false} retrySafe={false}
            describe={values => `Save ${values.display_name} for ${values.destination_country} · ${values.destination_currency}?`}
            execute={values => api.addBeneficiary(values)} refresh={changeBeneficiaries}>
            <label>Display name<input name="display_name" maxLength={100} required /></label>
            {codeInput('destination_country', 'Country code', 2)}
            {codeInput('destination_currency', 'Currency code', 3)}
            <label>Delivery method<select name="channel"><option value="bank">Bank</option><option value="mobile_money">Mobile money</option></select></label>
            <label>Simulator reference<input name="simulator_reference" pattern="SIM-[A-Z0-9]{8,40}" required /></label>
        </ConfirmedAction>
        <ConfirmedAction title="Revoke a beneficiary" requiresPin={false}
            describe={({ id }) => `Remove ${beneficiaries.find(item => item.id === id)?.display_name ?? 'this beneficiary'} from future transfers?`}
            execute={({ id }) => api.revokeBeneficiary(id)} refresh={changeBeneficiaries}>
            <label>Beneficiary<select name="id" required><option value="">Select beneficiary</option>
                {beneficiaries.map(item => <option key={item.id} value={item.id}>{item.display_name}</option>)}
            </select></label>
        </ConfirmedAction>
        <ConfirmedAction title="International remittance"
            prepare={async ({ source_account_id, ...values }, key) => ({ source_account_id, quote: (await api.remittanceQuote(values, key)).quote })}
            execute={({ quote, source_account_id }, pin, key) => api.remit({ quote_id: quote.id, source_account_id }, pin, key)}
            describe={({ quote }) => quoteSummary(quote)} refresh={refresh}>
            <label>Corridor<select name="corridor_id" required><option value="">Select corridor</option>{corridors.map(row =>
                <option key={row.id} value={row.id}>{row.source_country} → {row.destination_country} · {row.destination_currency} · {row.channel}</option>)}</select></label>
            <label>Beneficiary<select name="beneficiary_id" required><option value="">Select beneficiary</option>{beneficiaries.map(row =>
                <option key={row.id} value={row.id}>{row.display_name} · {row.destination_currency}</option>)}</select></label>
            <Account accounts={accounts} name="source_account_id" label="Debit account" /><Amount />
        </ConfirmedAction>
        <ConfirmedAction title="FinTrans Connect funding"
            prepare={values => ({ ...values, method })}
            describe={values => `Create a simulated funding request for ${values.amount} ${accounts.find(a => a.id === values.account_id)?.currency ?? ''} via ${values.method.replaceAll('_', ' ')}.`}
            execute={async ({ source_account_id, ...values }, pin, key) => {
                const { intent } = await api.fund({ ...values, source_account_id: source_account_id || null }, pin, key);
                setFundingId(intent.id);
                setFunding(null);
                return 'Funding request created. Check or confirm the request below.';
            }}>
            <label>Funding method<select value={method} onChange={event => setMethod(event.target.value)}>
                <option value="fintrans_banking">FinTrans Banking</option><option value="domestic_bank">Domestic bank</option>
                <option value="apple_pay">Apple Pay (simulated)</option><option value="google_pay">Google Pay (simulated)</option>
            </select></label>
            <Account accounts={accounts} name="account_id" label="Credit account" />
            {method === 'fintrans_banking' && <Account accounts={accounts} name="source_account_id" label="Debit account" />}
            <Amount name="amount" />
        </ConfirmedAction>
        {fundingId && <ConfirmedAction title="Funding status and execution" key={fundingId}
            prepare={async () => { const { intent } = await api.fundingStatus(fundingId); setFunding(intent); return intent; }}
            describe={intent => `Request ${intent.id}. Status: ${intent.status}. External funding requires provider confirmation.`}
            execute={async (intent, pin) => {
                if (intent.method !== 'fintrans_banking') return 'Waiting for a signed provider update.';
                await api.executeFunding(intent.id, pin);
                return 'Internal funding recorded.';
            }} requiresPin={!funding || funding.method === 'fintrans_banking'} refresh={refresh}>
            <p>Funding reference {fundingId}</p>
        </ConfirmedAction>}
    </div>;
}

export function PayCapture({ api, accounts, refresh }) {
    return <ConfirmedAction title="Pay a checkout"
        prepare={async ({ id, account_id }) => ({ intent: (await api.checkout(id.trim())).intent, account_id })}
        describe={({ intent }) => `Pay ${intent.currency} ${intent.amount} for the selected checkout (${intent.mode}).`}
        execute={({ intent, account_id }, pin, key) => api.capture(intent.id, { account_id }, pin, key)} refresh={refresh}>
        <label>Checkout reference<input name="id" required /></label>
        <Account accounts={accounts} name="account_id" label="Debit account" />
    </ConfirmedAction>;
}

export function CardsControls({ api, accounts, refresh }) {
    return <div className="view-stack">
        <ConfirmedAction title="Create a simulated card" retrySafe={false}
            describe={values => `Create ${values.label} with a spending limit of ${values.spending_limit} ${accounts.find(a => a.id === values.account_id)?.currency ?? ''}?`}
            execute={(values, pin) => api.createCard(values, pin)} refresh={refresh}>
            <Account accounts={accounts} name="account_id" label="Linked account" />
            <label>Card label<input name="label" maxLength={60} required /></label>
            <Amount name="spending_limit" label="Spending limit" />
        </ConfirmedAction>
        <ConfirmedAction title="Card status" describe={values => `Set the selected card to ${values.status}?`}
            execute={({ id, status }, pin) => api.changeCard(id, { status }, pin)} refresh={refresh}>
            <label>Card reference<input name="id" required /></label>
            <label>Status<select name="status"><option value="frozen">Frozen</option><option value="active">Active</option>
                <option value="closed">Closed</option></select></label>
        </ConfirmedAction>
    </div>;
}

export function PayWorkspace({ api, accounts, refresh, activityVersion }) {
    const [payments, setPayments] = useState([]);
    const [pending, setPending] = useState(true);
    const [error, setError] = useState('');
    const [version, setVersion] = useState(0);
    const [selected, setSelected] = useState('');
    const [action, setAction] = useState('');
    useEffect(() => {
        const controller = new AbortController();
        setPending(true);
        api.payWorkspace(controller.signal).then(({ payments }) => {
            if (!controller.signal.aborted) { setPayments(payments); setError(''); setPending(false); }
        }).catch(error => {
            if (!controller.signal.aborted) { setError(errorMessage(error)); setPending(false); }
        });
        return () => controller.abort();
    }, [api, version, activityVersion]);
    const chosen = payments.find(row => row.id === selected);
    const canOpenDispute = chosen && !chosen.dispute_status &&
        ['protected_purchase', 'protected_milestone'].includes(chosen.mode) &&
        ['held', 'release'].includes(chosen.status);
    const actions = chosen && chosen.dispute_status !== 'suspended' ? [
        ...(chosen.status === 'held' && ['buyer','both'].includes(chosen.participant) ? ['release'] : []),
        ...(['held','captured','release'].includes(chosen.status) && ['merchant','both'].includes(chosen.participant) ? ['refund'] : []),
        ...(['captured','release'].includes(chosen.status) && ['merchant','both'].includes(chosen.participant) ? ['settle'] : [])
    ] : [];
    return <div className="view-stack"><section className="panel">
        <div className="panel-head"><h2>Protected payments and merchant settlement</h2></div>
        {pending ? <p role="status">Loading payment activity…</p> : error ? <p role="alert">{error}</p> : payments.length === 0
            ? <p className="notice">No payments yet.</p> :
            <ul className="line-list">{payments.map(row => <li key={row.id}>
                <div className="grow"><strong>{row.currency} {row.amount}</strong><small>{row.mode.replaceAll('_', ' ')} · {row.participant}</small></div>
                <span>{row.dispute_status === 'suspended' ? 'Settlement suspended' : row.status}
                    {row.dispute_status === 'resolved' && <small>Dispute resolved</small>}</span>
                <button className="text-action" aria-pressed={selected === row.id}
                    onClick={() => { setSelected(row.id); setAction(''); }}>Review activity</button>
            </li>)}</ul>}
        <p className="notice">For help with evidence, open a payment case in the <a className="text-action" href="#help">Help Centre</a>.</p>
    </section>
    {chosen && ['merchant', 'both'].includes(chosen.participant)
        && ['protected_purchase', 'protected_milestone'].includes(chosen.mode)
        && ['held', 'release'].includes(chosen.status) && chosen.dispute_status !== 'resolved'
        && <ConfirmedAction key={selected + '-shipment'} title="Submit shipment evidence" requiresPin={false}
            describe={({ reference }) => `Record shipment reference ${reference}?`}
            execute={({ reference }) => api.submitPayShipment(chosen.id, reference)}>
            <label>Shipment reference<input name="reference" required maxLength={80} pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,79}" /></label>
        </ConfirmedAction>}
    {chosen?.status === 'settle' && ['protected_purchase', 'protected_milestone'].includes(chosen.mode)
        && <ConfirmedAction key={selected + '-settled-case'} title="Open a settled payment case" requiresPin={false}
            describe={() => 'Refer this payment for review? Opening the case will not move funds.'}
            execute={async () => { await api.openSettledPayCase(chosen.id); return 'Settled payment case recorded.'; }} />}
    {chosen?.status === 'settle' && ['merchant', 'both'].includes(chosen.participant)
        && ['protected_purchase', 'protected_milestone'].includes(chosen.mode)
        && <ConfirmedAction key={selected + '-settled-refund'} title="Authorise a settled payment refund"
            describe={() => 'Authorise a refund of the amount paid into the original merchant account. A settled payment case and independent approval are required.'}
            execute={async (_, pin) => {
                await api.authoriseSettledPayRefund(chosen.id, pin);
                return 'Merchant refund authorisation recorded.';
            }} />}
    {canOpenDispute && <ConfirmedAction key={selected + '-dispute'} title="Open a protected payment dispute"
        describe={() => `Suspend settlement for ${chosen.currency} ${chosen.amount} pending independent review?`}
        execute={() => api.openPayDispute(chosen.id)} requiresPin={false}
        refresh={() => { setVersion(n => n + 1); refresh(); }} />}
    {actions.length > 0 && <ConfirmedAction key={selected} title="Authorised payment action"
        describe={values => `Confirm ${values.action} for ${chosen.currency} ${chosen.amount}?`}
        execute={({ action, decision_reference, payout_account_id }, pin) => api.payAction(chosen.id, {
            action, decision_reference: decision_reference || null, payout_account_id: payout_account_id || null
        }, pin)}
        refresh={() => { setSelected(''); setAction(''); setVersion(n => n + 1); refresh(); }}>
        <label>Action<select name="action" value={action} onChange={event => setAction(event.target.value)} required>
            <option value="">Select action</option>{actions.map(option => <option key={option}>{option}</option>)}
        </select></label>
        {action === 'release' && <label>Delivery decision reference<input name="decision_reference" required maxLength={100} /></label>}
        {action === 'settle' && <Account accounts={accounts} name="payout_account_id" label="Merchant payout account" currency={chosen.currency} />}
    </ConfirmedAction>}</div>;
}


export function PayDisputeQueue({ api }) {
    const [cases, setCases] = useState(null);
    const [error, setError] = useState('');
    const [version, setVersion] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        api.payDisputeQueue(controller.signal).then(result => {
            if (!controller.signal.aborted) { setCases(result.cases); setError(''); }
        }).catch(error => {
            if (!controller.signal.aborted) setError(errorMessage(error));
        });
        return () => controller.abort();
    }, [api, version]);
    return <div className="view-stack">
        <section className="panel">
            <h2>Protected payment dispute queue</h2>
            {error ? <p role="alert">{error}</p> : cases === null ? <p role="status">Loading disputes…</p>
                : cases.length === 0 && <p>No disputes need your action.</p>}
        </section>
        {!error && cases?.map(row => {
            const review = row.capacity === 'reviewer';
            return <ConfirmedAction key={row.operation_id} title={review ? 'Review dispute' : 'Approve dispute resolution'}
                requiresPin={!review}
                describe={({ outcome }) => `Confirm ${outcome || row.outcome} for ${row.currency} ${row.amount} on dispute ${row.operation_id}?`}
                execute={({ outcome }, pin) => review ? api.reviewPayDispute(row.operation_id, outcome)
                    : api.approvePayDispute(row.operation_id, pin)}
                refresh={() => setVersion(value => value + 1)}>
                <p>{row.currency} {row.amount} · {row.operation_id}</p>
                <p>{row.shipment_reference ? `Merchant shipment reference: ${row.shipment_reference}` : 'No shipment evidence submitted.'}</p>
                {review ? <label>Proposed outcome<select name="outcome" required defaultValue="">
                    <option value="">Select outcome</option><option value="refund">Full refund</option>
                    <option value="release">Full merchant release</option>
                </select></label> : <p>Reviewed outcome: {row.outcome}</p>}
            </ConfirmedAction>;
        })}
    </div>;
}
