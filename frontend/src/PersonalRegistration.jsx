import { isSixDigitCode, resendGuidance } from './registration-ui.mjs';
import { RegistrationPhone } from './RegistrationPhone.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { PasswordField, PasswordRequirements } from './PasswordFields.jsx';

const stages = ['Legal identity', 'Contact details', 'Residential address', 'Account use', 'Review', 'Verify contacts', 'Create password'];
const initial = { account_type:'personal' };
const resumeKey = 'fintrans-registration-draft-v1';
const snapshot = keys => Object.fromEntries(keys.map(key => [key,true]));
const reviewed = snapshot(['first','middle','last','birth_date','email','dial_code','phone_country','mobile','additional_type','additional_country','additional_phone','residence','nationality',
    'street','unit','city','region','postal','employment','source_of_funds','purpose','tax_country']);

const fieldMessages = {
    mobile: 'Enter a valid mobile number for the selected telephone country. Reserved drama numbers cannot be used.',
    additional_phone: 'Enter a different, valid telephone number for the selected country and contact type.',
    additional_country: 'Select a telephone country for the additional number.',
    additional_type: 'Select the type of additional number.',
    birth_date: 'Enter a real date of birth. You must be 18 or older.',
    email: 'Enter one valid email address.',
    postal: 'Enter a valid postcode or ZIP code for your country of residence.',
    code: 'Enter the six-digit code from the simulator inbox.'
};
const fieldMessage = field => fieldMessages[field] ?? 'Check this detail and try again.';

