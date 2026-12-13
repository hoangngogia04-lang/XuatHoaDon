const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { startPushJob, openBranchSession, getJobStatus } = require('./easyinvoice-pusher');
const { getSupabaseConfig } = require('./lib/supabase');
const db = require('./lib/db');

const PORT = 3000;

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.ico': 'image/x-icon'
};

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', chunk => {
            body += chunk;
            if (body.length > 5 * 1024 * 1024) {
                reject(new Error('Payload too large'));
                req.destroy();
            }
        });
        req.on('end', () => {
            try {
                resolve(body ? JSON.parse(body) : {});
            } catch (e) {
                reject(new Error('Invalid JSON body'));
            }
        });
        req.on('error', reject);
    });
}

const server = http.createServer(async (req, res) => {
    // CORS & Private Network Access headers (allows Vercel HTTPS page -> localhost:3000)
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }

    const reqUrl = new URL(req.url, `http://localhost:${PORT}`);

    // Auth Login API (Supabase or Local JSON fallback)
    if (reqUrl.pathname === '/api/auth/login' && req.method === 'POST') {
        try {
            const payload = await readJsonBody(req);
            const result = await db.authenticateUser(payload.username, payload.password);
            res.writeHead(result.ok ? 200 : (result.status || 401), { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(result.ok ? { ok: true, user: result.user } : { ok: false, error: result.error }));
        } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
    }

    // Admin User Management API (/api/users)
    if (reqUrl.pathname === '/api/users') {
        try {
            if (req.method === 'GET') {
                const users = await db.listUsers();
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: true, users }));
                return;
            }
            if (req.method === 'POST') {
                const payload = await readJsonBody(req);
                const result = await db.createUser(payload);
                res.writeHead(result.ok ? 200 : (result.status || 400), { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify(result));
                return;
            }
            if (req.method === 'PUT') {
                const payload = await readJsonBody(req);
                const result = await db.updateUser(payload);
                res.writeHead(result.ok ? 200 : (result.status || 400), { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify(result));
                return;
            }
            if (req.method === 'DELETE') {
                const username = reqUrl.searchParams.get('username');
                const result = await db.deleteUser(username);
                res.writeHead(result.ok ? 200 : (result.status || 400), { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify(result));
                return;
            }
        } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
    }

    // Export History Database API (/api/export-history)
    if (reqUrl.pathname === '/api/export-history') {
        const branchKey = reqUrl.searchParams.get('branchKey') || 'xuanloc';
        const date = reqUrl.searchParams.get('date') || '';
        try {
            if (req.method === 'GET') {
                const batches = await db.listExportBatches(branchKey, date);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: true, batches }));
                return;
            }
            if (req.method === 'POST') {
                const payload = await readJsonBody(req);
                const result = await db.addExportBatch({ branchKey, date, ...payload });
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: true, ...result }));
                return;
            }
            if (req.method === 'DELETE') {
                const batchId = reqUrl.searchParams.get('batchId');
                const batches = await db.deleteExportBatch(branchKey, date, batchId);
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: true, batches }));
                return;
            }
        } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
    }

    // Local EasyInvoice Pusher Bridge Endpoints
    if (reqUrl.pathname === '/api/easyinvoice-ping') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, service: 'easyinvoice-local-pusher' }));
        return;
    }

    if (reqUrl.pathname === '/api/easyinvoice-status') {
        const jobId = reqUrl.searchParams.get('jobId');
        const job = getJobStatus(jobId);
        if (!job) {
            res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Không tìm thấy tiến trình đẩy hóa đơn!' }));
            return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(job));
        return;
    }

    if (reqUrl.pathname === '/api/easyinvoice-push' && req.method === 'POST') {
        try {
            const payload = await readJsonBody(req);
            if (!payload || !Array.isArray(payload.rows) || payload.rows.length === 0) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ error: 'Không có dòng hóa đơn nào để đẩy lên EasyInvoice!' }));
                return;
            }
            const job = startPushJob({
                branchKey: payload.branchKey || 'xuanloc',
                branchName: payload.branchName || payload.branchKey || 'Chi nhánh',
                rows: payload.rows
            });
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(job));
        } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    if (reqUrl.pathname === '/api/easyinvoice-open' && req.method === 'POST') {
        try {
            const payload = await readJsonBody(req);
            const result = await openBranchSession(payload.branchKey || 'xuanloc');
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(result));
        } catch (err) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    // API Proxy handler for /api/posapp
    if (reqUrl.pathname.startsWith('/api/posapp')) {
        const action = reqUrl.searchParams.get('action');
        const taxCode = reqUrl.searchParams.get('taxCode');

        // Handle Tax Code Lookup proxy
        if (action === 'lookupTaxCode') {
            if (!taxCode) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Missing taxCode' }));
                return;
            }
            try {
                const cleanCode = String(taxCode).trim().replace(/\s+/g, '');
                const taxRes = await fetch(`https://api.vietqr.io/v2/business/${encodeURIComponent(cleanCode)}`);
                const taxText = await taxRes.text();
                res.writeHead(taxRes.status, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(taxText);
            } catch (err) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
            }
            return;
        }

        const shopId = reqUrl.searchParams.get('shopId');
        const posAppToken = reqUrl.searchParams.get('posAppToken');
        const date = reqUrl.searchParams.get('date') || new Date().toISOString().split('T')[0];

        if (!shopId || !posAppToken) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Missing shopId or posAppToken' }));
            return;
        }

        const posAppHeaders = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'PosApp-Shop-Id': shopId,
            'PosApp-Token': posAppToken,
            'App-Build-Version': 'wcjihrehfun3rtyen123',
            'X-Client-Version': '2.5.0',
            'IP': '115.76.48.104'
        };

        try {
            let fetchRes;
            if (action === 'fetchPosAppOrders' || action === 'fetchOrders') {
                const targetUrl = 'https://admin-api.posapp.vn/api/getOrdersByStatus';
                const posAppPostHeaders = {
                    ...posAppHeaders,
                    'Content-Type': 'application/json'
                };
                const payload = {
                    date_start: date,
                    date_end: date,
                    confirm_date_start: null,
                    confirm_date_end: null,
                    search_key: "",
                    target_shop_id: shopId,
                    arr_order_flg: 0,
                    business_date_flg: false,
                    filter_manage: "{}",
                    status: -1,
                    page: 1,
                    limit: 500,
                    account_id: 0,
                    status_display: "0,1,2,3,4,5,6"
                };
                fetchRes = await fetch(targetUrl, {
                    method: 'POST',
                    headers: posAppPostHeaders,
                    body: JSON.stringify(payload)
                });
            } else {
                const targetUrl = `https://admin-api.posapp.vn/report/top-sale-product?target_shop_id[]=${shopId}&shop_id=${shopId}&date_start=${date}&date_end=${date}&columns[]=product_name&columns[]=quantity&columns[]=unit&group_by=unit&page=1&limit=500&simple_paginate=false`;
                fetchRes = await fetch(targetUrl, { method: 'GET', headers: posAppHeaders });
            }
            const responseText = await fetchRes.text();

            const isJson = fetchRes.headers.get('content-type')?.includes('json') || responseText.trim().startsWith('{') || responseText.trim().startsWith('[');
            res.writeHead(fetchRes.status, { 'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8' });
            res.end(responseText);
        } catch (err) {
            console.error('Proxy Error:', err);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
        }
        return;
    }

    // Static File Server
    let filePath = path.join(__dirname, reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname);
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, content) => {
        if (err) {
            if (err.code === 'ENOENT') {
                res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end('<h1>404 Not Found</h1>');
            } else {
                res.writeHead(500);
                res.end(`Server Error: ${err.code}`);
            }
        } else {
            res.writeHead(200, { 'Content-Type': contentType });
            res.end(content, 'utf-8');
        }
    });
});

server.listen(PORT, () => {
    console.log(`=================================================`);
    console.log(`🚀 Server PosApp Web đang chạy tại: http://localhost:${PORT}`);
    console.log(`🗄️ Database Mode: ${getSupabaseConfig().enabled ? "Supabase PostgreSQL (Online)" : "Local JSON Fallback (Chưa cấu hình .env Supabase)"}`);
    console.log(`=================================================`);
    // Auto open browser
    const startCmd = process.platform === 'win32' ? `start http://localhost:${PORT}` : `open http://localhost:${PORT}`;
    exec(startCmd);
});
