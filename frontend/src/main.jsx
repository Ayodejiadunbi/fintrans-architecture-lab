import { searchCurrencyCatalogue } from './currency-search.mjs';
import { PasswordField, PasswordRequirements } from './PasswordFields.jsx';
import { CustomerOnboarding } from './CustomerOnboarding.jsx';
import { PublicHome } from './PublicHome.jsx';
import { Authentication } from './Authentication.jsx';
import { Welcome, WelcomeSettings } from './Welcome.jsx';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
    ArrowDownLeft, ArrowLeftRight, ArrowUpRight, BarChart3, Bell, Bot,
    ChevronRight, CircleHelp, CreditCard, Eye, EyeOff, Globe2, Headphones,
    House, Landmark, LayoutGrid, Plus, Search, Send, Shield, SlidersHorizontal,
    Sparkles, Wallet
} from 'lucide-react';
import { createFinTransApi } from './fintrans-api.mjs';
import { CardsControls, ConfirmedAction, ConnectWorkflows, Exchange, PayCapture, PayDisputeQueue, PayWorkspace } from './workflows.jsx';
import { spendingChart } from './spending.mjs';
import promoPhone from './assets/promo-phone.png';
import { applications } from './navigation.mjs';
import artwork from './assets/fintrans-globe-transparent.webp';
import { BrandIdentity } from './Brand.jsx';
import assistant from './assets/assistant.png';
import './styles.css';

const api = createFinTransApi();
const icons = [Landmark, Send, Globe2, SlidersHorizontal, Wallet, CreditCard, BarChart3, Sparkles];
const month = new Date().toISOString().slice(0, 7);
const routeIds = new Set(['home', 'payments', 'more', 'security', 'help', 'notifications', ...applications.map(app => app.id)]);
const routes = () => {
    const value = window.location.hash.slice(1);
    return routeIds.has(value) ? value : 'home';
};
const currencyName = new Intl.DisplayNames(['en-GB'], { type: 'currency' });
function money(amount, currency) {
    if (amount == null || !currency) return 'Unavailable';
    try {
        return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency.trim() }).format(amount);
    } catch {
        return 'Unavailable';
    }
}
const words = value => String(value ?? '').replaceAll('_', ' ');
const date = value => value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const list = (data, key) => Array.isArray(data?.[key]) ? data[key] : [];
const errorText = error => ({
    400: 'Check the information you entered.',
    401: 'Sign in to continue, and check your sign-in details.',
    403: 'This action requires additional verification or permission.',
    409: 'This action conflicts with the current account or operation state.',
    429: 'Too many attempts. Please wait before trying again.'
})[error?.status] ?? 'This service is temporarily unavailable.';

function Panel({ title, action, children, className = '' }) {
    return <section className={`panel ${className}`}>
        <div className="panel-head"><h2>{title}</h2>{action}</div>{children}
    </section>;
}

function RouteLink({ route, children, ...props }) {
    return <a href={'#' + route} {...props}>{children}</a>;
}

function ApplicationTiles() {
    return <section className="app-section" aria-label="Our applications">
        <h2 className="mobile-heading">Our applications</h2>
        <div className="app-grid">{applications.map((app, index) => {
            const Icon = icons[index];
            return <RouteLink key={app.id} route={app.id} className="app-tile">
                <span className="app-icon"><Icon size={25} /></span>
                <span className="tile-text"><strong>{app.name}</strong><small>{app.description}</small></span>
                <ChevronRight className="tile-arrow" size={15} aria-hidden="true" />
            </RouteLink>;
        })}</div>
    </section>;
}

function SecurityLinks() {
    return <div className="security-links">
        <RouteLink route="security"><Shield size={21} />Security Centre</RouteLink>
        <RouteLink route="help"><Headphones size={21} />Help Centre</RouteLink>
    </div>;
}

function Sidebar({ route }) {
    return <aside className="sidebar"><nav aria-label="Desktop navigation">
        <RouteLink route="home" aria-current={route === 'home' ? 'page' : undefined}><House size={23} />Home</RouteLink>
        {applications.map((app, i) => {
            const Icon = icons[i];
            return <RouteLink key={app.id} route={app.id} aria-current={route === app.id ? 'page' : undefined}>
                <Icon size={23} /><span>{app.name}</span><ChevronRight size={16} className="nav-arrow" />
            </RouteLink>;
        })}
         <SecurityLinks />
    </nav>

    <section className="sidebar-promo">
        <div className="promo-content">
            <img
                src={promoPhone}
                alt="FinTrans Global mobile app preview"
            />

            <div className="promo-copy">
                <span className="promo-coming-soon">
                    COMING SOON
                </span>

                <strong>Take FinTrans With You</strong>

                <p>Bank, pay and transfer securely worldwide.</p>
            </div>
        </div>

        <div className="promo-stores">
            <div className="promo-store">
                <small>Coming soon on the</small>
                <b>App Store</b>
            </div>

            <div className="promo-store">
                <small>Coming soon on</small>
                <b>Google Play</b>
            </div>
        </div>
    </section>
    </aside>;
}

