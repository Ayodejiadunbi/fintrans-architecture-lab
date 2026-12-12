import React, { useEffect, useRef, useState } from 'react';
import { PasswordField, PasswordRequirements } from './PasswordFields.jsx';

const stages = ['Legal identity', 'Contact details', 'Residential address', 'Account use', 'Review', 'Verify contacts', 'Create password'];
const initial = { account_type:'personal' };
const resumeKey = 'fintrans-registration-draft-v1';
const snapshot = keys => Object.fromEntries(keys.map(key => [key,true]));
const reviewed = snapshot(['first','middle','last','birth_date','email','dial_code','mobile','residence','nationality',
    'street','unit','city','region','postal','employment','source_of_funds','purpose','tax_country']);

export function PersonalRegistration({ api, onReturn, brand }) {
    const [step,setStep] = useState(0);
    const [values,setValues] = useState(initial);
    const [record,setRecord] = useState({ id:null });
    const [countryList,setCountryList] = useState([]);
    const [busy,setBusy] = useState(false);
    const [message,setMessage] = useState('');
    const [error,setError] = useState('');
    const [password,setPassword] = useState('');
    const [fieldError,setFieldError] = useState('');
    const heading = useRef(null);
    const form = useRef(null);
    const inFlight = useRef(false);

    function move(next) {
        setStep(next); setError(''); setMessage(''); setFieldError('');
    }
    useEffect(() => { heading.current?.focus(); },[step]);
    useEffect(() => {
        const controller = new AbortController();
        api.registrationCountries(controller.signal).then(({countries}) => {
            if (!controller.signal.aborted) setCountryList(countries);
        }).catch(() => { if (!controller.signal.aborted) setError('Country reference unavailable. Try again later.'); });
        const id = sessionStorage.getItem(resumeKey);
        if (id) api.registrationStatus(id,controller.signal).then(status => {
            if (controller.signal.aborted) return;
            setRecord({id,...status});
            setStep(status.mobile_verified ? 6 : 5);
        }).catch(error => {
            if (!controller.signal.aborted) {
                if (error.status===404) sessionStorage.removeItem(resumeKey);
                else setError('An earlier draft could not be resumed. Retry from sign in.');
            }
        });
        return () => controller.abort();
    },[api]);

    function input(name,label,props={}) {
        return <label>{label}<input name={name} required defaultValue={values[name] ?? ''} {...props}
            aria-invalid={fieldError===name || undefined} aria-describedby={fieldError===name ? 'registration-error' : undefined} /></label>;
    }
    function select(name,label,options) {
        return <label>{label}<select name={name} aria-label={label} required defaultValue={values[name] ?? ''}
            aria-invalid={fieldError===name || undefined}>
            <option value="">Select</option>
            {options.map(([value,text]) => <option key={value} value={value}>{text}</option>)}
        </select></label>;
    }
    const country = (name,label) => select(name,label,countryList.map(row => [row.code,row.name]));
    const channel = record.email_verified ? 'mobile' : 'email';

    async function perform(task) {
        if (inFlight.current) return;
        inFlight.current=true; setBusy(true); setError(''); setMessage('');
        try { await task(); }
        catch (failure) {
            setError(failure.status===429 ? 'Verification is temporarily limited. Wait before trying again.' :
                failure.status===503 ? 'Verification delivery is temporarily unavailable.' :
                failure.field==='password' ? 'Choose a compliant password that excludes your name and email and is not commonly used.' :
                failure.field ? 'Review the highlighted detail and try again.' :
                'The request could not be verified. Check the details or try again.');
            if (failure.field) setFieldError(failure.field);
            if (reviewed[failure.field]) {
                const maps=[['first','middle','last','birth_date'],['email','dial_code','mobile','residence','nationality'],
                    ['street','unit','city','region','postal']];
                const index=maps.findIndex(group => group.includes(failure.field));
                setStep(index<0 ? 3 : index);
            }
        } finally { inFlight.current=false; setBusy(false); }
    }

    async function submit(event) {
        event.preventDefault();
        const fields=Object.fromEntries(new FormData(event.currentTarget));
        if (step<4) {
            setValues(previous => ({...previous,...fields}));
            move(step+1);
        } else if (step===4) {
            await perform(async () => {
                const {id}=await api.createRegistrationDraft({...values,simulator_acknowledged:true});
                sessionStorage.setItem(resumeKey,id);
                setRecord({id});
                setValues(initial);
                move(5);
            });
        } else if (step===5) {
            await perform(async () => {
                await api.verifyRegistrationCode(record.id,channel,fields.code);
                form.current?.reset();
                setRecord(previous => ({...previous,[channel+'_verified']:true}));
                if (channel==='mobile') move(6);
                else setMessage('Email verified. Request the simulated mobile code to continue.');
            });
        } else {
            if (fields.password!==fields.confirm_password) {
                setError('Password confirmation must match.');
                return;
            }
            await perform(async () => {
                await api.register({challenge:record.id,...fields});
                sessionStorage.removeItem(resumeKey);
                onReturn('Registration request completed. Sign in with your password or use supervised recovery for an existing account.');
            });
        }
    }

    return <section className="panel auth-panel" aria-labelledby="registration-heading">
        <div className="panel-head"><h2 id="registration-heading" ref={heading} tabIndex={-1}>Create account</h2>
            <button className="text-action" disabled={busy} onClick={() => onReturn('')}>Return to sign in</button></div>
        {brand}
        <p>Step {step+1} of {stages.length} · {stages[step]}</p>
        <progress className="registration-progress" max={stages.length} value={step+1} aria-label="Registration progress" />
        <form ref={form} key={step} className="entry-form" onSubmit={submit} aria-busy={busy}>
            <fieldset className="auth-fields" disabled={busy}><legend>{stages[step]}</legend>
            {step===0 && <>
                <p>Already registered? Sign in to use your existing account.</p>
                <label>Account type<select name="account_type" defaultValue={values.account_type}>
                    <option value="personal">Personal</option><option value="business" disabled>Business · onboarding pending</option>
                </select></label>
                {input('first','Legal first name',{autoComplete:'given-name',maxLength:60})}
                {input('middle','Middle name (optional)',{autoComplete:'additional-name',required:false,maxLength:60})}
                {input('last','Legal last name',{autoComplete:'family-name',maxLength:60})}
                {input('birth_date','Date of birth',{type:'date',autoComplete:'bday'})}
                <p>Personal registration in this simulator is for adults aged 18 or over.</p>
            </>}
            {step===1 && <>
                {input('email','Email address',{type:'email',autoComplete:'email'})}
                {input('dial_code','International dialling code',{type:'tel',autoComplete:'tel-country-code',pattern:'[+][0-9]{1,3}',placeholder:'+44'})}
                {input('mobile','Mobile number',{type:'tel',autoComplete:'tel-national'})}
                {country('residence','Country of residence')}
                {country('nationality','Nationality')}
            </>}
            {step===2 && <>
                {input('street','Street address',{autoComplete:'address-line1'})}
                {input('unit','Address line 2 (optional)',{autoComplete:'address-line2',required:false})}
                {input('city','City or locality',{autoComplete:'address-level2'})}
                {input('region','State, province or region',{autoComplete:'address-level1',required:['US','CA'].includes(values.residence)})}
                {input('postal',values.residence==='US' ? 'ZIP code' : 'Postal code',{autoComplete:'postal-code',required:['GB','US','CA'].includes(values.residence)})}
            </>}
            {step===3 && <>
                {select('employment','Employment status',[['employed','Employed'],['self-employed','Self-employed'],['student','Student'],['retired','Retired'],['other','Other']])}
                {select('source_of_funds','Source of funds',[['income','Employment or business income'],['savings','Savings'],['pension','Pension'],['other','Other']])}
                {select('purpose','Account purpose',[['everyday','Everyday banking'],['savings','Savings'],['remittance','Transfers'],['other','Other']])}
                {country('tax_country','Primary tax residence')}
                <p>Identity and address are reviewed separately. Submit synthetic details only.</p>
            </>}
            {step===4 && <>
                <dl className="registration-summary">
                    {Object.entries(values).filter(([key,value]) => reviewed[key] && value).map(([key,value]) =>
                        <div key={key}><dt>{key.replaceAll('_',' ')}</dt><dd>{value}</dd></div>)}
                </dl>
                <label className="welcome-check"><input type="checkbox" required />
                    I am using synthetic details for this registration. Commercial privacy notices and terms await approval.
                </label>
            </>}
            {step===5 && <>
                <p>{channel==='email' ? 'Request the email verification code.' :
                    'Request the simulated mobile verification code. Use the isolated simulator inbox for testing.'}</p>
                <button type="button" className="text-action" onClick={() => perform(async () => {
                    await api.sendRegistrationCode(record.id,channel);
                    setMessage('Verification requested. Allow at least 60 seconds before resending.');
                })}>Send {channel} code</button>
                {input('code','Six-digit verification code',{inputMode:'numeric',autoComplete:'one-time-code',pattern:'[0-9]{6}',maxLength:6})}
            </>}
            {step===6 && <>
                <PasswordField fresh onChange={event => setPassword(event.target.value)} />
                <PasswordRequirements value={password} />
                <p>Use a password that excludes your name and email and is not commonly used.</p>
                <PasswordField fresh name="confirm_password" label="Confirm password" />
            </>}
            <button className="primary-button">{busy ? 'Please wait…' : step===4 ? 'Confirm details' : step===5 ? 'Verify code' :
                step===6 ? 'Complete registration' : 'Continue'}</button>
            {step>0 && step<5 && <button type="button" className="text-action" onClick={() => {
                setValues(previous => ({...previous,...Object.fromEntries(new FormData(form.current))})); move(step-1);
            }}>Back</button>}
            </fieldset>
            {error && <p id="registration-error" className="notice" role="alert">{error}</p>}
            {message && <p role="status" className="notice">{message}</p>}
        </form>
        {step>=5 && <button className="text-action" disabled={busy} onClick={() => {
            sessionStorage.removeItem(resumeKey); setPassword(''); setRecord({id:null}); move(0);
        }}>Start a new registration</button>}
    </section>;
}
