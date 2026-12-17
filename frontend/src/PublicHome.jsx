import React, { useEffect, useState } from 'react';
import {
    Search, Landmark, Send, Globe, SlidersHorizontal,
    Wallet, CreditCard, BarChart3, Sparkles,
    Headset, ChevronRight, Apple, Play, Smartphone
} from 'lucide-react';
import { BrandIdentity } from './Brand.jsx';
import { applications } from './navigation.mjs';
import { PublicHero } from './PublicHero.jsx';
import { PublicApplicationDialog } from './PublicApplicationDialog.jsx';
import connectivity from './assets/fintrans-global-connectivity.png';
import assistant from './assets/assistant.png';
import promoPhone from './assets/promo-phone.png';

import appBanking from './assets/marketing/app-banking.webp';
import appConnect from './assets/marketing/app-connect.webp';
import appExpress from './assets/marketing/app-express.webp';
import appGlobalFinance from './assets/marketing/app-global-finance.webp';
import appPay from './assets/marketing/app-pay.webp';
import appCards from './assets/marketing/app-cards.webp';
import appInsights from './assets/marketing/app-insights.webp';
import appAi from './assets/marketing/app-ai.webp';

const navigation = [
    ['personal', 'Personal'], ['business', 'Business'], ['services', 'Products & Services'],
    ['about', 'About Us'], ['contact', 'Contact Us']
];
const searchable = [
    ...navigation, ['currencies', 'Supported currencies'], ['help', 'Help Centre'],
    ['security-info', 'Security and customer protection'], ['mobile-app', 'Mobile app'],
    ['faq', 'Frequently asked questions'], ['legal', 'Regulatory information and service availability'],
    ...applications.map(({ id, name, description }) => ['product-' + id, name, description])
];

const productImages = {
    'banking': appBanking,
    'connect': appConnect,
    'express': appExpress,
    'global-finance': appGlobalFinance,
    'pay': appPay,
    'cards': appCards,
    'insights': appInsights,
    'ai': appAi
};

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

const featuredCurrencyCodes = [
    'GBP', 'USD', 'EUR', 'NGN',
    'GHS', 'KES', 'ZAR', 'CAD'
];

const currencyFlags = {
    AOA: '🇦🇴',
    AUD: '🇦🇺',
    BWP: '🇧🇼',
    CAD: '🇨🇦',
    CHF: '🇨🇭',
    EGP: '🇪🇬',
    ETB: '🇪🇹',
    EUR: '🇪🇺',
    GBP: '🇬🇧',
    GHS: '🇬🇭',
    GMD: '🇬🇲',
    JPY: '🇯🇵',
    KES: '🇰🇪',
    MAD: '🇲🇦',
    NGN: '🇳🇬',
    RWF: '🇷🇼',
    SLE: '🇸🇱',
    TZS: '🇹🇿',
    UGX: '🇺🇬',
    USD: '🇺🇸',
    XAF: '🌍',
    XOF: '🌍',
    ZAR: '🇿🇦',
    ZMW: '🇿🇲'
};

function PublicCurrencies({ api }) {
    const [state, setState] = useState({ loading: true });
    const [attempt, setAttempt] = useState(0);
    const [expanded, setExpanded] = useState(false);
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

    const currencies = state.currencies ?? [];

    const orderedCurrencies = [
        ...featuredCurrencyCodes
            .map(code => currencies.find(currency => currency.code === code))
            .filter(Boolean),
        ...currencies.filter(currency =>
            !featuredCurrencyCodes.includes(currency.code))
    ];

    const visibleCurrencies = expanded
        ? orderedCurrencies
        : orderedCurrencies.slice(0, 8);

    return <section id="currencies" className="public-section public-currency-section">
        <h2>Bank in multiple currencies</h2>
        <p className="public-currency-intro">
            Manage your money across borders.
        </p>

        {state.loading && <p role="status">Loading currencies…</p>}

        {state.error && <div role="status">
            <p>{state.error}</p>
            <button className="public-secondary" onClick={() => {
                setState({ loading: true });
                setAttempt(value => value + 1);
            }}>Retry currency catalogue</button>
        </div>}

        {state.currencies?.length === 0 &&
            <p>No active currencies are listed.</p>}

        {currencies.length > 0 && <>
            <ul id="public-currency-list" className="public-currencies">
                {visibleCurrencies.map(({ code, name }) => <li key={code}>
                    <span className="public-currency-flag" aria-hidden="true">
                        {currencyFlags[code] ?? '🌐'}
                    </span>
                    <strong>{code}</strong>
                    <span className="public-currency-name">{name}</span>
                </li>)}
            </ul>

            {currencies.length > 8 &&
                <button
                    type="button"
                    className="public-secondary public-currency-toggle"
                    aria-expanded={expanded}
                    aria-controls="public-currency-list"
                    onClick={() => setExpanded(value => !value)}
                >
                    {expanded
                        ? 'Show less'
                        : `See all ${currencies.length} supported currencies`}
                </button>
            }
        </>}

        <p className="public-currency-disclaimer">
            Currency support is separate from account and transfer
            eligibility. Regional currencies are listed once by their ISO code.
        </p>
    </section>;
}


