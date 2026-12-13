/**
 * Lightweight Supabase REST API Client (Zero dependencies, works on Node.js & Vercel).
 * Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) from process.env or .env.
 */

const fs = require('fs');
const path = require('path');

function loadLocalEnv() {
    const envPath = path.join(__dirname, '..', '.env');
    if (!fs.existsSync(envPath)) return;
    try {
        const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const eqIdx = trimmed.indexOf('=');
            if (eqIdx === -1) continue;
            const key = trimmed.slice(0, eqIdx).trim();
            let val = trimmed.slice(eqIdx + 1).trim();
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.slice(1, -1);
            }
            if (!process.env[key]) {
                process.env[key] = val;
            }
        }
    } catch (_) {}
}

loadLocalEnv();

function getSupabaseConfig() {
    const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';
    return { url, key, enabled: Boolean(url && key) };
}

async function supabaseRequest(tableAndQuery, { method = 'GET', body = null, prefer = '' } = {}) {
    const { url, key, enabled } = getSupabaseConfig();
    if (!enabled) {
        throw new Error('Supabase is not configured (missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY)');
    }

    const headers = {
        apikey: key,
        'Content-Type': 'application/json'
    };
    if (key.startsWith('eyJ')) {
        headers.Authorization = `Bearer ${key}`;
    }
    if (prefer) headers.Prefer = prefer;

    const res = await fetch(`${url}/rest/v1/${tableAndQuery}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined
    });

    const text = await res.text();
    let data = null;
    try {
        data = text ? JSON.parse(text) : null;
    } catch (_) {
        data = text;
    }

    if (!res.ok) {
        const msg = (data && (data.message || data.error || data.hint)) || `Supabase HTTP ${res.status}`;
        throw new Error(msg);
    }
    return data;
}

module.exports = {
    getSupabaseConfig,
    supabaseRequest
};