const mobileLinks = [
    ['home', 'Home', House], ['banking', 'Accounts', Landmark], ['ai', 'AI', Sparkles],
    ['payments', 'Payments', ArrowLeftRight], ['more', 'More', LayoutGrid]
];
function MobileNav({ route }) {
    return <nav aria-label="Mobile navigation" className="mobile-nav">
        {mobileLinks.map(([id, label, Icon]) => <RouteLink key={id} route={id}
            aria-current={route === id ? 'page' : undefined} className={id === 'ai' ? 'mobile-ai' : undefined}>
            <span><Icon size={23} aria-hidden="true" /></span>{label}
        </RouteLink>)}
    </nav>;
}

function Status({ ready, error, pending, empty }) {
    if (!ready) return <p className="notice">Sign in to view your information.</p>;
    if (pending) return <p className="notice" role="status">Loading…</p>;
    if (error) return <p className="notice" role="alert">{errorText(error)}</p>;
    return <p className="notice">{empty}</p>;
}

function BalanceCard({ ready, portfolio = {}, refresh }) {
    const [visible, setVisible] = useState(true);
    const [preferenceError, setPreferenceError] = useState('');
    const valuation = portfolio.data;
    async function changeCurrency(event) {
        setPreferenceError('');
        try { await api.setReportingCurrency(event.target.value); refresh(); }
        catch (error) { setPreferenceError(errorText(error)); }
    }
    return <section className="balance-card" aria-label="Portfolio balance">
        <span className="balance-icon"><Wallet size={32} /></span>
        <div><div>Total Balance {valuation?.reporting_currency && `(${valuation.reporting_currency})`}</div>
            <strong>{!visible ? '••••••' : money(valuation?.scope === 'attributable_financial_position' ? valuation.attributable_total : valuation?.booked_total, valuation?.reporting_currency)}</strong>
            <small>{valuation?.valued_at ? `Valued ${new Date(valuation.valued_at).toLocaleString('en-GB')}`
                : ready ? 'See each account in its own currency' : 'Sign in to view account balances'}</small>
            {visible && valuation?.available_total != null && <small>Available {money(valuation.available_total, valuation.reporting_currency)}</small>}
            {visible && valuation?.protected_total != null && <small>Buyer-protected {money(valuation.protected_total, valuation.reporting_currency)}</small>}
            {visible && valuation?.merchant_payable_total != null && <small>Unconditional merchant proceeds {money(valuation.merchant_payable_total, valuation.reporting_currency)}</small>}
            {visible && valuation?.pending_merchant_total != null && <small>Conditional merchant proceeds {money(valuation.pending_merchant_total, valuation.reporting_currency)}</small>}
            {visible && valuation?.historical_change && <small>Portfolio balance change {money(valuation.historical_change.absolute, valuation.reporting_currency)}
                {valuation.historical_change.percentage !== null && ` (${valuation.historical_change.percentage}%)`}</small>}
            {ready && valuation && <label className="reporting-control">Reporting currency
                <input key={valuation.reporting_currency} defaultValue={valuation.reporting_currency} aria-label="Reporting currency"
                    pattern="[A-Z]{3}" maxLength={3} onBlur={event => {
                        if (/^[A-Z]{3}$/.test(event.target.value) && event.target.value !== valuation.reporting_currency) changeCurrency(event);
                    }} />
            </label>}
            {preferenceError && <small role="alert">{preferenceError}</small>}
        </div>
        <button type="button" className="balance-toggle" onClick={() => setVisible(!visible)}
            aria-label={visible ? 'Hide balance' : 'Show balance'}>{visible ? <Eye /> : <EyeOff />}</button>
    </section>;
}

