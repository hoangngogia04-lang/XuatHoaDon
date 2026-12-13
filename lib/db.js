/**
 * Unified Data Layer:
 * Uses Supabase PostgreSQL when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set,
 * otherwise falls back cleanly to local users.json & export-history.json.
 */

const fs = require('fs');
const path = require('path');
const { getSupabaseConfig, supabaseRequest } = require('./supabase');

const HISTORY_FILE = path.join(__dirname, '..', 'export-history.json');
const USERS_FILE = path.join(__dirname, '..', 'users.json');

const DEFAULT_USERS = {
    admin: { password: '123', role: 'admin', displayName: 'Admin (5 Tiệm)', branches: ['ALL'], active: true },
    xuanloc: { password: '123', role: 'branch', displayName: 'Xuân Lộc H462', branches: ['xuanloc'], active: true },
    longkhanh: { password: '123', role: 'branch', displayName: 'Long Khánh H062', branches: ['longkhanh'], active: true },
    bienhoa: { password: '123', role: 'branch', displayName: 'Biên Hòa H095', branches: ['bienhoa'], active: true },
    longthanh: { password: '123', role: 'branch', displayName: 'Long Thành H029', branches: ['longthanh'], active: true },
    leduan: { password: '123', role: 'branch', displayName: 'Lê Duẩn H207', branches: ['leduan'], active: true }
};

function normalizeBranches(u) {
    if (Array.isArray(u.branches) && u.branches.length > 0) return u.branches;
    if (u.branchKey) return [u.branchKey];
    return ['xuanloc'];
}

function loadUsersLocal() {
    try {
        if (!fs.existsSync(USERS_FILE)) {
            fs.writeFileSync(USERS_FILE, JSON.stringify(DEFAULT_USERS, null, 2), 'utf8');
            return { ...DEFAULT_USERS };
        }
        const raw = fs.readFileSync(USERS_FILE, 'utf8');
        const parsed = raw ? JSON.parse(raw) : {};
        return Object.keys(parsed).length > 0 ? parsed : { ...DEFAULT_USERS };
    } catch (_) {
        return { ...DEFAULT_USERS };
    }
}

function saveUsersLocal(users) {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf8');
}

function loadHistoryLocal() {
    try {
        if (!fs.existsSync(HISTORY_FILE)) return {};
        const raw = fs.readFileSync(HISTORY_FILE, 'utf8');
        return raw ? JSON.parse(raw) : {};
    } catch (_) {
        return {};
    }
}

function saveHistoryLocal(store) {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(store, null, 2), 'utf8');
}

function mapSupabaseBatchRow(r) {
    return {
        batchId: r.batch_id,
        slotKey: r.slot_key,
        slotLabel: r.slot_label,
        exportedAt: r.exported_at,
        exportedBy: r.exported_by,
        orderIds: Array.isArray(r.order_ids) ? r.order_ids : [],
        totalOrders: Number(r.total_orders || 0),
        totalCups: Number(r.total_cups || 0),
        totalRevenue: Number(r.total_revenue || 0),
        deductFood: Number(r.deduct_food || 0),
        deductGrab: Number(r.deduct_grab || 0),
        deductOther: Number(r.deduct_other || 0),
        hdCount: Number(r.hd_count || 1),
        type: r.type || 'batch'
    };
}

// ---------------- USERS ----------------

async function authenticateUser(username, password) {
    const cleanUser = String(username || '').trim().toLowerCase();
    const cleanPass = String(password || '');

    if (getSupabaseConfig().enabled) {
        const rows = await supabaseRequest(`app_users?username=eq.${encodeURIComponent(cleanUser)}&select=*`);
        const account = rows && rows[0];
        if (!account || account.password !== cleanPass) {
            return { ok: false, status: 401, error: 'Sai tên đăng nhập hoặc mật khẩu!' };
        }
        if (account.active === false) {
            return { ok: false, status: 403, error: 'Tài khoản này đã bị Admin tạm khóa!' };
        }
        return {
            ok: true,
            user: {
                username: account.username,
                role: account.role,
                displayName: account.display_name,
                branches: normalizeBranches(account)
            }
        };
    }

    const users = loadUsersLocal();
    const account = users[cleanUser];
    if (!account || account.password !== cleanPass) {
        return { ok: false, status: 401, error: 'Sai tên đăng nhập hoặc mật khẩu!' };
    }
    if (account.active === false) {
        return { ok: false, status: 403, error: 'Tài khoản này đã bị Admin tạm khóa!' };
    }
    return {
        ok: true,
        user: {
            username: cleanUser,
            role: account.role,
            displayName: account.displayName,
            branches: normalizeBranches(account)
        }
    };
}

