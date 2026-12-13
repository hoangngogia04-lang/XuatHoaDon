const { listUsers, createUser, updateUser, deleteUser } = require('../lib/db');

module.exports = async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') return res.status(200).end();

    try {
        if (req.method === 'GET') {
            const users = await listUsers();
            return res.status(200).json({ ok: true, users });
        }

        const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

        if (req.method === 'POST') {
            const result = await createUser(body);
            return res.status(result.ok ? 200 : (result.status || 400)).json(result);
        }

        if (req.method === 'PUT') {
            const result = await updateUser(body);
            return res.status(result.ok ? 200 : (result.status || 400)).json(result);
        }

        if (req.method === 'DELETE') {
            const username = req.query?.username;
            const result = await deleteUser(username);
            return res.status(result.ok ? 200 : (result.status || 400)).json(result);
        }

        return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
};
