import React, { useEffect, useState } from 'react';
import calendar from './celebrations.json';
import { resolveWelcome } from './welcome-service.mjs';

export function Welcome({ api, active, revision }) {
    const [profile, setProfile] = useState({});
    const [publishedCalendar, setPublishedCalendar] = useState(null);
    const [clock, setClock] = useState(() => new Date());
    useEffect(() => {
        if (!active) return;
        let controller;
        function refreshProfile() {
            if (document.visibilityState === 'hidden') {
                controller?.abort();
                setProfile({});
                return;
            }
            controller?.abort();
            controller = new AbortController();
            const signal = controller.signal;
            setProfile({});
            api.welcomeProfile(signal).then(result => {
                if (!signal.aborted) setProfile(result ?? {});
            }).catch(() => {});
            api.welcomeCalendar(signal).then(result => {
                if (!signal.aborted) setPublishedCalendar(result ?? null);
            }).catch(() => {
                if (!signal.aborted) setPublishedCalendar(null);
            });
        }
        refreshProfile();
        window.addEventListener('focus', refreshProfile);
        window.addEventListener('pageshow', refreshProfile);
        document.addEventListener('visibilitychange', refreshProfile);
        return () => {
            controller?.abort();
            window.removeEventListener('focus', refreshProfile);
            window.removeEventListener('pageshow', refreshProfile);
            document.removeEventListener('visibilitychange', refreshProfile);
        };
    }, [api, active, revision]);
    useEffect(() => {
        if (!active) return;
        let timer;
        function refresh() {
            clearTimeout(timer);
            setClock(new Date());
            timer = setTimeout(refresh, 60000 - Date.now() % 60000 + 30);
        }
        refresh();
        window.addEventListener('focus', refresh);
        window.addEventListener('pageshow', refresh);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            clearTimeout(timer);
            window.removeEventListener('focus', refresh);
            window.removeEventListener('pageshow', refresh);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [active]);
    if (!active) return null;
    const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const result = resolveWelcome(profile, { now: clock, deviceZone, calendar: publishedCalendar && clock.toISOString().slice(0, 10) < publishedCalendar.reviewBy ? publishedCalendar : calendar });
    return <p className="personal-welcome" lang={result.locale} aria-live="polite">
        {result.greeting}{result.name && <>, <bdi>{result.name}</bdi></>}
    </p>;
}

export function WelcomeSettings({ api, onSaved }) {
    const [open, setOpen] = useState(false);
    const [data, setData] = useState(null);
    const [status, setStatus] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        Promise.all([api.welcomeProfile(controller.signal), api.welcomeCountries(controller.signal)]).then(([profile, countries]) => {
            if (!controller.signal.aborted) {
                setData({ profile, countries: countries.countries });
                setStatus('');
            }
        }).catch(() => {
            if (!controller.signal.aborted) setStatus('Welcome preferences are temporarily unavailable.');
        });
        return () => controller.abort();
    }, [api, open]);
    async function save(event) {
        event.preventDefault();
        const input = new FormData(event.currentTarget);
        const birthday = input.has('birthday');
        setBusy(true);
        setStatus('');
        try {
            await api.saveWelcomePreferences({
                preferredName: input.get('preferredName').trim(), firstName: input.get('firstName').trim(),
                country: input.get('country') || null, region: input.get('region').trim().toUpperCase() || null,
                locale: input.get('locale'), zone: input.get('zone').trim() || null,
                publicHolidays: input.has('publicHolidays'), cultural: input.has('cultural'), religious: input.has('religious'), birthday,
                birthdayDate: birthday ? input.get('birthdayDate') : null, anniversary: input.has('anniversary')
            });
            setStatus('Welcome preferences saved.');
            onSaved();
        } catch { setStatus('Could not save preferences. Check the time zone, region and birthday format.'); }
        finally { setBusy(false); }
    }
    const profile = data?.profile;
    return <details className="panel" onToggle={event => {
        setOpen(event.currentTarget.open);
        if (!event.currentTarget.open) setData(null);
    }}>
        <summary className="text-action">Welcome preferences</summary>
        {open && profile && <form className="entry-form mt-3" onSubmit={save}>
            <label>Preferred name<input name="preferredName" defaultValue={profile.preferredName} maxLength={80} /></label>
            <label>Given name<input name="firstName" defaultValue={profile.firstName} maxLength={80} /></label>
            <label>Greeting language<select name="locale" defaultValue={profile.locale || 'en'}>
                <option value="en">English</option><option value="fr">Français</option><option value="es">Español</option>
            </select></label>
            <label>Current country or territory<select name="country" defaultValue={profile.country || ''}>
                <option value="">Do not use location-specific greetings</option>
                {data.countries.map(country => <option key={country.code} value={country.code}>{country.name}</option>)}
            </select></label>
            <label>Region code (optional)<input name="region" placeholder="GB-SCT" defaultValue={profile.region ?? ''} maxLength={9} /></label>
            <label>Time zone (optional)<input name="zone" placeholder="Use device time zone" defaultValue={profile.zone ?? ''} maxLength={100} /></label>
            <label className="welcome-check"><input type="checkbox" name="publicHolidays" defaultChecked={profile.publicHolidays !== false} /> Public and national celebrations</label>
            <label className="welcome-check"><input type="checkbox" name="cultural" defaultChecked={profile.cultural === true} /> Cultural celebrations</label>
            <label className="welcome-check"><input type="checkbox" name="religious" defaultChecked={profile.religious === true} /> Religious observances</label>
            <label className="welcome-check"><input type="checkbox" name="birthday" defaultChecked={profile.birthday === true} /> Birthday greeting</label>
            <label>Birthday month and day (MM-DD)<input name="birthdayDate" placeholder="12-31" defaultValue={profile.birthdayDate ?? ''} maxLength={5} /></label>
            <label className="welcome-check"><input type="checkbox" name="anniversary" defaultChecked={profile.anniversary === true} /> Membership anniversary greeting</label>
            <button className="primary-button" disabled={busy}>Save welcome preferences</button>
        </form>}
        {open && !data && !status && <p className="notice" role="status">Loading preferences…</p>}
        {status && <p className="notice" role="status">{status}</p>}
    </details>;
}