function Accounts({ state, ready, compact = false, onOpen }) {
    const accounts = list(state.data, 'accounts');
    return <Panel title="My Accounts" action={compact
        ? <RouteLink route="banking">View All <ChevronRight size={14} /></RouteLink>
        : ready && <button className="text-action" onClick={onOpen}><Plus size={17} /> Add Account</button>}>
        {accounts.length ? <ul className={compact ? 'account-strip' : 'account-list'}>
            {(compact ? accounts.slice(0, 3) : accounts).map(account => <li key={account.id}>
                <span className="account-icon"><Wallet size={18} /></span>
                <div><strong>{account.currency} Account</strong>
                    <small>{money(account.balance, account.currency)}</small></div>
            </li>)}
        </ul> : <Status ready={ready} error={state.error} pending={state.pending} empty="No accounts yet." />}
    </Panel>;
}

function Transactions({ state, ready, accounts, compact = false }) {
    const [receipt, setReceipt] = useState(null);
    const [receiptError, setReceiptError] = useState('');
    async function lookup(record) {
        setReceipt(null);
        setReceiptError('');
        try {
            const prefix = record.transaction_type?.startsWith('fx_') ? 'X' : 'B';
            setReceipt((await api.receipt(`FT-${prefix}-${record.id}`)).receipt);
        } catch (error) { setReceiptError(errorText(error)); }
    }
    async function downloadReceipt() {
        try {
            const blob = await api.receiptPdf(receipt.reference);
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = receipt.reference + '.pdf';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) { setReceiptError(errorText(error)); }
    }
    const records = list(state.data, 'transactions');
    const own = new Set(list(accounts.data, 'accounts').map(account => account.id));
    return <Panel title={compact ? 'Recent Transactions' : 'Transaction History'} action={compact &&
        <RouteLink route="payments">View All <ChevronRight size={14} /></RouteLink>}>
        {records.length ? <table className="transactions">
            <thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Amount</th><th scope="col">Status</th>{!compact && <th scope="col">Receipt</th>}</tr></thead>
            <tbody>{(compact ? records.slice(0, 4) : records).map(record => {
                const incoming = own.has(record.destination_account_id) && !own.has(record.source_account_id);
                const outgoing = own.has(record.source_account_id) && !own.has(record.destination_account_id);
                const Icon = outgoing ? ArrowUpRight : ArrowDownLeft;
                return <tr key={record.id}>
                    <td><Icon size={15} aria-hidden="true" /> {date(record.created_at)}</td>
                    <td>{record.description || words(record.transaction_type)}</td>
                    <td className={incoming ? 'credit' : outgoing ? 'debit' : ''}>
                        {incoming ? '+' : outgoing ? '−' : ''}{money(record.amount, record.currency)}
                    </td><td><span className="status-pill">{words(record.status)}</span></td>
                    {!compact && <td>{record.status === 'completed' && <button className="text-action" onClick={() => lookup(record)}>View receipt</button>}</td>}
                </tr>;
            })}</tbody>
        </table> : <Status ready={ready} error={state.error} pending={state.pending} empty="No transactions yet." />}
        {receipt && <div className="notice">
            <p role="status">Receipt {receipt.reference} · {receipt.status ?? 'Recorded'}</p>
            <button type="button" className="text-action" onClick={downloadReceipt}>Download PDF receipt</button>
        </div>}
        {receiptError && <p className="notice" role="alert">{receiptError}</p>}
    </Panel>;
}

function Spending({ ready, state }) {
    const rows = list(state.data, 'groups');
    const chart = spendingChart(rows);
    const colours = ['#7a02c3', '#a62ee1', '#c07aeb', '#ddacef', '#542087', '#9b65c4'];
    const gradient = chart && 'conic-gradient(' + chart.stops.map(([start, end], index) =>
        `${colours[index % colours.length]} ${start}% ${end}%`).join(', ') + ')';
    return <Panel title="Spending Overview" action={<span className="period-label">This month</span>}>
        {rows.length ? <div className="spending-body">
            {chart && <div className="donut" style={{ background: gradient }}><div>
                <strong>{money(chart.amount, chart.currency)}</strong><small>Gross outflows</small>
            </div></div>}
            <ul className="line-list">{rows.map(row => <li key={row.currency + row.category}>
            <div><strong className="capitalize">{words(row.category)}</strong>
                {row.reversed != null && <small>Reversed {money(row.reversed, row.currency)}</small>}
            </div><strong>{money(row.gross, row.currency)}</strong>
        </li>)}</ul></div> : <Status ready={ready} error={state.error} pending={state.pending} empty="No recorded spending this month." />}
    </Panel>;
}

