import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createAdminApi } from './api.mjs';
import { applications, modules, permitted } from './navigation.mjs';
import { PayInvestigation, ReviewWorkspace, SupplementalTable } from './OperationalActions.jsx';
import mark from './assets/fintrans-mark.png';
import './styles.css';

const words = value => value.replaceAll('_', ' ');
const errorText = error => ({
    400:'Check the supplied details.',401:'Staff credentials or session could not be verified.',
    403:'This action requires permission or fresh authentication.',
    404:'This record is unavailable.',409:'The record changed or this request is already pending.',
    429:'Too many attempts. Wait before retrying.'
})[error?.status] ?? 'The service is temporarily unavailable.';

function Brand() {
    return <div className="brand"><img src={mark} alt="" /><div><strong>FinTrans Global</strong><small>Administration Portal</small></div></div>;
}

function Login({ api, message, onComplete }) {
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    return <main className="login"><Brand /><h1>Staff sign in</h1>
        <p>Use your assigned staff credentials and authenticator.</p>
        {message && <p role="status">{message}</p>}
        <form onSubmit={async event => {
            event.preventDefault();
            if (busy) return;
            const form = event.currentTarget;
            const values = Object.fromEntries(new FormData(form));
            setBusy(true);
            setError('');
            try { onComplete(await api.signIn(values)); }
            catch (failure) { setError(errorText(failure)); form.reset(); }
            finally { setBusy(false); }
        }}>
            <label>Staff email<input type="email" name="email" autoComplete="username" required maxLength={255} /></label>
            <label>Password<input type="password" name="password" autoComplete="current-password" required /></label>
            <label>Authenticator code<input name="otp" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required /></label>
            <button disabled={busy}>Sign in</button>
        </form>
        {error && <p role="alert">{error}</p>}
    </main>;
}

function useRecord(api, path, version = 0) {
    const [state, setState] = useState({});
    useEffect(() => {
        const controller = new AbortController();
        if (!path) return () => controller.abort();
        api.get(path, controller.signal).then(data => {
            if (!controller.signal.aborted) setState({ path, data });
        }).catch(error => {
            if (!controller.signal.aborted) setState({ path, error });
        });
        return () => controller.abort();
    }, [api,path,version]);
    return path && state.path === path ? state : {};
}

function Result({ state, children }) {
    if (state.error) return <p role="alert">{errorText(state.error)}</p>;
    if (!state.data) return <p role="status">Loading…</p>;
    return children(state.data);
}

function DataTable({ items, columns, caption }) {
    if (!items.length) return <p>No records match this view.</p>;
    return <div className="table-wrap" role="region" aria-label={caption} tabIndex={0}>
        <table><caption>{caption}</caption><thead><tr>
            {columns.map(column => <th key={column} scope="col">{words(column)}</th>)}
        </tr></thead><tbody>{items.map(row => <tr key={row.id}>{columns.map(column =>
            <td key={column}>{typeof row[column] === 'boolean' ? (row[column] ? 'Yes' : 'No') : row[column] ?? '—'}</td>)}</tr>)}</tbody></table>
    </div>;
}

function Metrics({ api }) {
    const state = useRecord(api, '/metrics');
    return <Result state={state}>{({totals,daily}) => <>
        <div className="kpis">{totals.map(row => <section key={row.metric}>
            <h2>{row.metric === 'new_customers_30d' ? 'New customers · 30 days' : 'Completed Banking transactions · 30 days'}</h2>
            <strong>{row.value}</strong>
        </section>)}</div>
        <section className="panel"><h2>Banking transaction monitoring</h2><p>Completed transactions per UTC day, last seven days.</p>
            {daily.length ? <ul className="chart">{daily.map(row =>
                <li key={row.day}><span>{row.day}</span><meter aria-label={'Completed transactions on ' + row.day} min="0" max={Math.max(...daily.map(item => Number(item.completed)))} value={row.completed} />
                    <strong>{row.completed}</strong></li>)}</ul> : <p>No completed Banking activity in this period.</p>}</section>
    </>}</Result>;
}

