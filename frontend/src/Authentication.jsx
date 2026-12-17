import { PasswordField, PasswordRequirements } from './PasswordFields.jsx';
import { PersonalRegistration } from './PersonalRegistration.jsx';
import React, { useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';

const titles = {
    login: 'Sign in', register: 'Create account', password: 'Forgot password',
    authenticator: 'Recover authenticator', reset: 'Enter an approved password reset code',
    recover: 'Enter an approved authenticator recovery token',
    enrol: 'Set up multi-factor authentication', confirm: 'Set up multi-factor authentication'
};
const approvedCode = mode => ['reset', 'recover'].includes(mode);
const passwordPolicy = value => value.length >= 12 && new TextEncoder().encode(value).length <= 72;

export function Authentication({ api, onSignIn, onClose, onboarding: Onboarding, brand, initialMode = 'login' }) {
    const [mode, setMode] = useState(initialMode);
    const [enrollment, setEnrollment] = useState(null);
    const [enrollmentAccount, setEnrollmentAccount] = useState('');
    const secret = enrollment?.secret ?? '';
    const [replacement,setReplacement] = useState('');
    const [formStatus, setFormStatus] = useState({});
    const [pending, setPending] = useState(false);
    const [identity, setIdentity] = useState(null);
    const inFlight = useRef(false);
    const heading = useRef(null);

    function navigate(next, message = '') {
        setMode(next);
        setReplacement('');
        setFormStatus({ message });
        if (next !== 'confirm') setEnrollment(null);
        if (!['enrol', 'confirm'].includes(next)) {
            setEnrollmentAccount('');
        }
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
            if (mode === 'login') {
                const result = await api.login({ email: fields.email, password: fields.password, ...(fields.otp && { otp: fields.otp }) });
                if (result.mfaEnrollmentRequired) {
                    setEnrollmentAccount(String(fields.email ?? '').trim());
                    navigate('enrol');
                }
                else if (Onboarding && result.user.role === 'customer') setIdentity(result.user);
                else onSignIn(result.user);
            } else if (mode === 'password' || mode === 'authenticator') {
                await api.requestRecovery(fields.email, mode);
                setFormStatus({ message: 'If the account is eligible, authorised staff will review your request. Access changes require an approved recovery code.' });
            } else if (mode === 'reset') {
                await api.resetPassword(fields.email, fields.code, fields.password, fields.confirm_password);
                navigate('login', 'Password updated. Sign in with your new password.');
            } else if (mode === 'recover') {
                await api.recoverAuthenticator(fields.email, fields.password, fields.code);
                setEnrollmentAccount(String(fields.email ?? '').trim());
                navigate('enrol');
            } else if (mode === 'enrol') {
                const result = await api.beginMfaEnrollment(fields.password);
                setEnrollment({
                    secret: result.secret,
                    algorithm: result.algorithm,
                    digits: result.digits,
                    period: result.period
                });
                navigate('confirm');
            } else {
                await api.confirmMfaEnrollment(fields.otp);
                navigate('enrolled');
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

    if (identity) return <Onboarding api={api} identity={identity}
        onComplete={() => onSignIn(identity)} onClose={onClose} brand={brand} />;

    if (mode==='register') return <PersonalRegistration api={api} brand={brand} onReturn={message => navigate('login',message)} />;
    if (mode === 'enrolled') {
        return <section className="panel auth-panel"
            aria-labelledby="mfa-complete-heading">

            {brand}

            <h2 id="mfa-complete-heading">
                Authenticator setup completed
            </h2>

            <div className="notice" role="status">
                Your authenticator has been successfully enrolled.
            </div>

            <p>Your previous session has ended for your protection.</p>

            <p>Sign in using your email, password and a fresh
                six-digit authenticator code.</p>

            <button type="button" className="primary-button"
                onClick={() => navigate('login')}>
                Continue to sign in
            </button>

        </section>;
    }

    const qrValue = mode === 'confirm'
        && typeof secret === 'string'
        && /^[A-Z2-7]+$/.test(secret)
        && enrollment?.algorithm === 'SHA1'
        && enrollment?.digits === 6
        && enrollment?.period === 30
        ? `otpauth://totp/FinTrans%20Global:${encodeURIComponent(enrollmentAccount ? 'Customer (' + enrollmentAccount + ')' : 'Customer')}?secret=${encodeURIComponent(secret)}&issuer=FinTrans%20Global&algorithm=SHA1&digits=6&period=30`
        : '';

    const newPassword = mode === 'reset';
    const emailRequired = !['enrol', 'confirm'].includes(mode);
    return <section className="panel auth-panel" aria-labelledby="auth-heading">
        <div className="panel-head"><h2 id="auth-heading" ref={heading} tabIndex={-1}>{titles[mode]}</h2>
            <button type="button" className="text-action" onClick={onClose} disabled={pending}>Back</button>
        </div>
        {brand}
        <form key={mode} className="entry-form" onSubmit={submit} aria-busy={pending}>
            <fieldset disabled={pending} className="auth-fields">
                {emailRequired && <label>Email address<input name="email" type="email" autoComplete="username" required maxLength={255} /></label>}
                {!['password', 'authenticator', 'confirm'].includes(mode) && <PasswordField fresh={newPassword} onChange={newPassword ? event => setReplacement(event.target.value) : undefined} />}
                {newPassword && <><PasswordRequirements value={replacement} />
                    <PasswordField name="confirm_password" label="Confirm password" fresh /></>}
                {approvedCode(mode) && <label>Approved recovery code<input name="code" type="password" autoComplete="off"
                    pattern="[0-9a-f]{64}" maxLength={64} required /></label>}
                {mode === 'enrol' && <p>
                    Confirm your password to authorise this
                    security change.
                </p>}

                {mode === 'confirm' && <div className="mfa-setup-guide">
                    <h3>Connect your authenticator</h3>

                    <p>Open Google Authenticator or another compatible
                        authenticator app on your phone.</p>

                    <small>Keep this QR code private. Do not share it
                        or include it in screenshots.</small>

                    {qrValue && <div className="mfa-qr-container">
                        <QRCodeCanvas
                            value={qrValue}
                            size={216}
                            marginSize={4}
                            level="M"
                            bgColor="#ffffff"
                            fgColor="#171717"
                            aria-label="FinTrans customer authenticator setup QR code"
                            style={{
                                display: 'block',
                                maxWidth: '100%',
                                height: 'auto',
                                margin: '12px auto'
                            }}
                        />
                        <p>Select Add account, then Scan a QR code.</p>
                    </div>}

                    {!qrValue && <p>
                        QR-code setup is unavailable.
                        Use the manual setup option below.
                    </p>}

                    <p>For manual enrolment, select Enter a setup key
                        and choose Time based. Keep customer and
                        administrator entries separate.</p>

                    <p>Enter the current six-digit code generated
                        by your customer authenticator.</p>

                    <details>
                        <summary>Show manual setup key</summary>
                        <code className="auth-secret">{secret}</code>
                    </details>

                    <small>
                        Keep your setup key private. Do not share it
                        or include it in screenshots.
                    </small>
                </div>}
                {(mode === 'login' || mode === 'confirm') && <label>Authenticator code{mode === 'login' && ' (if enrolled)'}
                    <input name="otp" inputMode="numeric" autoComplete="one-time-code"
                        pattern="[0-9]{6}" maxLength={6}
                        required={mode === 'confirm'} />
                </label>}
                <button className="primary-button">{pending ? 'Please wait…' :
                    ['password', 'authenticator'].includes(mode) ? 'Request supervised recovery' :
                    mode === 'enrol' ? 'Set up authenticator' :
                    mode === 'confirm' ? 'Verify and secure account' : 'Continue'}</button>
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