const footerGroups = [
    ['Products and services', [
        ['personal', 'Personal banking'],
        ['business', 'Business banking'],
        ['product-express', 'International transfers'],
        ['product-global-finance', 'Currency exchange'],
        ['product-banking', 'Savings'],
        ['product-pay', 'Payments']
    ]],
    ['Help and security', [
        ['help', 'Help Centre'],
        ['security-info', 'Fraud and security'],
        [null, 'Service status'],
        ['contact', 'Contact us'],
        [null, 'Accessibility'],
        ['ai-info', 'Virtual assistant']
    ]],
    ['Legal', [
        [null, 'Terms and conditions'],
        [null, 'Privacy policy'],
        [null, 'Cookie policy'],
        ['legal', 'Regulatory information'],
        [null, 'Complaints']
    ]],
    ['About us', [
        ['about', 'About FinTrans'],
        ['about', 'Our mission'],
        ['about', 'Financial inclusion'],
        [null, 'Careers'],
        [null, 'News and insights']
    ]]
];

function SocialIcon({ name }) {
    const paths = {
        X: 'M18.9 2H22l-6.8 7.8L23.2 22h-6.3l-4.9-7.4L5.5 22H2.3l8.2-9.4L.8 2h6.5l4.5 6.8L18.9 2ZM17.8 20h1.7L6.3 4H4.5Z',
        Facebook: 'M14 22v-9h3l.5-4H14V7c0-1 .3-2 2-2h2V2.4C17 2.1 16 2 15 2c-3.3 0-5 2-5 5v2H7v4h3v9z',
        TikTok: 'M14 2h4c0 3 2 5 5 5v4c-2 0-4-.7-5-2v8a7 7 0 1 1-7-7v4a3 3 0 1 0 3 3Z'
    };

    if (name === 'Instagram') {
        return <svg viewBox="0 0 24 24" width="24" height="24"
            fill="none" stroke="currentColor" strokeWidth="2"
            aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="5" />
            <circle cx="12" cy="12" r="4" />
            <circle cx="17.5" cy="6.5" r="1"
                fill="currentColor" stroke="none" />
        </svg>;
    }

    return <svg viewBox="0 0 24 24" width="24" height="24"
        fill="currentColor" aria-hidden="true">
        <path d={paths[name]} />
    </svg>;
}

function Footer() {
    return <footer className="public-footer">
        <div className="public-footer-inner">
            <div className="public-footer-brand">
                <a className="brand" href="#public-top">
                    <BrandIdentity />
                </a>
                <p>Connecting Africa to the World.</p>
            </div>

            <nav className="public-footer-grid" aria-label="Footer navigation">
                {footerGroups.map(([label, links]) =>
                    <section key={label}>
                        <h3>{label}</h3>
                        <ul>
                            {links.map(([id, text]) =>
                                <li key={text}>
                                    {id
                                        ? <a href={'#' + id}>{text}</a>
                                        : <span className="public-footer-pending">
                                            {text}
                                            <small>Coming soon</small>
                                        </span>
                                    }
                                </li>
                            )}
                        </ul>
                    </section>
                )}
            </nav>

            <div className="public-footer-social">
                <h3>Connect with us on social media</h3>

                <div className="public-social-links">
                    {['X', 'Facebook', 'TikTok', 'Instagram'].map(name =>
                        <span key={name} className="public-social-item">
                            <span className="public-social-icon">
                                <SocialIcon name={name} />
                            </span>
                            <span>{name}</span>
                        </span>
                    )}
                </div>

                <small>Official social channels coming soon.</small>
            </div>

            <div className="public-footer-bottom">
                <p id="legal">
                    FinTrans Global is currently in pre-launch development.
                    Financial services are simulated and no real funds
                    are processed.
                </p>

                <p>
                    © {new Date().getFullYear()} FinTrans Global.
                    All rights reserved.
                </p>
            </div>
        </div>
    </footer>;
}