function Health({ api }) {
    const state = useRecord(api, '/health');
    return <Result state={state}>{data => <section className="panel">
        <h2>Service checks</h2><dl><dt>Administrative API</dt><dd>{data.api}</dd><dt>Database connectivity</dt><dd>{data.database}</dd></dl>
        <p>Financial service probes, reconciliation status, error rates and latency metrics are unavailable in this environment.</p>
    </section>}</Result>;
}

function SuspensionQueue({ api, permissions }) {
    const [version, setVersion] = useState(0);
    const [feedback, setFeedback] = useState({});
    const [busy, setBusy] = useState(false);
    const state = useRecord(api, '/suspensions', version);
    const maker = permissions.includes('staff.suspension.request');
    const approver = permissions.includes('staff.suspension.approve');
    async function perform(event, action) {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        const form = event.currentTarget;
        try {
            await action(Object.fromEntries(new FormData(form)));
            form.reset();
            setVersion(value => value + 1);
            setFeedback({ notice:'Request accepted.' });
        } catch (error) { setFeedback({ error:errorText(error) }); }
        finally { setBusy(false); }
    }
    return <section className="panel"><h2>Staff suspension requests</h2>
        <Result state={state}>{data => <DataTable caption="Latest suspension requests" items={data.items}
            columns={['id','target','maker','reason','approver','decided_at']} />}</Result>
        {(maker || approver) && <form onSubmit={event => perform(event, values => api.post('/session/step-up', values))}>
            <label>Fresh authenticator code<input name="otp" inputMode="numeric" pattern="[0-9]{6}" required /></label>
            <button disabled={busy}>Verify for five minutes</button>
        </form>}
        {maker && <form onSubmit={event => perform(event, values => api.post('/suspensions', values))}>
            <label>Target staff ID<input name="target" required maxLength={36} /></label>
            <label>Reason<select name="reason"><option value="security_incident">Security incident</option><option value="employment_status">Employment status</option><option value="access_review">Access review</option></select></label>
            <button disabled={busy}>Request suspension</button></form>}
        {approver && <form onSubmit={event => perform(event, values => api.post('/suspensions/' + encodeURIComponent(values.id) + '/approve', {}))}>
            <label>Reviewed request ID<input name="id" required maxLength={36} /></label>
            <button disabled={busy}>Approve and revoke access</button></form>}
        {feedback.error && <p role="alert">{feedback.error}</p>}{feedback.notice && <p role="status">{feedback.notice}</p>}
    </section>;
}

function Records({ api, item, staff, selected }) {
    const [page, setPage] = useState(1);
    const state = useRecord(api, '/' + item.id + '?page=' + page);
    const detail = useRecord(api, selected ? '/' + item.id + '/' + selected : null);
    return <>
        {selected && <section className="panel"><h2>Selected record</h2>
            <Result state={detail}>{data => <DataTable caption="Record details" items={[data.record]}
                columns={item.id === 'customers' ?
                    ['id','display_name','residence_country_code','kyc_status','aml_status','contact_verified'] :
                    item.columns} />}</Result></section>}
        <section className="panel">
            <Result state={state}>{data => <>
                <DataTable items={data.items} columns={item.id === 'staff' ? ['id', ...item.columns] : item.columns} caption={item.title} />
                <div className="pagination"><button disabled={page === 1} onClick={() => setPage(page-1)}>Previous</button>
                    <span>Page {page}</span><button disabled={!data.more || page === 999} onClick={() => setPage(page+1)}>Next</button></div>
            </>}</Result>
        </section>
        {item.id === 'staff' && <SuspensionQueue api={api} permissions={staff.permissions} />}
    </>;
}