function Notifications({ ready, state, compact = false, refresh }) {
    const [message, setMessage] = useState('');
    async function mark(id) {
        try { await api.markNotification(id); refresh(); } catch (error) { setMessage(errorText(error)); }
    }
    const rows = list(state.data, 'notifications');
    return <Panel title="Notifications" action={compact && <RouteLink route="notifications">View All <ChevronRight size={14} /></RouteLink>}>
        {rows.length ? <ul className="line-list">{(compact ? rows.slice(0, 3) : rows).map(row => <li key={row.id}>
            <Bell size={18} className="text-purple-700" aria-hidden="true" />
            <div className="grow"><strong>{row.title}</strong><small>{row.message}</small></div>
            <small>{date(row.created_at)}</small>
            {!compact && !row.is_read && <button className="text-action" onClick={() => mark(row.id)}>Mark read</button>}
        </li>)}</ul> : <Status ready={ready} error={state.error} pending={state.pending} empty="No notifications." />}
        {message && <p className="notice" role="status">{message}</p>}
    </Panel>;
}

function CurrencyPanel({ ready, state }) {
    const pairs = list(state.data, 'pairs');
    const codes = [...new Set(pairs.flatMap(pair => [pair.source_currency, pair.destination_currency]).filter(Boolean))];
    return <Panel title="Supported Currencies">
        {codes.length ? <><p className="notice">Published exchange pairs</p><ul className="currency-list">
            {codes.map(code => <li key={code} title={currencyName.of(code.trim())}>{code}</li>)}
        </ul></> : <Status ready={ready} error={state.error} pending={state.pending} empty="No active exchange pairs." />}
    </Panel>;
}

function Home({ data, ready, onOpen, refresh }) {
    return <div className="dashboard-grid">
        <div className="primary-column">
            <section className="mission-banner">
                <img src={artwork} alt="World map with connections linking continents" />
                <div className="mission-copy">
                    <h1>Connecting the World<br /> <span>Through Finance</span></h1>
                    <p>Secure, inclusive and intelligent banking for individuals and businesses worldwide.</p>
                    <strong>Connecting Africa to the World</strong>
                </div>
            </section>
            <div className="account-row"><BalanceCard ready={ready} portfolio={data.portfolio} refresh={refresh} /><Accounts state={data.accounts} ready={ready} compact onOpen={onOpen} /></div>
            <section className="quick-actions" aria-label="Quick Actions">
                <h2>Quick Actions</h2><div>
                    {[['connect','Send Money',Send], ['payments','Add Money',Plus], ['global-finance','Exchange',ArrowLeftRight], ['pay','Pay Bills',CreditCard]]
                        .map(([path, name, Icon]) => <RouteLink key={name} route={path}><Icon size={22} />{name}</RouteLink>)}
                </div>
            </section>
            <ApplicationTiles />
            <div className="mobile-shortcuts"><SecurityLinks /></div>
            <div className="activity-grid">
                <Transactions state={data.transactions} accounts={data.accounts} ready={ready} compact />
                <Spending state={data.spending} ready={ready} />
            </div>
        </div>
        <aside className="right-column" aria-label="Dashboard tools">
            <Panel title="FinTrans AI" className="assistant-panel">
                <div className="assistant-body"><img src={assistant} alt="" /><p>Get help with your FinTrans account and services.</p></div>
                <RouteLink route="ai" className="primary-button"><Bot size={19} /> Ask FinTrans AI</RouteLink>
            </Panel>
            <Notifications state={data.notifications} ready={ready} compact />
            <CurrencyPanel state={data.pairs} ready={ready} />
        </aside>
    </div>;
}

function useData(ready, load, version = 0) {
    const [state, setState] = useState({});
    useEffect(() => {
        if (!ready) { setState({}); return; }
        const controller = new AbortController();
        setState({ pending: true });
        load(controller.signal).then(data => {
            if (!controller.signal.aborted) setState({ data });
        }).catch(error => {
            if (!controller.signal.aborted) setState({ error });
        });
        return () => controller.abort();
    }, [ready, load, version]);
    return ready ? state : {};
}
const loadSpending = signal => api.spending(month, signal);

function Records({ title, ready, load, field, render, version = 0 }) {
    const state = useData(ready, load, version);
    const rows = list(state.data, field);
    return <Panel title={title}>
        {rows.length ? <ul className="line-list">{rows.map((row,index) => <li key={row.id ?? row.created_at+':'+index}>{render(row)}</li>)}</ul>
            : <Status ready={ready} error={state.error} pending={state.pending} empty="No records yet." />}
    </Panel>;
}