async function listUsers() {
    if (getSupabaseConfig().enabled) {
        const rows = await supabaseRequest('app_users?select=username,role,display_name,branches,active&order=created_at.asc');
        return (rows || []).map(u => ({
            username: u.username,
            role: u.role,
            displayName: u.display_name,
            branches: normalizeBranches(u),
            active: u.active !== false
        }));
    }

    const users = loadUsersLocal();
    return Object.entries(users).map(([uname, u]) => ({
        username: uname,
        role: u.role,
        displayName: u.displayName,
        branches: normalizeBranches(u),
        active: u.active !== false
    }));
}

async function createUser(payload) {
    const username = String(payload.username || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const password = String(payload.password || '').trim();
    let branches = Array.isArray(payload.branches) ? payload.branches.filter(Boolean) : [];
    if (branches.length === 0 && payload.branchKey) branches = [String(payload.branchKey).trim()];
    const isAdminRole = Boolean(payload.isAdmin) || branches.includes('ALL');
    if (isAdminRole) branches = ['ALL'];
    const role = isAdminRole ? 'admin' : 'branch';
    const displayName = String(payload.displayName || username).trim();

    if (!username || !password) {
        return { ok: false, status: 400, error: 'Tên đăng nhập (chữ/số liền) và mật khẩu không được để trống!' };
    }
    if (branches.length === 0) {
        return { ok: false, status: 400, error: 'Vui lòng chọn ít nhất 1 chi nhánh được phép xuất!' };
    }

    if (getSupabaseConfig().enabled) {
        const existing = await supabaseRequest(`app_users?username=eq.${encodeURIComponent(username)}&select=username`);
        if (existing && existing.length > 0) {
            return { ok: false, status: 400, error: `Tài khoản "${username}" đã tồn tại!` };
        }
        await supabaseRequest('app_users', {
            method: 'POST',
            body: { username, password, role, display_name: displayName, branches, active: true },
            prefer: 'return=minimal'
        });
        return { ok: true };
    }

    const users = loadUsersLocal();
    if (users[username]) {
        return { ok: false, status: 400, error: `Tài khoản "${username}" đã tồn tại!` };
    }
    users[username] = { password, role, displayName, branches, active: true };
    saveUsersLocal(users);
    return { ok: true };
}

async function updateUser(payload) {
    const username = String(payload.username || '').trim().toLowerCase();
    if (!username) return { ok: false, status: 400, error: 'Thiếu tên đăng nhập!' };

    if (getSupabaseConfig().enabled) {
        const patch = {};
        if (payload.password !== undefined && String(payload.password).trim() !== '') {
            patch.password = String(payload.password).trim();
        }
        if (payload.active !== undefined && username !== 'admin') {
            patch.active = Boolean(payload.active);
        }
        if (payload.displayName !== undefined) {
            patch.display_name = String(payload.displayName).trim();
        }
        if (Array.isArray(payload.branches) && username !== 'admin') {
            let nextBranches = payload.branches.filter(Boolean);
            const isAdminRole = Boolean(payload.isAdmin) || nextBranches.includes('ALL');
            if (isAdminRole) nextBranches = ['ALL'];
            if (nextBranches.length > 0) {
                patch.branches = nextBranches;
                patch.role = isAdminRole ? 'admin' : 'branch';
            }
        }
        await supabaseRequest(`app_users?username=eq.${encodeURIComponent(username)}`, {
            method: 'PATCH',
            body: patch,
            prefer: 'return=minimal'
        });
        return { ok: true };
    }

    const users = loadUsersLocal();
    if (!users[username]) {
        return { ok: false, status: 404, error: 'Không tìm thấy tài khoản!' };
    }
    if (payload.password !== undefined && String(payload.password).trim() !== '') {
        users[username].password = String(payload.password).trim();
    }
    if (payload.active !== undefined && username !== 'admin') {
        users[username].active = Boolean(payload.active);
    }
    if (payload.displayName !== undefined) {
        users[username].displayName = String(payload.displayName).trim();
    }
    if (Array.isArray(payload.branches) && username !== 'admin') {
        let nextBranches = payload.branches.filter(Boolean);
        const isAdminRole = Boolean(payload.isAdmin) || nextBranches.includes('ALL');
        if (isAdminRole) nextBranches = ['ALL'];
        if (nextBranches.length > 0) {
            users[username].branches = nextBranches;
            users[username].role = isAdminRole ? 'admin' : 'branch';
            delete users[username].branchKey;
        }
    }
    saveUsersLocal(users);
    return { ok: true };
}

async function deleteUser(usernameRaw) {
    const username = String(usernameRaw || '').trim().toLowerCase();
    if (!username || username === 'admin') {
        return { ok: false, status: 400, error: 'Không thể xóa tài khoản admin gốc!' };
    }

    if (getSupabaseConfig().enabled) {
        await supabaseRequest(`app_users?username=eq.${encodeURIComponent(username)}`, {
            method: 'DELETE',
            prefer: 'return=minimal'
        });
        return { ok: true };
    }

    const users = loadUsersLocal();
    delete users[username];
    saveUsersLocal(users);
    return { ok: true };
}

// ---------------- EXPORT HISTORY ----------------

async function listExportBatches(branchKey, date) {
    if (getSupabaseConfig().enabled) {
        const rows = await supabaseRequest(
            `export_batches?branch_key=eq.${encodeURIComponent(branchKey)}&report_date=eq.${encodeURIComponent(date)}&order=created_at.asc`
        );
        return (rows || []).map(mapSupabaseBatchRow);
    }

    const store = loadHistoryLocal();
    return store[`${branchKey}_${date}`] || [];
}

async function addExportBatch(payload) {
    const branchKey = payload.branchKey || 'xuanloc';
    const date = payload.date || '';
    const batch = {
        batchId: payload.batchId || `batch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        slotKey: payload.slotKey || 'unexported',
        slotLabel: payload.slotLabel || 'Đợt xuất',
        exportedAt: payload.exportedAt || new Date().toLocaleTimeString('vi-VN', { hour12: false }),
        exportedBy: payload.exportedBy || 'system',
        orderIds: Array.isArray(payload.orderIds) ? payload.orderIds : [],
        totalOrders: Number(payload.totalOrders || 0),
        totalCups: Number(payload.totalCups || 0),
        totalRevenue: Number(payload.totalRevenue || 0),
        deductFood: Number(payload.deductFood || 0),
        deductGrab: Number(payload.deductGrab || 0),
        deductOther: Number(payload.deductOther || 0),
        hdCount: Number(payload.hdCount || 1),
        type: payload.type || 'batch'
    };

    if (getSupabaseConfig().enabled) {
        const baseRow = {
            batch_id: batch.batchId,
            branch_key: branchKey,
            report_date: date,
            slot_key: batch.slotKey,
            slot_label: batch.slotLabel,
            exported_at: batch.exportedAt,
            exported_by: batch.exportedBy,
            order_ids: batch.orderIds,
            total_orders: batch.totalOrders,
            total_cups: batch.totalCups,
            total_revenue: batch.totalRevenue,
            hd_count: batch.hdCount,
            type: batch.type
        };
        try {
            await supabaseRequest('export_batches', {
                method: 'POST',
                body: {
                    ...baseRow,
                    deduct_food: batch.deductFood,
                    deduct_grab: batch.deductGrab,
                    deduct_other: batch.deductOther
                },
                prefer: 'return=minimal'
            });
        } catch (err) {
            if (String(err.message || '').includes('deduct_')) {
                // Graceful fallback if ALTER TABLE hasn't been run yet on Supabase
                await supabaseRequest('export_batches', {
                    method: 'POST',
                    body: baseRow,
                    prefer: 'return=minimal'
                });
            } else {
                throw err;
            }
        }
        const batches = await listExportBatches(branchKey, date);
        return { batch, batches };
    }

    const store = loadHistoryLocal();
    const key = `${branchKey}_${date}`;
    if (!Array.isArray(store[key])) store[key] = [];
    store[key].push(batch);
    saveHistoryLocal(store);
    return { batch, batches: store[key] };
}

async function deleteExportBatch(branchKey, date, batchId) {
    if (getSupabaseConfig().enabled) {
        if (batchId === 'ALL') {
            await supabaseRequest(
                `export_batches?branch_key=eq.${encodeURIComponent(branchKey)}&report_date=eq.${encodeURIComponent(date)}`,
                { method: 'DELETE', prefer: 'return=minimal' }
            );
        } else {
            await supabaseRequest(
                `export_batches?batch_id=eq.${encodeURIComponent(batchId)}&branch_key=eq.${encodeURIComponent(branchKey)}`,
                { method: 'DELETE', prefer: 'return=minimal' }
            );
        }
        return await listExportBatches(branchKey, date);
    }

    const store = loadHistoryLocal();
    const key = `${branchKey}_${date}`;
    if (Array.isArray(store[key])) {
        store[key] = batchId === 'ALL' ? [] : store[key].filter(b => b.batchId !== batchId);
        saveHistoryLocal(store);
    }
    return store[key] || [];
}

module.exports = {
    authenticateUser,
    listUsers,
    createUser,
    updateUser,
    deleteUser,
    listExportBatches,
    addExportBatch,
    deleteExportBatch
};
