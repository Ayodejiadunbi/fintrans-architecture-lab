import React, { useEffect, useRef, useState } from 'react';
import { PasswordField } from './PasswordFields.jsx';

export function CustomerOnboarding({ api, identity, onComplete, onClose, brand }) {
    const [profile, setProfile] = useState(null);
    const [countries, setCountries] = useState([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const inFlight = useRef(false);

    useEffect(() => {
        const controller = new AbortController();
        Promise.all([api.onboarding(controller.signal), api.welcomeCountries(controller.signal)])
            .then(([record, list]) => {
                if (controller.signal.aborted) return;
                setProfile(record);
                setCountries(list.countries);
                if (record.pin_configured && record.residence_country && record.nationality_country) onComplete();
            })
            .catch(() => {
                if (!controller.signal.aborted) setError('Onboarding is unavailable. Retry or return to sign in.');
            });
        return () => controller.abort();
    // This read is scoped to the authenticated identity for the life of the panel.
    }, [api, identity.id, attempt]);

    async function submit(event, update) {
        event.preventDefault();
        if (inFlight.current) return;
        inFlight.current = true;
        setBusy(true);
        setError('');
        try {
            await update(Object.fromEntries(new FormData(event.currentTarget)));
            setAttempt(value => value + 1);
        } catch (failure) {
            setError(failure.status === 429 ? 'Too many attempts. Wait and try again.' :
                failure.status === 409 ? 'The profile or PIN is already on file. Refresh onboarding to continue.' :
                'The details could not be verified. Check the fields or try a fresh authenticator code.');
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }

    const needsProfile = profile && (!profile.residence_country || !profile.nationality_country);
    return <section className="panel auth-panel" aria-labelledby="onboarding-heading">
        <div className="panel-head"><h2 id="onboarding-heading">Set up your account</h2>
            <button type="button" className="text-action" disabled={busy} onClick={onClose}>Back to sign in</button></div>
        {brand}
        <p>{identity.full_name}</p>
        <p>Authenticator verified. Complete your customer profile and transaction PIN.</p>
        {!profile && !error && <p role="status">Loading your onboarding status…</p>}
        {profile && <p>Identity verification: {profile.kyc_status}. Screening: {profile.aml_status}. Financial eligibility is decided separately.</p>}
        {needsProfile && <form className="entry-form" onSubmit={event => submit(event, values =>
            api.submitOnboarding({ ...values, simulated_acknowledged: true }))} aria-busy={busy}>
            <fieldset disabled={busy} className="auth-fields">
                <legend>Customer profile</legend>
                <label>Preferred name (optional)<input name="preferred_name" autoComplete="nickname" maxLength={80} /></label>
                {[['residence', 'Country of residence'], ['nationality', 'Nationality']].map(([name, label]) =>
                    <label key={name}>{label}<select name={name} required defaultValue="">
                        <option value="">Select a country or territory</option>
                        {countries.map(country => <option key={country.code} value={country.code}>{country.name}</option>)}
                    </select></label>)}
                <p>Submit synthetic profile details for review. Keep real identity documents out of this environment.</p>
                <label className="welcome-check"><input type="checkbox" required />
                    I understand that identity and eligibility decisions are reviewed separately and commercial privacy notices and terms are pending approval.
                </label>
                <button className="primary-button">{busy ? 'Submitting…' : 'Submit profile'}</button>
            </fieldset>
        </form>}
        {profile && !needsProfile && !profile.pin_configured &&
            <form className="entry-form" onSubmit={event => submit(event, api.configurePin)} aria-busy={busy}>
                <fieldset disabled={busy} className="auth-fields">
                    <legend>Set a transaction PIN</legend>
                    <PasswordField />
                    <label>New transaction PIN<input name="pin" type="password" autoComplete="new-password"
                        inputMode="numeric" pattern="[0-9]{6}" required /></label>
                    <label>Fresh authenticator code<input name="otp" autoComplete="one-time-code"
                        inputMode="numeric" pattern="[0-9]{6}" required /></label>
                    <button className="primary-button">{busy ? 'Saving…' : 'Complete setup'}</button>
                </fieldset>
            </form>}
        {error && <><p role="alert" className="notice">{error}</p><button type="button" className="text-action"
            onClick={() => { setError(''); setAttempt(value => value + 1); }}>Refresh onboarding</button></>}
    </section>;
}