function TaskForm({ title, ready, children, perform, onDone }) {
    const [state, setState] = useState({});
    async function submit(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const values = Object.fromEntries(new FormData(form));
        setState({ pending: true });
        try {
            const result = await perform(values);
            form.reset();
            setState({ message: typeof result === 'string' ? result : 'Saved.' });
            onDone?.();
        } catch (error) { setState({ message: errorText(error) }); }
    }
    return <Panel title={title}>{ready
        ? <form className="entry-form" onSubmit={submit}>{children}
            <button className="primary-button" disabled={state.pending}>{state.pending ? 'Please wait…' : 'Continue'}</button>
            {state.message && <p role="status">{state.message}</p>}
        </form> : <Status ready={false} />}
    </Panel>;
}

function Security({ ready, accounts, onExpired }) {
    const [replacementPassword, setReplacementPassword] = useState('');
    const [version, setVersion] = useState(0);
    const state = useData(ready, api.sessions, version);
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);
    async function revoke(session) {
        setBusy(true);
        setError(null);
        try {
            await api.revokeSession(session.id);
            if (session.current) onExpired();
            else setVersion(value => value + 1);
        } catch (failure) { setError(failure); }
        finally { setBusy(false); }
    }
    const sessions = list(state.data, 'sessions');
    return <div className="view-stack">
        <Panel title="Active sessions">{sessions.length ? <ul className="line-list">{sessions.map(session =>
            <li key={session.id}><span className="grow">{session.current ? 'Current session' : 'Other session'}</span>
                <button className="text-action" disabled={busy} onClick={() => revoke(session)}>Revoke</button>
            </li>)}</ul> : <Status ready={ready} error={state.error} pending={state.pending} empty="No sessions." />}
            {error && <p className="notice" role="alert">{errorText(error)}</p>}
        </Panel>
        <Records title="Recent sign-ins" ready={ready} load={api.loginHistory} field="events" version={version}
            render={event => <><span className="grow">{new Date(event.created_at).toLocaleString('en-GB')}</span>
                <span>{event.revoked_at ? 'Revoked' : new Date(event.expires_at) <= new Date() ? 'Expired' : 'Active'}</span></>} />
        <TaskForm title="Set a transaction PIN" ready={ready} perform={async fields => {
            await api.configurePin(fields);
            return 'Transaction PIN configured.';
        }}>
            <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            <label>New transaction PIN<input name="pin" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{6}" required /></label>
            <label>Fresh authenticator code<input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required /></label>
        </TaskForm>
        <TaskForm title="Change password" ready={ready} perform={async fields => {
            await api.changePassword(fields);
            await api.logout().catch(() => {});
            setReplacementPassword('');
            onExpired();
        }}>
            <PasswordField />
            <PasswordField name="new_password" label="New password" fresh
                onChange={event => setReplacementPassword(event.target.value)} />
            <PasswordRequirements value={replacementPassword} />
            <PasswordField name="confirm_password" label="Confirm new password" fresh />
            <label>Fresh authenticator code<input name="otp" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required /></label>
        </TaskForm>
        <TaskForm title="Account freeze" ready={ready} perform={async fields => {
            const state = await api.setAccountFreeze(fields.account, fields.action === 'freeze', fields.otp);
            return state.outgoing_blocked ? 'Outgoing activity is restricted.' : 'Outgoing activity is available.';
        }}>
            <label>Account<select name="account" required defaultValue="">
                <option value="" disabled>Select an account</option>
                {list(accounts.data, 'accounts').map(account => <option key={account.id} value={account.id}>{account.currency} • {account.account_number?.slice(-4)}</option>)}
            </select></label>
            <label>Action<select name="action"><option value="freeze">Freeze outgoing activity</option><option value="unfreeze">Lift my freeze</option></select></label>
            <label>Fresh authenticator code<input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required /></label>
        </TaskForm>
    </div>;
}

