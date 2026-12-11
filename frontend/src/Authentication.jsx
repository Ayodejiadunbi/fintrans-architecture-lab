import React, { useRef, useState } from 'react';

const titles = {
    login: 'Sign in', register: 'Create account', password: 'Forgot password',
    authenticator: 'Recover authenticator', reset: 'Enter an approved password reset code',
    recover: 'Enter an approved authenticator recovery token',
    enrol: 'Set up multi-factor authentication', confirm: 'Set up multi-factor authentication'
};
const approvedCode = mode => ['reset', 'recover'].includes(mode);
const passwordPolicy = value => value.length >= 12 && new TextEncoder().encode(value).length <= 72;

export function PasswordField({ name = 'password', label = 'Password', fresh = false }) {
    const [visible, setVisible] = useState(false);
    return <div className="auth-password">
        <label>{label}<input name={name} type={visible ? 'text' : 'password'}
            autoComplete={fresh ? 'new-password' : 'current-password'} required /></label>
        <button type="button" className="text-action" onClick={() => setVisible(value => !value)}
            aria-pressed={visible}>{visible ? 'Hide' : 'Show'} {label.toLowerCase()}</button>
    </div>;
}

export function Authentication({ api, onSignIn, onClose, onboarding: Onboarding, brand }) {
    const [mode, setMode] = useState('login');
    const [secret, setSecret] = useState('');
    const [formStatus, setFormStatus] = useState({});
    const [pending, setPending] = useState(false);
    const [identity, setIdentity] = useState(null);
    const initialCustomer = useRef(false);
    const inFlight = useRef(false);
    const heading = useRef(null);

    function navigate(next, message = '') {
        setMode(next);
        setFormStatus({ message });
        if (next !== 'confirm') setSecret('');
        heading.current?.focus();
    }

    async function submit(event) {
        event.preventDefault();
        if (inFlight.current) return;
        const fields = Object.fromEntries(new FormData(event.currentTarget));
        if (['register', 'reset'].includes(mode) &&
            (!passwordPolicy(fields.password) || fields.password !== fields.confirm_password)) {
            setFormStatus({ error: 'Use a matching password and confirmation. The password must have at least 12 characters and use at most 72 UTF-8 bytes.' });
            return;
        }
        inFlight.current = true;
        setPending(true);
        setFormStatus({});
        try {
            if (mode === 'register') {
                try {
                    await api.register({ full_name: fields.full_name, email: fields.email, password: fields.password });
                } catch (error) {
                    if (error.status !== 409) throw error;
                }
                initialCustomer.current = true;
                navigate('login', 'You can now try signing in. If you already have an account, use your existing password or request supervised recovery.');
            } else if (mode === 'login') {
                const result = await api.login({ email: fields.email, password: fields.password, ...(fields.otp && { otp: fields.otp }) });
                if (result.mfaEnrollmentRequired) navigate('enrol');
                else if (Onboarding && result.user.role === 'customer') setIdentity(result.user);
                else onSignIn(result.user);
            } else if (mode === 'password' || mode === 'authenticator') {
                await api.requestRecovery(fields.email, mode);
                setFormStatus({ message: 'If the account is eligible, authorised staff will review your request. Access changes require an approved recovery code.' });
            } else if (mode === 'reset') {
                await api.resetPassword(fields.email, fields.code, fields.password);
                navigate('login', 'Password updated. Sign in with your new password.');
            } else if (mode === 'recover') {
                await api.recoverAuthenticator(fields.email, fields.password, fields.code);
                navigate('enrol');
            } else if (mode === 'enrol') {
                const result = await api.beginMfaEnrollment(fields.password);
                setSecret(result.secret);
                navigate('confirm');
            } else {
                await api.confirmMfaEnrollment(fields.otp);
                navigate('login', 'Authenticator enrolled. Sign in with a fresh code.');
            }
        } catch (error) {
            setFormStatus({ error: error.status === 429 ? 'Too many attempts. Wait and try again.' :
                mode === 'login' ? 'Sign-in failed. Check your email, password and authenticator code.' :
                approvedCode(mode) ? 'Recovery could not be verified. Check your details or contact support.' :
                mode === 'confirm' ? 'The authenticator code could not be verified. Try a fresh code.' :
                'The request could not be completed. Check your details and try again.' });
        } finally {
            inFlight.current = false;
            setPending(false);
        }
    }

    if (identity) return <Onboarding api={api} identity={identity} initialCustomer={initialCustomer.current}
        onComplete={() => onSignIn(identity)} onClose={onClose} brand={brand} />;

    const newPassword = mode === 'register' || mode === 'reset';
    const emailRequired = !['enrol', 'confirm'].includes(mode);
    return <section className="panel auth-panel" aria-labelledby="auth-heading">
        <div className="panel-head"><h2 id="auth-heading" ref={heading} tabIndex={-1}>{titles[mode]}</h2>
            <button type="button" className="text-action" onClick={onClose} disabled={pending}>Back</button>
        </div>
        {brand}
        <form key={mode} className="entry-form" onSubmit={submit} aria-busy={pending}>
            <fieldset disabled={pending} className="auth-fields">
                {mode === 'register' && <label>Full name<input name="full_name" autoComplete="name" required maxLength={150} /></label>}
                {emailRequired && <label>Email address<input name="email" type="email" autoComplete="username" required maxLength={255} /></label>}
                {!['password', 'authenticator', 'confirm'].includes(mode) && <PasswordField fresh={newPassword} />}
                {newPassword && <><p>Use at least 12 characters. Passwords can use up to 72 UTF-8 bytes.</p>
                    <PasswordField name="confirm_password" label="Confirm password" fresh /></>}
                {approvedCode(mode) && <label>Approved recovery code<input name="code" type="password" autoComplete="off"
                    pattern="[0-9a-f]{64}" maxLength={64} required /></label>}
                {mode === 'confirm' && <p>Enter this key in your authenticator app: <code className="auth-secret">{secret}</code></p>}
                {(mode === 'login' || mode === 'confirm') && <label>Authenticator code{mode === 'login' && ' (if enrolled)'}
                    <input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required={mode === 'confirm'} />
                </label>}
                {mode === 'register' && <label className="welcome-check"><input type="checkbox" required />
                    I understand this is a simulated service and will use synthetic information. This notice does not represent approved commercial terms.
                </label>}
                <button className="primary-button">{pending ? 'Please wait…' : mode === 'register' ? 'Create account' :
                    ['password', 'authenticator'].includes(mode) ? 'Request supervised recovery' : 'Continue'}</button>
            </fieldset>
            {formStatus.error && <p className="notice" role="alert">{formStatus.error}</p>}
            {formStatus.message && <p className="notice" role="status">{formStatus.message}</p>}
        </form>
        <nav className="auth-links" aria-label="Authentication workflows">
            {mode === 'login' ? ['register', 'password', 'authenticator'].map(next =>
                <button key={next} type="button" className="text-action" disabled={pending} onClick={() => navigate(next)}>{titles[next]}</button>)
                : <button type="button" className="text-action" disabled={pending} onClick={() => {
                    if (['enrol', 'confirm'].includes(mode)) void api.logout().catch(() => {});
                    navigate('login');
                }}>Return to sign in</button>}
            {['password', 'authenticator'].includes(mode) &&
                <button type="button" className="text-action" disabled={pending}
                    onClick={() => navigate(mode === 'password' ? 'reset' : 'recover')}>I have an approved recovery code</button>}
        </nav>
    </section>;
}