function Portal({ api, staff, signOut }) {
    const [current, setCurrent] = useState(modules[0]);
    const [selected, setSelected] = useState(null);
    const [query, setQuery] = useState('');
    const [submitted, setSubmitted] = useState('');
    const [navigationOpen, setNavigationOpen] = useState(false);
    const state = useRecord(api, submitted ? '/search?q=' + encodeURIComponent(submitted) : null);
    function navigate(item, id = null) {
        setCurrent(item);
        setSelected(id);
        setNavigationOpen(false);
        setSubmitted('');
    }
    return <div className="portal">
        <a className="skip" href="#content">Skip to main content</a>
        <aside className={'sidebar' + (navigationOpen ? ' open' : '')} id="portal-navigation">
            <Brand /><nav aria-label="Administration">{modules.filter(item => permitted(staff.permissions,item)).map(item =>
                <button key={item.id} onClick={() => navigate(item)} aria-current={current.id === item.id ? 'page' : undefined}>
                    {item.title}{item.planned && <small>Planned</small>}
                </button>)}</nav>
        </aside>
        <header>
            <button className="menu" aria-controls="portal-navigation" aria-expanded={navigationOpen}
                onClick={() => setNavigationOpen(!navigationOpen)}>Menu</button>
            <form className="search" role="search" onSubmit={event => { event.preventDefault(); setSubmitted(query.trim()); }}>
                <label>Search permitted records<input type="search" value={query} minLength={2} maxLength={80} required onChange={event => setQuery(event.target.value)} /></label>
                <button>Search</button>
            </form>
            <div className="profile"><strong>{staff.display_name}</strong><small>{staff.title}</small></div>
            <button onClick={signOut}>Sign out</button>
        </header>
        <main id="content" tabIndex={-1}>
            <nav aria-label="Breadcrumb" className="breadcrumb">Administration / {current.title}</nav>
            <h1>{current.title}</h1>
            {submitted && <section className="panel"><h2>Search results</h2><Result state={state}>{data =>
                data.results.length ? <ul>{data.results.map(result => <li key={result.id}>
                    <button onClick={() => navigate(modules.find(item => item.id === result.section), result.id)}>{result.label}</button>
                </li>)}</ul> : <p>No permitted records match your search.</p>}</Result></section>}
            {current.id === 'overview' && <>
                {staff.permissions.includes('metrics.read') && <Metrics api={api} />}
                <div className="overview">
                    <section className="panel"><h2>Work queues</h2><ul>{modules.filter(item =>
                        ['compliance','staff','disputes','support'].includes(item.id) && permitted(staff.permissions,item)).map(item =>
                        <li key={item.id}><button onClick={() => navigate(item)}>{item.title}</button></li>)}</ul>
                        <p>Notifications are unavailable. Open your permitted queues to check for work.</p></section>
                    <section className="panel"><h2>Platform applications</h2><ol>{applications.map(name => <li key={name}>{name}</li>)}</ol></section>
                </div>
                {staff.permissions.includes('health.read') && <Health api={api} />}
                {staff.permissions.includes('audit.read') && <Records api={api} item={modules.find(item => item.id === 'audit')} staff={staff} />}
            </>}
            {current.planned && <section className="panel"><h2>Planned module</h2><p>No staff actions are available here.</p></section>}
            {current.metrics && <Metrics api={api} />}
            {current.health && <Health api={api} />}
            {current.columns && <Records key={current.id} api={api} item={current} staff={staff} selected={selected} />}
            {['payments','disputes'].includes(current.id) &&
                <PayInvestigation key={current.id} api={api} permissions={staff.permissions} disputes={current.id === 'disputes'} />}
            {current.id === 'payments' && <SupplementalTable api={api} path="/merchants" Table={DataTable}
                caption="Merchants" columns={['id','name','active']} />}
            {current.id === 'treasury' && <SupplementalTable api={api} path="/pay-reconciliation" Table={DataTable}
                caption="Pay posting comparison by currency" columns={['id','posting_count','mismatched_postings']} />}
            {['overview','compliance'].includes(current.id) && <ReviewWorkspace api={api} kind="onboarding" permissions={staff.permissions} Table={DataTable} />}
            {['overview','transactions'].includes(current.id) && <ReviewWorkspace api={api} kind="reversal" permissions={staff.permissions} Table={DataTable} />}
        </main>
    </div>;
}

function App() {
    const [staff, setStaff] = useState(null);
    const [message, setMessage] = useState('');
    const [api] = useState(() => createAdminApi(globalThis.fetch, () => {
        setStaff(null);
        setMessage('Your staff session has ended.');
    }));
    return staff ? <Portal api={api} staff={staff} signOut={async () => {
        setStaff(null);
        setMessage('Signed out.');
        try { await api.signOut(); }
        catch { setMessage('Signed out locally. Server revocation could not be confirmed.'); }
    }} /> : <Login api={api} message={message} onComplete={setStaff} />;
}

createRoot(document.getElementById('root')).render(<App />);
