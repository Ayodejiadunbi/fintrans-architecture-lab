import React, { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { BrandIdentity } from './Brand.jsx';
import { applications } from './navigation.mjs';
import globe from './assets/fintrans-globe-transparent.webp';
import connectivity from './assets/fintrans-global-connectivity.png';
import assistant from './assets/assistant.png';
import promoPhone from './assets/promo-phone.png';

const navigation = [
    ['personal', 'Personal'], ['business', 'Business'], ['services', 'Products & Services'],
    ['about', 'About Us'], ['contact', 'Contact Us']
];
const searchable = [
    ...navigation, ['currencies', 'Supported currencies'], ['help', 'Help Centre'],
    ['security-info', 'Security and customer protection'], ['mobile-app', 'Mobile app'],
    ['faq', 'Frequently asked questions'], ['legal', 'Prototype and service availability'],
    ...applications.map(({ id, name, description }) => ['product-' + id, name, description])
];

const productAvailability = {
    banking: 'Simulated accounts and everyday banking. Interest-bearing savings is planned.',
    connect: 'Simulated transfers and funding. Bill payments are planned.',
    express: 'The dedicated Express workspace is planned.',
    'global-finance': 'Simulated currency exchange and remittance.',
    pay: 'Simulated account and card payments, including protected payments.',
    cards: 'Simulated cards with spending and freeze controls.',
    insights: 'Spending summaries and budgets from simulated account activity.',
    ai: 'Simulated guidance on FinTrans services and security.'
};

function PublicSearch() {
    const [query, setQuery] = useState('');
    const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = words.length ? searchable.filter(item =>
        words.every(word => item.slice(1).join(' ').toLowerCase().includes(word))) : [];
    return <details className="public-search" onToggle={event => {
        if (event.currentTarget.open) event.currentTarget.querySelector('input')?.focus();
    }}>
        <summary><Search size={17} aria-hidden="true" /> Search</summary>
        <div className="public-search-box" role="search" aria-label="Public content">
            <label>Search FinTrans<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
            {words.length > 0 && (matches.length ? <ul>{matches.map(([id, label]) =>
                <li key={id}><a href={'#' + id} onClick={event => {
                    event.currentTarget.closest('details').open = false;
                    setQuery('');
                }}>{label}</a></li>)}</ul> : <p role="status">No public content found.</p>)}
        </div>
    </details>;
}

function PublicCurrencies({ api }) {
    const [state, setState] = useState({ loading: true });
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        api.publicCurrencies(controller.signal).then(result => {
            if (!controller.signal.aborted) setState({ currencies: result.currencies });
        }).catch(error => {
            if (!controller.signal.aborted) setState({ error: error.status === 429 ?
                'Too many requests. Please wait before retrying.' : 'The currency catalogue is temporarily unavailable.' });
        });
        return () => controller.abort();
    }, [api, attempt]);

    return <section id="currencies" className="public-section">
        <h2>Supported currencies</h2>
        <p>Currency support is separate from account and transfer eligibility. Regional currencies are listed once by their ISO code.</p>
        {state.loading && <p role="status">Loading currencies…</p>}
        {state.error && <div role="status"><p>{state.error}</p><button className="public-secondary" onClick={() => {
            setState({ loading: true });
            setAttempt(value => value + 1);
        }}>Retry currency catalogue</button></div>}
        {state.currencies?.length === 0 && <p>No active currencies are listed.</p>}
        {state.currencies?.length > 0 && <ul className="public-currencies">
            {state.currencies.map(({code, name, decimal_places}) => <li key={code}>
                <strong>{code}</strong><span>{name}</span><small>{decimal_places} decimal places</small>
            </li>)}
        </ul>}
    </section>;
}

const footerGroups = [
    ['Products and services', [['services', 'Our applications'], ['personal', 'Personal'], ['business', 'Business'], ['currencies', 'Supported currencies']]],
    ['Help and security', [['help', 'Help Centre'], ['security-info', 'Customer protection'], ['faq', 'FAQs']]],
    ['Legal', [['legal', 'Prototype and service availability']]],
    ['About us', [['about', 'Our mission'], ['contact', 'Contact Us'], ['mobile-app', 'Mobile app']]]
];

function Footer() {
    return <footer className="public-footer">
        <a className="brand" href="#public-top"><BrandIdentity /></a>
        <div className="public-footer-grid">{footerGroups.map(([label, links]) => <details key={label} open>
            <summary>{label}</summary>
            <ul>{links.map(([id, text]) => <li key={id}><a href={'#' + id}>{text}</a></li>)}</ul>
        </details>)}</div>
        <p id="legal">FinTrans Global is an academic prototype. Financial services are simulated and no real funds are processed.</p>
    </footer>;
}