function Payments({ ready, data, refresh }) {
    const [operation, setOperation] = useState('transfer');
    const accounts = list(data.accounts.data, 'accounts');
    return <div className="view-stack">
        {ready && <ConfirmedAction title="Banking payment"
            prepare={({ account, destination, amount }) => ({
                operation,
                body: operation === 'transfer'
                    ? { source_account_id: account, destination_account_id: destination.trim(), amount }
                    : { account_id: account, amount },
                currency: accounts.find(item => item.id === account)?.currency
            })}
            describe={draft => `Confirm ${words(draft.operation)} of ${money(draft.body.amount, draft.currency)}.`}
            execute={(draft, pin, key) => api.payment(draft.operation, draft.body, pin, key)}
            refresh={refresh}>
            <label>Type<select name="operation" value={operation} onChange={event => setOperation(event.target.value)}>
                <option value="transfer">Transfer</option><option value="deposit">Simulated deposit</option><option value="withdrawal">Withdrawal</option>
            </select></label>
            <label>Account<select name="account" aria-label="Source account" required defaultValue=""><option value="" disabled>Select an account</option>
                {accounts.map(account => <option key={account.id} value={account.id}>{account.currency} • {account.account_number?.slice(-4)}</option>)}
            </select></label>
            {operation === 'transfer' && <label>Destination account ID<input name="destination" required /></label>}
            <label>Amount<input name="amount" inputMode="decimal" pattern="[0-9]+([.][0-9]+)?" required /></label>
            <p className="notice">If the result is uncertain, check transaction history before starting another payment.</p>
        </ConfirmedAction>}
        <Transactions ready={ready} state={data.transactions} accounts={data.accounts} />
    </div>;
}

function HelpCentre({ ready }) {
    const [version, setVersion] = useState(0);
    return <div className="view-stack">
        <TaskForm title="Open a support case" ready={ready} onDone={() => setVersion(value => value + 1)} perform={async fields => {
            await api.openSupportCase(fields);
            return 'Case submitted.';
        }}>
            <label>Category<select name="category"><option value="general">General</option><option value="payment">Payment</option>
                <option value="complaint">Complaint</option><option value="fraud">Report fraud</option></select></label>
            <label>Subject<input name="subject" required maxLength={120} /></label>
            <label>Message<textarea name="message" required maxLength={2000} /></label>
        </TaskForm>
        <Records title="Support cases" ready={ready} load={api.supportCases} field="cases" version={version}
            render={row => <><strong className="grow">{row.subject}</strong><span>{words(row.status)}</span></>} />
    </div>;
}

function AccountOpeningForm({ ready, tab, onDone }) {
    const [attempt, setAttempt] = useState(0);
    const [search, setSearch] = useState('');
    const [selected, setSelected] = useState('');
    const state = useData(ready, api.publicCurrencies, attempt);
    const currencies = list(state.data, 'currencies');
    const { query, matches, visible } =
        searchCurrencyCatalogue(currencies, search, selected);

    if (!ready) return <Panel title="Open an account">
        <Status ready={false} />
    </Panel>;

    if (state.error) return <Panel title="Open an account">
        <p role="alert">
            {state.error.status === 429
                ? 'Too many requests. Please wait before trying again.'
                : 'The currency catalogue is temporarily unavailable.'}
        </p>
        {state.error.status !== 429 && <button
            type="button"
            className="text-action"
            onClick={() => setAttempt(value => value + 1)}>
            Retry currency catalogue
        </button>}
    </Panel>;

    if (state.pending || !state.data) return <Panel title="Open an account">
        <p role="status">Loading supported currencies…</p>
    </Panel>;

    if (!currencies.length) return <Panel title="Open an account">
        <p role="status">No supported currencies are currently available.</p>
    </Panel>;

    return <TaskForm title="Open an account"
        ready={ready}
        perform={api.createAccount}
        onDone={onDone}>

        <label>Account type
            <select name="account_type"
                defaultValue={tab === 'Savings' ? 'savings' : 'current'}>
                <option value="current">Current account</option>
                <option value="savings">Savings account</option>
            </select>
        </label>

        <label>Search supported currencies
            <input type="search"
                value={search}
                autoComplete="off"
                placeholder="Search name or currency code"
                onChange={event => setSearch(event.target.value)}
                onKeyDown={event => {
                    if (event.key === 'Enter') event.preventDefault();
                }}
            />
        </label>

        {query && !matches.length &&
            <small role="status">No matching currencies.</small>}

        <label>Currency
            <select name="currency"
                value={selected}
                required
                onChange={event => setSelected(event.target.value)}>
                <option value="">Select a currency</option>
                {visible.map(row => <option key={row.code} value={row.code}>
                    {row.code} — {row.name}
                </option>)}
            </select>
        </label>

        <p className="notice">
            Account opening is subject to identity verification
            and regulatory eligibility. Selecting a supported
            currency does not guarantee account approval.
        </p>

    </TaskForm>;
}

