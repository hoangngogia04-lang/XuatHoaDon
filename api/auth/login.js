const { authenticateUser } = require('../../lib/db');

module.exports = async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method Not Allowed' });

    try {
        const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
        const result = await authenticateUser(body.username, body.password);
        if (!result.ok) {
            return res.status(result.status || 401).json({ ok: false, error: result.error });
        }
        return res.status(200).json({ ok: true, user: result.user });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
};