export function PublicHome({ api, onSignIn, onRegister, message }) {
    return <div className="public-site" id="public-top">
        <a href="#public-main" className="skip">Skip to main content</a>
        <header className="public-header">
            <a className="brand" href="#public-top"><BrandIdentity /></a>
            <nav className="public-desktop-nav" aria-label="Public navigation">{navigation.map(([id, label]) =>
                <a key={id} href={'#' + id}>{label}</a>)}</nav>
            <div className="public-header-actions">
                <PublicSearch />
                <details className="public-menu">
                    <summary>Menu</summary>
                    <nav aria-label="Public menu">{navigation.map(([id, label]) =>
                        <a key={id} href={'#' + id} onClick={event => {
                            event.currentTarget.closest('details').open = false;
                        }}>{label}</a>)}
                        <button onClick={onRegister}>Open an Account</button>
                    </nav>
                </details>
                <button className="public-secondary" onClick={onSignIn}>Sign In</button>
                <button className="public-primary header-register" onClick={onRegister}>Open an Account</button>
            </div>
        </header>
        <main id="public-main" tabIndex={-1} className="public-main">
            {message && <p className="notice" role="status">{message}</p>}
            <section className="public-hero" aria-labelledby="public-hero-heading">
                <div>
                    <h1 id="public-hero-heading">Connecting the World <span>Through Finance</span></h1>
                    <p>Secure, inclusive and intelligent banking for individuals and businesses worldwide.</p>
                    <strong>Connecting Africa to the World</strong>
                    <div className="public-cta">
                        <button className="public-primary" onClick={onRegister}>Open an Account</button>
                        <a className="public-secondary" href="#services">Explore Our Services</a>
                    </div>
                </div>
                <img src={globe} alt="World map with connections linking continents" fetchPriority="high" width="1774" height="887" />
            </section>
            <div className="public-strip">
                <a href="#help">Help Centre</a><a href="#security-info">Customer protection</a><a href="#currencies">Supported currencies</a>
            </div>
            <section id="services" className="public-section">
                <h2>Products &amp; Services</h2>
                <ol className="public-products">{applications.map(app => <li key={app.id} id={'product-' + app.id}>
                    <h3>{app.name}</h3><p>{productAvailability[app.id]}</p>
                </li>)}</ol>
            </section>
            <div className="public-split">
                <section id="personal" className="public-section"><h2>Personal banking</h2>
                    <p>Manage multi-currency accounts, make simulated payments and see your spending in one place.</p>
                    <button className="public-secondary" onClick={onRegister}>Open an Account</button>
                </section>
                <section id="business" className="public-section"><h2>Business financial solutions</h2>
                    <p>Explore simulated merchant checkout and protected payments. Business registration and organisation approvals are planned.</p>
                    <a className="public-secondary" href="#product-pay">Explore FinTrans Pay</a>
                </section>
            </div>
            <PublicCurrencies api={api} />
            <section id="security-info" className="public-section">
                <h2>Security and customer protection</h2>
                <p>Customer access uses multi-factor authentication. Applicable financial actions require a transaction PIN. The Security Centre lets signed-in customers manage sessions and report suspected fraud.</p>
            </section>
            <section id="ai-info" className="public-section public-feature">
                <img src={assistant} alt="" loading="lazy" />
                <div><h2>Meet FinTrans AI</h2><p>Ask for simulated guidance on transfers, account services, customer support and security. Personalised budgeting and spending guidance are planned.</p>
                    <p>FinTrans AI cannot authorise payments or change your accounts.</p>
                    <button className="public-secondary" onClick={onSignIn}>Sign in to use FinTrans AI</button></div>
            </section>
            <section id="mobile-app" className="public-section public-feature">
                <img src={promoPhone} alt="FinTrans Global mobile app preview" loading="lazy" />
                <div><h2>Take FinTrans With You</h2><strong>Coming Soon</strong>
                    <p>Planned for the App Store and Google Play. You can use the responsive web interface today.</p></div>
            </section>
            <section id="about" className="public-section public-feature">
                <img src={connectivity} alt="Connected people across the world" loading="lazy" />
                <div><h2>About FinTrans Global</h2><p>Connecting Africa to the World through an inclusive platform for individuals and businesses.</p></div>
            </section>
            <section id="help" className="public-section"><h2>Help Centre</h2>
                <p>Read the public answers below. Sign in to access support tickets and the simulated Help Centre.</p>
                <a className="public-secondary" href="#faq">Browse FAQs</a>
            </section>
            <section id="contact" className="public-section"><h2>Contact Us</h2>
                <p>Use the signed-in Help Centre for support requests. Public telephone and email support are not available in the prototype.</p>
                <button className="public-secondary" onClick={onSignIn}>Sign in for support</button>
            </section>
            <section id="faq" className="public-section public-faq"><h2>Frequently asked questions</h2>
                <details><summary>Can I move real money?</summary><p>FinTrans Global uses simulated financial rails and does not process real money.</p></details>
                <details><summary>How do I register?</summary><p>Open an account to start personal registration. Contact verification, security setup and eligibility checks apply.</p></details>
                <details><summary>Does currency support guarantee a transfer?</summary><p>Availability depends on the account, corridor and eligibility checks for the requested service.</p></details>
            </section>
        </main>
        <Footer />
    </div>;
}