function BankingView({ ready, data, accountForm, setAccountForm, refresh }) {
    const [tab, setTab] = useState('Overview');
    const accountState = tab === 'Savings' && data.accounts.data ? {
        ...data.accounts, data: { accounts: list(data.accounts.data, 'accounts').filter(row => row.account_type === 'savings') }
    } : data.accounts;
    function selectTab(value) { setAccountForm(false); setTab(value); }
    return <div className="view-stack">
        <nav className="banking-tabs" aria-label="Banking sections">
            {['Overview', 'Accounts', 'Savings'].map(value => <button key={value} type="button"
                aria-pressed={tab === value} onClick={() => selectTab(value)}>{value}</button>)}
        </nav>
        {tab === 'Overview' && <BalanceCard ready={ready} portfolio={data.portfolio} refresh={refresh} />}
        <Accounts ready={ready} state={accountState} onOpen={() => setAccountForm(!accountForm)} />
        {accountForm && <AccountOpeningForm
            key={tab}
            ready={ready}
            tab={tab}
            onDone={() => { setAccountForm(false); refresh(); }}
        />}
        {tab === 'Overview' && <Transactions ready={ready} state={data.transactions} accounts={data.accounts} compact />}
    </div>;
}

function ApplicationView({ route, ready, role, version, data, onExpired, accountForm, setAccountForm, refresh }) {
    if (route === 'banking') return <BankingView {...{ ready, data, accountForm, setAccountForm, refresh }} />;
    if (route === 'payments') return <Payments ready={ready} data={data} refresh={refresh} />;
    if (route === 'notifications') return <Notifications ready={ready} state={data.notifications} refresh={refresh} />;
    if (route === 'security') return <Security ready={ready} accounts={data.accounts} onExpired={onExpired} />;
    if (route === 'help') return <HelpCentre ready={ready} />;
    const accounts = list(data.accounts.data, 'accounts');
    if (route === 'global-finance') return <div className="view-stack"><CurrencyPanel ready={ready} state={data.pairs} />
        {ready && <Exchange api={api} accounts={accounts} pairs={list(data.pairs.data, 'pairs')} refresh={refresh} />}</div>;
    if (route === 'insights') return <Spending ready={ready} state={data.spending} />;
    if (route === 'connect') return <div className="view-stack"><Records title="Remittance transfers" ready={ready} version={version} load={api.remittanceTransfers} field="transfers"
        render={row => <><strong className="grow">{row.reference ?? row.id}</strong><span>{words(row.status)}</span></>} />
        {ready && <ConnectWorkflows api={api} accounts={accounts} refresh={refresh} />}</div>;
    if (route === 'pay' && ready && role === 'admin') return <PayDisputeQueue api={api} />;
    if (route === 'pay') return <div className="view-stack">
        {ready ? <><PayWorkspace api={api} accounts={accounts} activityVersion={version} refresh={refresh} />
            <PayCapture api={api} accounts={accounts} refresh={refresh} /></> :
            <Panel title="Payment activity"><Status ready={false} /></Panel>}
    </div>;
    if (route === 'cards') return <div className="view-stack"><Records title="Your cards" ready={ready} version={version} load={api.cards} field="cards"
        render={row => <><strong className="grow">{row.label}</strong><span>{words(row.status)} · {row.id}</span></>} />
        {ready && <CardsControls api={api} accounts={accounts} refresh={refresh} />}</div>;
    if (route === 'ai') return <TaskForm title="Ask FinTrans AI" ready={ready}
        perform={async ({ topic }) => (await api.assistant(topic)).answer}>
        <p>Simulated guidance. Use the Help Centre for human review.</p>
        <label>Topic<select name="topic">{['accounts', 'transactions', 'transfers', 'rates', 'receipts', 'cards', 'security', 'support']
            .map(topic => <option key={topic}>{topic}</option>)}</select></label>
    </TaskForm>;
    if (route === 'more') return <div className="view-stack"><ApplicationTiles /><SecurityLinks /></div>;
    return <Panel title="Organisation transfers"><p className="notice">The organisation transfer workspace is awaiting backend integration.</p></Panel>;
}