export function PublicHome({ api, onSignIn, onRegister, message }) {
    const [selectedApplication, setSelectedApplication] = useState(null);

    return <div className="public-site" id="public-top">
        <a href="#public-main" className="skip">Skip to main content</a>
        <header className="public-header">
            <a className="brand" href="#public-top"><BrandIdentity /></a>
            <div className="public-header-actions">
                <PublicSearch />
                <button className="public-primary" onClick={onSignIn}>
                    Sign In
                </button>
            </div>
        </header>
        <main id="public-main" tabIndex={-1} className="public-main">
            {message && <p className="notice" role="status">{message}</p>}
            <PublicHero onRegister={onRegister} />
            <div className="public-strip">
                <a href="#help">Help Centre</a><a href="#security-info">Customer protection</a><a href="#currencies">Supported currencies</a>
            </div>
            <section id="services" className="public-section public-applications">
                <h2>One platform. Endless possibilities.</h2>
                <p className="public-applications-intro">
                    Explore our eight integrated financial applications.
                </p>

                <ul className="public-products">
                    {applications.map(app => {
                        const productImage = productImages[app.id];

                        return (
                            <li key={app.id} id={'product-' + app.id}>
                                <button
                                    type="button"
                                    className="public-product-card public-product-trigger"
                                    aria-haspopup="dialog"
                                    onClick={() => setSelectedApplication(app)}
                                >
                                    <img
                                        className="public-product-image"
                                        src={productImage}
                                        alt=""
                                        loading="lazy"
                                    />
                                    <h3>{app.name}</h3>
                                    <ChevronRight size={18} aria-hidden="true" />
                                </button>
                            </li>
                        );
                    })}
                </ul>

                <PublicApplicationDialog
                    application={selectedApplication}
                    image={
                        selectedApplication
                            ? productImages[selectedApplication.id]
                            : undefined
                    }
                    availability={
                        selectedApplication
                            ? productAvailability[selectedApplication.id]
                            : ''
                    }
                    onClose={() => setSelectedApplication(null)}
                    onSignIn={onSignIn}
                    onRegister={onRegister}
                />

                <a href="#help" className="public-help-card">
                    <Headset size={28} aria-hidden="true" />
                    <span>
                        <strong>Help Centre</strong>
                        <small>We're here to help you.</small>
                    </span>
                    <ChevronRight size={20} aria-hidden="true" />
                </a>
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
            <section id="mobile-app" className="public-section public-feature public-mobile-download">
                <img
                    src={promoPhone}
                    alt="FinTrans Global mobile app preview"
                    loading="lazy"
                />

                <div className="public-download-content">
                    <h2>Take FinTrans With You</h2>

                    <p className="public-download-tagline">
                        Your money. Your world. Wherever you go.
                    </p>

                    <span className="public-launch-label">
                        Coming Soon
                    </span>

                    <p>
                        Experience FinTrans Global on your mobile device
                        when our dedicated applications launch.
                    </p>

                    <div className="public-store-badges">
                        <div className="public-store-badge">
                            <Apple size={32} aria-hidden="true" />
                            <span>
                                <small>Coming to the</small>
                                <strong>App Store</strong>
                            </span>
                        </div>

                        <div className="public-store-badge">
                            <Play size={32} aria-hidden="true" />
                            <span>
                                <small>Coming to</small>
                                <strong>Google Play</strong>
                            </span>
                        </div>
                    </div>

                    <div className="public-download-qr">
                        <div className="public-qr-placeholder">
                            <Smartphone size={36} aria-hidden="true" />
                            <small>Coming soon</small>
                        </div>

                        <div>
                            <strong>Scan to download at launch</strong>
                            <p>
                                The official download QR code will
                                be available when the mobile app launches.
                            </p>
                        </div>
                    </div>
                </div>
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
