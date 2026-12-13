const { listExportBatches, addExportBatch, deleteExportBatch } = require('../lib/db');

module.exports = async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') return res.status(200).end();

    try {
        const branchKey = req.query?.branchKey || 'xuanloc';
        const date = req.query?.date || '';

        if (req.method === 'GET') {
            const batches = await listExportBatches(branchKey, date);
            return res.status(200).json({ ok: true, batches });
        }

        if (req.method === 'POST') {
            const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
            const result = await addExportBatch({ branchKey, date, ...body });
            return res.status(200).json({ ok: true, ...result });
        }

        if (req.method === 'DELETE') {
            const batchId = req.query?.batchId;
            const batches = await deleteExportBatch(branchKey, date, batchId);
            return res.status(200).json({ ok: true, batches });
        }

        return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
};