function Dashboard({ user, onExit }) {
    const [route, setRoute] = useState(routes);
    const [accountForm, setAccountForm] = useState(false);
    const [search, setSearch] = useState('');
    const [version, setVersion] = useState(0);
    const [welcomeRevision, setWelcomeRevision] = useState(0);
    const ready = true;
    const data = {
        accounts: useData(ready, api.accounts, version), transactions: useData(ready, api.transactions, version),
        notifications: useData(ready, api.notifications, version), spending: useData(ready, loadSpending, version),
        pairs: useData(ready, api.fxPairs, version), portfolio: useData(ready, api.portfolio, version)
    };
    useEffect(() => {
        const onHash = () => { setRoute(routes()); setSearch(''); };
        addEventListener('hashchange', onHash);
        return () => removeEventListener('hashchange', onHash);
    }, []);
    const revoked = Object.values(data).some(state => state.error?.status === 401);
    useEffect(() => {
        if (revoked) onExit(true);
    }, [revoked, onExit]);
    function openAccount() { setAccountForm(true); window.location.hash = 'banking'; }
    const current = applications.find(app => app.id === route);
    const title = current?.name ?? ({ payments: 'Payments', security: 'Security Centre', help: 'Help Centre', notifications: 'Notifications', more: 'More' })[route];
    const matches = search.trim() && applications.filter(app => app.name.toLowerCase().includes(search.trim().toLowerCase()));
    if (revoked) return null;
    return <>
        <a className="skip" href="#main-content" onClick={event => {
            event.preventDefault();
            document.getElementById('main-content').focus();
        }}>Skip to main content</a>
        <header className="top-bar dashboard-header">
            <RouteLink route="home" className="brand">
                <BrandIdentity />
            </RouteLink>
            <div className="search-wrap">
                <label className="search"><Search size={20} /><input value={search} onChange={event => setSearch(event.target.value)}
                    placeholder="Search FinTrans applications…" aria-label="Search FinTrans applications" /></label>
                {search.trim() && <ul className="search-results">
                    {matches.length ? matches.map(app => <li key={app.id}><RouteLink route={app.id}>{app.name}</RouteLink></li>) : <li>No applications found.</li>}
                </ul>}
            </div>
            <div className="header-actions">
                <RouteLink route="notifications" aria-label="Notifications"><Bell size={21} /></RouteLink>
                <RouteLink route="help" aria-label="Help Centre" className="wide-only"><CircleHelp size={21} /></RouteLink>
                <RouteLink route="security" aria-label="Security Centre" className="wide-only"><Shield size={21} /></RouteLink>
                <button className="sign-in" onClick={() => onExit(false)}>Sign out</button>
            </div>
            <MobileNav route={route} />
        </header>
        <div className="page-shell"><Sidebar route={route} />
            <main id="main-content" tabIndex={-1}>
                {user?.role === 'customer' && !revoked && <Welcome key={user.id} api={api} active revision={welcomeRevision} />}
                {route === 'home' ? <Home data={data} ready={ready && !revoked} onOpen={openAccount} refresh={() => setVersion(n => n + 1)} />
                    : <div className="single-view"><div className="view-heading"><h1>{title}</h1>{current && <p>{current.description}</p>}</div>
                        {user?.role === 'customer' && !revoked && route === 'security' && <WelcomeSettings api={api} onSaved={() => setWelcomeRevision(value => value + 1)} />}
                        <ApplicationView key={route} route={route} ready={ready} role={user?.role} version={version} data={data} onExpired={() => onExit(true)}
                            accountForm={accountForm} setAccountForm={setAccountForm} refresh={() => setVersion(n => n + 1)} />
                    </div>}
            </main>
        </div>
    </>;
}

function App() {
    const [user, setUser] = useState(null);
    const [authMode, setAuthMode] = useState(null);
    const [message, setMessage] = useState('');

    async function exitDashboard(expired) {
        setUser(null);
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        window.scrollTo(0, 0);
        setMessage(expired ? 'Your session has ended.' : 'Signed out.');
        try { await api.logout(); }
        catch { if (!expired) setMessage('Signed out here. Server session revocation could not be confirmed.'); }
    }

    if (user) return <Dashboard user={user} onExit={exitDashboard} />;
    if (authMode) return <main className="auth-shell">
        <Authentication api={api} initialMode={authMode} onboarding={CustomerOnboarding}
            brand={<div className="brand auth-brand"><BrandIdentity /></div>}
            onClose={() => { setAuthMode(null); void api.logout().catch(() => {}); }}
            onSignIn={identity => {
                if (!routeIds.has(window.location.hash.slice(1))) window.history.replaceState(null, '', '#home');
                setMessage('');
                setAuthMode(null);
                setUser(identity);
                window.scrollTo(0, 0);
            }} />
    </main>;
    return <PublicHome api={api} message={message}
        onSignIn={() => setAuthMode('login')} onRegister={() => setAuthMode('register')} />;
}

createRoot(document.getElementById('root')).render(<App />);
