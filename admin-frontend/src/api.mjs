export function createAdminApi(fetcher = globalThis.fetch, onExpired = () => {}) {
    let token;
    let revision = 0;
    async function request(path, { method = 'GET', body, signal, accessToken = token } = {}) {
        const started = revision;
        const response = await fetcher('/api/admin' + path, {
            method, signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
            headers: {
                Accept: 'application/json',
                ...(body && { 'Content-Type': 'application/json' }),
                ...(accessToken && { Authorization: 'Bearer ' + accessToken })
            },
            body: body && JSON.stringify(body)
        });
        if (started !== revision) throw new DOMException('Session changed', 'AbortError');
        if (!response.ok) {
            if (response.status === 401 && token && accessToken === token) {
                token = undefined;
                revision++;
                onExpired();
            }
            throw Object.assign(new Error('Staff request failed'), { status: response.status });
        }
        const result = response.status === 204 ? undefined : await response.json();
        if (started !== revision) throw new DOMException('Session changed', 'AbortError');
        return result;
    }
    return {
        get: (path, signal) => request(path, { signal }),
        post: (path, body) => request(path, { method: 'POST', body }),
        async signIn(body, signal) {
            const result = await request('/session', { method: 'POST', body, accessToken: null, signal });
            if (!/^fta_[A-Za-z0-9_-]{43}$/.test(result.token)) throw new Error('Invalid staff session');
            token = result.token;
            try {
                return (await request('/session', { signal })).staff;
            } catch (error) {
                token = undefined;
                revision++;
                throw error;
            }
        },
        async signOut() {
            const accessToken = token;
            token = undefined;
            revision++;
            if (accessToken) await request('/session', { method: 'DELETE', accessToken });
        }
    };
}