export function PersonalRegistration({ api, onReturn, brand }) {
    const [step,setStep] = useState(0);
    const [values,setValues] = useState(initial);
    const [record,setRecord] = useState({ id:null });
    const [countryList,setCountryList] = useState([]);
    const [busy,setBusy] = useState(false);
    const [verificationCode,setVerificationCode] = useState('');
    const [resendAvailableAt,setResendAvailableAt] = useState(0);
    const [resendTimingUnknown,setResendTimingUnknown] = useState(false);
    const [clock,setClock] = useState(() => Date.now());
    const [message,setMessage] = useState('');
    const [error,setError] = useState('');
    const [password,setPassword] = useState('');
    const [registrationComplete,setRegistrationComplete] = useState(false);
    const [fieldError,setFieldError] = useState('');
    const [additional,setAdditional] = useState(false);
    const [addresses,setAddresses] = useState([]);
    const [confirmLeave,setConfirmLeave] = useState(false);
    const [addressRevision,setAddressRevision] = useState(0);
    const heading = useRef(null);
    const form = useRef(null);
    const inFlight = useRef(false);

    function move(next) {
        setStep(next); setError(''); setMessage(''); setFieldError(''); setAddresses([]);
        setVerificationCode('');
    }
    useEffect(() => {
        heading.current?.focus();
    },[step, registrationComplete]);
    useEffect(() => {
        if (!busy && fieldError) form.current?.elements.namedItem(fieldError)?.focus();
    },[step, fieldError, busy]);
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

    function inlineError(name) {
        return fieldError===name ? <small id={'registration-field-'+name} className="registration-field-error">{fieldMessage(name)}</small> : null;
    }
    function input(name,label,props={}) {
        return <label>{label}<input name={name} aria-label={label} required defaultValue={values[name] ?? ''} {...props}
            aria-invalid={fieldError===name || undefined} aria-describedby={fieldError===name ? 'registration-field-'+name : undefined} />{inlineError(name)}</label>;
    }
    function select(name,label,options) {
        return <label>{label}<select name={name} aria-label={label} required defaultValue={values[name] ?? ''}
            aria-invalid={fieldError===name || undefined} aria-describedby={fieldError===name ? 'registration-field-'+name : undefined}>
            <option value="">Select</option>
            {options.map(([value,text]) => <option key={value} value={value}>{text}</option>)}
        </select>{inlineError(name)}</label>;
    }
    const country = (name,label) => select(name,label,countryList.map(row => [row.code,row.name]));
    const channel = record.email_verified ? 'mobile' : 'email';

    const resendSeconds = Math.max(
        0, Math.ceil((resendAvailableAt - clock) / 1000)
    );

    useEffect(() => {
        if (step !== 5 || resendSeconds === 0) return;

        const timer = setTimeout(() => setClock(Date.now()), 1000);

        return () => clearTimeout(timer);
    }, [step, resendSeconds, clock]);

    function pauseResend(retryAfter, rateLimited = false) {
        const now = Date.now();
        const { delay, timingUnknown } =
            resendGuidance(retryAfter, now, rateLimited);

        setResendTimingUnknown(timingUnknown);

        setClock(now);
        setResendAvailableAt(previous =>
            Math.max(previous, now + delay)
        );
    }

    async function perform(task) {
        if (inFlight.current) return;
        inFlight.current=true; setBusy(true); setError(''); setMessage('');
        try { await task(); }
        catch (failure) {
            if (step === 5 && failure.status === 429) {
                pauseResend(failure.retryAfter, true);
            }

            setError(failure.status===429 ? 'Verification requests are temporarily restricted. Your details are still here. The server may require a longer waiting period.' :
                failure.status===503 ? 'Verification delivery is temporarily unavailable.' :
                failure.field==='password' ? 'Choose a compliant password that excludes your name and email and is not commonly used.' :
                failure.field ? 'Review the highlighted detail before continuing.' :
                'The request could not be verified. Check the details or try again.');
            if (failure.field) setFieldError(failure.field);
            if (reviewed[failure.field]) {
                const maps=[['first','middle','last','birth_date'],['email','dial_code','phone_country','mobile','additional_type','additional_country','additional_phone','residence','nationality'],
                    ['street','unit','city','region','postal']];
                const index=maps.findIndex(group => group.includes(failure.field));
                const next = index<0 ? 3 : index;
                if (next!==step) setError('This detail needs correction before your registration can continue.');
                setStep(next);
            }
        } finally { inFlight.current=false; setBusy(false); }
    }

    async function submit(event) {
        event.preventDefault();
        const fields=Object.fromEntries(new FormData(event.currentTarget));
        if (step<4) {
            const next = {...values,...fields};
            setValues(next);
            await perform(async () => {
                await api.validateRegistrationStep({...next,step});
                move(step+1);
            });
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
                setVerificationCode('');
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
                setPassword('');
                setRegistrationComplete(true);
            });
        }
    }

    if (registrationComplete) {
        return <section className="panel auth-panel"
            aria-labelledby="registration-success-heading">

            {brand}

            <h2 id="registration-success-heading"
                ref={heading} tabIndex={-1}>
                Registration request completed
            </h2>

            <p role="status">
                Thank you for completing the registration process.
            </p>

            <div className="notice">
                <strong>Contact verification completed</strong>
                <p>Identity verification and financial eligibility
                    are assessed separately.</p>
            </div>

            <h3>What's next?</h3>

            <p>Sign in with your password to continue setting up
                your account security, including your authenticator
                and transaction PIN.</p>

            <button type="button" className="primary-button"
                onClick={() => onReturn('Registration request completed. Sign in with your password or use supervised recovery for an existing account.')}>
                Continue to sign in
            </button>

            <p>If you already have an account, use the supervised
                recovery process when necessary.</p>

        </section>;
    }

    function requestSignIn() {
        if (busy) return;

        const fields = form.current
            ? Array.from(new FormData(form.current))
            : [];

        const edited =
            Object.keys(values).length > Object.keys(initial).length ||
            fields.some(([key, value]) =>
                key !== 'account_type' && Boolean(value)
            );

        if (step < 5 && edited) {
            setConfirmLeave(true);
        } else {
            onReturn('');
        }
    }

    return <section className="panel auth-panel" aria-labelledby="registration-heading">
        <div className="panel-head"><h2 id="registration-heading" ref={heading} tabIndex={-1}>Create account</h2>
            <button type="button"
                className="text-action"
                disabled={busy}
                aria-expanded={confirmLeave}
                onClick={requestSignIn}>
                Return to sign in
            </button>
        </div>
        {confirmLeave && <div className="notice registration-leave-confirmation"
            role="group"
            aria-labelledby="leave-registration-heading">

            <h3 id="leave-registration-heading">Return to sign in?</h3>

            <p role="status">
                Leaving registration will clear the details entered
                before verification.
            </p>

            <div className="registration-leave-actions">
                <button type="button" className="primary-button"
                    disabled={busy}
                    onClick={() => onReturn('')}>
                    Leave registration and sign in
                </button>

                <button type="button" className="text-action"
                    onClick={() => setConfirmLeave(false)}>
                    Continue registration
                </button>
            </div>
        </div>}
        {brand}
        <p>Step {step+1} of {stages.length} · {stages[step]}</p>
        <progress className="registration-progress" max={stages.length} value={step+1} aria-label="Registration progress" />
        <form ref={form} key={step} className="entry-form" onSubmit={submit} aria-busy={busy}>
            <fieldset className="auth-fields" disabled={busy}><legend>{stages[step]}</legend>
            {step===0 && <>
                <p className="registration-signin-link">
                    Already registered?{' '}
                    <button type="button" className="text-action"
                        onClick={requestSignIn}>
                        Sign in
                    </button>
                </p>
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
                {input('email','Email address',{
                    type:'email',
                    autoComplete:'email'
                })}

                <RegistrationPhone
                    countries={countryList}
                    initialCountry={values.phone_country}
                    countryName="phone_country"
                    title="Primary mobile number"
                    number={input('mobile','Mobile number',{
                        type:'tel',
                        autoComplete:'tel-national'
                    })}
                />

                <p className="registration-contact-note">
                    Your primary mobile number requires verification.
                </p>

                <label className="welcome-check">
                    <input
                        type="checkbox"
                        checked={additional}
                        onChange={event => {
                            const enabled = event.target.checked;
                            setAdditional(enabled);

                            if (!enabled) {
                                setValues(previous => ({
                                    ...previous,
                                    additional_type:'',
                                    additional_country:'',
                                    additional_phone:''
                                }));
                            }
                        }}
                    />
                    Add another telephone number
                </label>

                {additional && <>
                    <RegistrationPhone
                        countries={countryList}
                        initialCountry={values.additional_country}
                        countryName="additional_country"
                        title="Additional telephone"
                        contactType={select(
                            'additional_type',
                            'Telephone type',
                            [
                                ['mobile','Mobile'],
                                ['home','Home'],
                                ['work','Work'],
                                ['other','Other']
                            ]
                        )}
                        number={input(
                            'additional_phone',
                            'Telephone number',
                            {type:'tel'}
                        )}
                    />

                    <p className="registration-contact-note">
                        This number cannot be used for authentication
                        or recovery.
                    </p>
                </>}

                {country('residence','Country of residence')}
                {country('nationality','Nationality')}
            </>}

            {step===2 && <div className="auth-fields" key={addressRevision}>
                <p>Country of residence: {countryList.find(row => row.code===values.residence)?.name ?? values.residence}</p>
                {input('postal',values.residence==='US' ? 'ZIP code' : 'Postal code',{autoComplete:'postal-code',required:['GB','US','CA'].includes(values.residence)})}
                {values.residence==='GB' && <>
                    <button type="button" className="text-action" onClick={() => perform(async () => {
                        const fields = Object.fromEntries(new FormData(form.current));
                        const postcode = fields.postal.trim();
                        if (!postcode) { setFieldError('postal'); return; }
                        let result;
                        try { result=await api.lookupRegistrationAddress(values.residence,postcode); }
                        catch (failure) {
                            setAddresses([]);
                            if (failure.status===400) setFieldError('postal');
                            setMessage('The simulated address lookup is unavailable. Enter your address manually.');
                            return;
                        }
                        setAddresses(result.addresses);
                        setMessage(result.addresses.length ? 'Fictional simulator results. Select one or enter the address manually.' :
                            'No simulated addresses found. Enter the address manually.');
                    })}>Find address</button>
                    {addresses.map(address => <button type="button" className="text-action" key={address.street} onClick={() => {
                        setValues(previous => ({...previous,...address}));
                        setAddresses([]);
                        setAddressRevision(value => value+1);
                        setMessage('Review or correct the populated address. This is not proof of address.');
                    }}>{address.street}, {address.city}, {address.postal}</button>)}
                </>}
                {input('street','Street address',{autoComplete:'address-line1'})}
                {input('unit','Address line 2 (optional)',{autoComplete:'address-line2',required:false})}
                {input('city','City or locality',{autoComplete:'address-level2'})}
                {input('region','State, province or region',{autoComplete:'address-level1',required:['US','CA'].includes(values.residence)})}
            </div>}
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
                <div className="registration-verification-status">
                    <p>Email address: <strong>{record.email_verified ? 'Verified' : 'Pending'}</strong></p>
                    <p>Mobile number: <strong>{record.mobile_verified ? 'Verified' : 'Pending'}</strong></p>
                </div>

                <div className="registration-contact-sections">

                    {record.email_verified && <div className="registration-contact-card">
                        <h3>Email address verification</h3>
                        <p className="contact-verified">Email verified successfully.</p>
                    </div>}

                    <div className="registration-contact-card">
                <h3>{channel==='email' ? 'Verify your email address' : 'Verify your mobile number'}</h3>

                <p>{channel==='email'
                    ? 'Request a six-digit code to verify your email address.'
                    : 'Request a simulated six-digit mobile code from the isolated simulator inbox.'}</p>
                <button type="button" className="primary-button"
                    disabled={busy || resendSeconds > 0}
                    onClick={() => perform(async () => {
                        await api.sendRegistrationCode(record.id,channel);
                        setVerificationCode('');
                        pauseResend();
                        setMessage('Verification requested. Enter the latest six-digit code from your verification inbox.');
                    })}>
                    {resendSeconds > 0
                        ? `Wait at least ${resendSeconds}s`
                        : `Send ${channel} code`}
                </button>

                {resendSeconds > 0 && <small>
                    Please wait before requesting another code.
                    The server may require a longer waiting period.
                </small>}
                {resendTimingUnknown && <p role="status" className="notice">
                    The server has temporarily restricted verification requests.
                    The exact waiting period is unavailable.
                    Completion of this countdown does not guarantee availability.
                    If the restriction persists, contact customer support.
                </p>}

                {input('code',`Six-digit ${channel} verification code`,{
                    inputMode:'numeric',
                    autoComplete:'one-time-code',
                    pattern:'[0-9]{6}',
                    maxLength:6,
                    defaultValue:undefined,
                    value:verificationCode,
                    onChange:event => setVerificationCode(event.target.value)
                })}

                <small>Enter exactly six digits from the verification message.</small>

                        <button type="submit" className="primary-button"
                            disabled={busy || !isSixDigitCode(verificationCode)}>
                            {busy ? 'Verifying…' : channel==='email'
                                ? 'Verify email address' : 'Verify mobile number'}
                        </button>
                    </div>

                    {!record.email_verified && <div className="registration-contact-card">
                        <h3>Mobile number verification</h3>
                        <p>Complete email verification first.</p>

                        <button type="button" className="primary-button" disabled>
                            Send mobile code
                        </button>

                        <label>Six-digit mobile verification code
                            <input type="text" placeholder="Enter six digits" disabled />
                        </label>

                        <button type="button" className="primary-button" disabled>
                            Verify mobile number
                        </button>
                    </div>}

                </div>
            </>}
            {step===6 && <>
                <PasswordField fresh onChange={event => setPassword(event.target.value)} />
                <PasswordRequirements value={password} />
                <p>Use a password that excludes your name and email and is not commonly used.</p>
                <PasswordField fresh name="confirm_password" label="Confirm password" />
            </>}
            {step!==5 && <button type="submit" className="primary-button"
                disabled={busy}>
                {busy ? 'Please wait…' : step===4 ? 'Confirm details' :
                step===6 ? 'Complete registration' : 'Continue'}</button>}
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
