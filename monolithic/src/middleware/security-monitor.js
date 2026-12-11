const surfaces = new Set([
    'accounts', 'auth', 'cards', 'connect', 'fx', 'insights', 'notifications',
    'pay', 'receipts', 'remittance', 'security', 'support', 'transactions'
]);
const securityStatuses = new Set([401, 403, 404, 429, 503]);

export function monitorSecurityDenials(req, res, next) {
    const [, namespace, surface] = req.path.split('/', 4);
    if (namespace === 'api' && surfaces.has(surface)) {
        res.once('finish', () => {
            if (!securityStatuses.has(res.statusCode)) return;
            // 404 can represent a deliberately masked ownership denial or a missing resource.
            console.warn(JSON.stringify({
                event: 'security_request_outcome',
                timestamp: new Date().toISOString(),
                surface,
                method: req.method,
                status: res.statusCode
            }));
        });
    }
    next();
}
