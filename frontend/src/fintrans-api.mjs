export class FinTransApiError extends Error {
    constructor(status, retryAfter, field) {
        super('FinTrans request failed');
        this.name = 'FinTransApiError';
        this.status = status;
        this.retryAfter = retryAfter;
        this.field = field;
    }
}

export function createFinTransApi(fetchRequest = globalThis.fetch) {
    let token;
    let sessionRevision = 0;

    async function request(path, { method = 'GET', body, signal, idempotencyKey, pin, format, accessToken = token } = {}) {
        const revision = sessionRevision;
        const headers = { Accept: format === 'pdf' ? 'application/pdf' : 'application/json' };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
        if (pin) headers['X-Transaction-Pin'] = pin;
        if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
        const response = await fetchRequest(`/api${path}`, {
            method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal,
            cache: 'no-store', redirect: 'error', credentials: 'same-origin'
        });
        if (!response.ok) {
            if (response.status === 401 && accessToken && token === accessToken) {
                token = undefined;
                sessionRevision++;
            }
            const field = response.status===400 ? (await response.json().catch(() => null))?.field : undefined;
            throw new FinTransApiError(response.status, response.headers.get('Retry-After'),field);
        }
        const payload = response.status === 204 ? undefined : format === 'pdf' ? await response.blob() : await response.json();
        if (accessToken && path !== '/auth/logout' && revision !== sessionRevision) {
            throw new DOMException('Session changed', 'AbortError');
        }
        return payload;
    }

    async function login(credentials, signal) {
        token = undefined;
        const revision = ++sessionRevision;
        const session = await request('/auth/login', { method: 'POST', body: credentials, signal });
        if (revision !== sessionRevision) throw new DOMException('Sign-in superseded', 'AbortError');
        if (typeof session.token !== 'string' || !session.token) throw new Error('Invalid sign-in response');
        token = session.token;
        return { user: session.user, mfaEnrollmentRequired: session.mfa_enrollment_required };
    }

    async function logout() {
        const accessToken = token;
        token = undefined;
        sessionRevision++;
        if (accessToken) await request('/auth/logout', { method: 'POST', accessToken });
    }

    return {
        login,
        publicCurrencies: signal => request('/public/currencies', { signal, accessToken: null }),
        validateRegistrationStep: body => request('/auth/registration/validate-step',{method:'POST',body,accessToken:null}),
        lookupRegistrationAddress: (country,postcode) => request('/auth/registration/address-lookup',
            {method:'POST',body:{country,postcode},accessToken:null}),
        registrationCountries: signal => request('/auth/registration/countries',{signal,accessToken:null}),
        createRegistrationDraft: body => request('/auth/registration/drafts',{method:'POST',body,accessToken:null}),
        registrationStatus: (id,signal) => request(`/auth/registration/drafts/${encodeURIComponent(id)}`,{signal,accessToken:null}),
        sendRegistrationCode: (id,channel) => request(`/auth/registration/drafts/${encodeURIComponent(id)}/${channel}/send`,
            {method:'POST',accessToken:null}),
        verifyRegistrationCode: (id,channel,code) => request(`/auth/registration/drafts/${encodeURIComponent(id)}/${channel}/verify`,
            {method:'POST',body:{code},accessToken:null}),
        changePassword: body => request('/auth/password/change',{method:'POST',body}),
        register: body => request('/auth/register', { method: 'POST', body, accessToken: null }),
        requestRecovery: (email, kind) => request('/auth/recovery/requests', { method: 'POST', body: { email, kind }, accessToken: null }),
        resetPassword: (email, reset_code, new_password, confirm_password) => request('/auth/password/reset',
            { method: 'POST', body: { email, reset_code, new_password, confirm_password }, accessToken: null }),
        async recoverAuthenticator(email, password, recovery_token) {
            token = undefined;
            const revision = ++sessionRevision;
            const result = await request('/auth/mfa/recover',
                { method: 'POST', body: { email, password, recovery_token }, accessToken: null });
            if (revision !== sessionRevision) throw new DOMException('Recovery superseded', 'AbortError');
            if (!result.mfa_enrollment_required || typeof result.token !== 'string') throw new Error('Invalid recovery response');
            token = result.token;
        },
        logout,
        me: signal => request('/auth/me', { signal }),
        beginMfaEnrollment: password => request('/auth/mfa/enrollment', { method: 'POST', body: { password } }),
        async confirmMfaEnrollment(otp) {
            const accessToken = token;
            await request('/auth/mfa/enrollment/confirm', { method: 'POST', body: { otp }, accessToken });
            if (token === accessToken) {
                token = undefined;
                sessionRevision++;
            }
        },
        setAccountFreeze(accountId, frozen, otp) {
            if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(accountId)) {
                throw new RangeError('Invalid account reference');
            }
            return request(`/security/accounts/${accountId}/freeze`, { method: 'PUT', body: { frozen, otp } });
        },
        onboarding: signal => request('/auth/onboarding', { signal }),
        submitOnboarding: body => request('/auth/onboarding', { method: 'POST', body }),
        configurePin: body => request('/auth/transaction-pin', { method: 'POST', body }),
        payment(operation, body, pin, idempotencyKey) {
            if (!['deposit', 'withdrawal', 'transfer'].includes(operation)) throw new RangeError('Invalid payment operation');
            return request(`/transactions/${operation}`, { method: 'POST', body, pin, idempotencyKey });
        },
        createAccount: body => request('/accounts', { method: 'POST', body }),
        loginHistory: signal => request('/security/login-history',{signal}),
        sessions: signal => request('/security/sessions', { signal }),
        revokeSession: id => request(`/security/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
        supportCases: signal => request('/support/cases', { signal }),
        openSupportCase: body => request('/support/cases', { method: 'POST', body }),
        assistant: topic => request('/support/assistant', { method: 'POST', body: { topic } }),
        fxPairs: signal => request('/fx/pairs', { signal }),
        cards: signal => request('/cards', { signal }),
        payDisputeQueue: signal => request('/pay/disputes/queue', { signal }),
        submitPayShipment: (id, reference) => request(`/pay/operations/${id}/shipment-evidence`, { method: 'POST', body: { reference } }),
        reviewPayDispute: (id, outcome) => request(`/pay/operations/${id}/dispute/review`, { method: 'POST', body: { outcome } }),
        approvePayDispute: (id, pin) => request(`/pay/operations/${id}/dispute/approve`, { method: 'POST', pin }),
        payWorkspace: signal => request('/pay/workspace', { signal }),
        authoriseSettledPayRefund: (id, pin) => request(`/pay/operations/${id}/settled-refund/authorise`, { method: 'POST', pin }),
        openSettledPayCase: id => request(`/pay/operations/${id}/settled-case`, { method: 'POST' }),
        openPayDispute: id => request(`/pay/operations/${id}/dispute/open`, { method: 'POST' }),
        payAction: (id, body, pin) => request(`/pay/operations/${encodeURIComponent(id)}/actions`, { method: 'POST', body, pin }),
        payOperations: signal => request('/pay/operations', { signal }),
        remittanceTransfers: signal => request('/remittance/transfers', { signal }),
        portfolio: signal => request('/dashboard/portfolio', { signal }),
        setReportingCurrency: reporting_currency => request('/dashboard/preferences', { method: 'PUT', body: { reporting_currency } }),
        fxQuote: (body, idempotencyKey) => request('/fx/quotes', { method: 'POST', body, idempotencyKey }),
        convertFx: (body, pin, idempotencyKey) => request('/fx/conversions', { method: 'POST', body, pin, idempotencyKey }),
        beneficiaries: signal => request('/remittance/beneficiaries', { signal }),
        corridors: signal => request('/remittance/corridors', { signal }),
        addBeneficiary: body => request('/remittance/beneficiaries', { method: 'POST', body }),
        revokeBeneficiary: id => request(`/remittance/beneficiaries/${encodeURIComponent(id)}`, { method: 'DELETE' }),
        remittanceQuote: (body, idempotencyKey) => request('/remittance/quotes', { method: 'POST', body, idempotencyKey }),
        remit: (body, pin, idempotencyKey) => request('/remittance/transfers', { method: 'POST', body, pin, idempotencyKey }),
        fund: (body, pin, idempotencyKey) => request('/connect/funding-intents', { method: 'POST', body, pin, idempotencyKey }),
        fundingStatus: id => request(`/connect/funding-intents/${encodeURIComponent(id)}`),
        executeFunding: (id, pin) => request(`/connect/funding-intents/${encodeURIComponent(id)}/execute`, { method: 'POST', pin }),
        checkout: id => request(`/pay/intents/${encodeURIComponent(id)}`),
        capture: (id, body, pin, idempotencyKey) => request(`/pay/intents/${encodeURIComponent(id)}/capture`, { method: 'POST', body, pin, idempotencyKey }),
        createCard: (body, pin) => request('/cards', { method: 'POST', body, pin }),
        changeCard: (id, body, pin) => request(`/cards/${encodeURIComponent(id)}`, { method: 'PATCH', body, pin }),
        receipt: reference => request(`/receipts/${encodeURIComponent(reference)}`),
        receiptPdf: reference => request(`/receipts/${encodeURIComponent(reference)}?format=pdf`, { format: 'pdf' }),
        markNotification: id => request(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
        welcomeCalendar: signal => request('/welcome/calendar', { signal }),
        welcomeProfile: signal => request('/welcome/profile', { signal }),
        welcomeCountries: signal => request('/welcome/countries', { signal }),
        saveWelcomePreferences: body => request('/welcome/preferences', { method: 'PUT', body }),
        accounts: signal => request('/accounts', { signal }),
        transactions: signal => request('/transactions', { signal }),
        notifications: signal => request('/notifications', { signal }),
        spending(month, signal) {
            if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new RangeError('Invalid spending month');
            return request(`/insights/monthly/${month}`, { signal });
        }
    };
}
