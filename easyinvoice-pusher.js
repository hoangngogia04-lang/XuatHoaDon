/**
 * EasyInvoice Browser Automation Pusher (Draft Creation Only)
 * Uses Playwright with persistent Chrome/Edge profiles per branch so login sessions
 * (including manual CAPTCHA entry) are preserved across runs.
 *
 * IMPORTANT: Stops strictly at saving draft invoices (#submitBtn -> "Lưu dữ liệu").
 * Never clicks "Phát hành HĐ" (.bPublish); the user reviews and issues manually.
 */

const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const EASYINVOICE_CREATE_URL = 'https://app.easyinvoice.vn/EInvoice/create?Pattern=2C26MAA';
const EASYINVOICE_INDEX_URL = 'https://app.easyinvoice.vn/EInvoice/Index';
const PROFILES_ROOT = path.join(__dirname, 'easyinvoice-profiles');

// Track active persistent browser contexts by branchKey
const activeContexts = new Map();
// Track push jobs by jobId for live progress polling
const pushJobs = new Map();

/**
 * Find installed Chrome or Edge executable on Windows.
 */
function findBrowserChannelOrPath() {
    const candidates = [
        { channel: 'chrome', exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
        { channel: 'chrome', exe: 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe' },
        { channel: 'msedge', exe: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' },
        { channel: 'msedge', exe: 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe' }
    ];
    for (const c of candidates) {
        if (fs.existsSync(c.exe)) {
            return { channel: c.channel, executablePath: c.exe };
        }
    }
    return { channel: 'chrome' };
}

/**
 * Get or launch a persistent Playwright context for the given branch.
 */
async function getBranchContext(branchKey) {
    const safeKey = String(branchKey || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
    const existing = activeContexts.get(safeKey);
    if (existing) {
        try {
            // Verify context is still alive
            existing.pages();
            return existing;
        } catch (_) {
            activeContexts.delete(safeKey);
        }
    }

    const profileDir = path.join(PROFILES_ROOT, safeKey);
    fs.mkdirSync(profileDir, { recursive: true });

    const browserInfo = findBrowserChannelOrPath();
    const context = await chromium.launchPersistentContext(profileDir, {
        ...(browserInfo.executablePath ? { executablePath: browserInfo.executablePath } : { channel: browserInfo.channel }),
        headless: false,
        viewport: null,
        args: ['--start-maximized']
    });

    context.on('close', () => {
        activeContexts.delete(safeKey);
    });

    activeContexts.set(safeKey, context);
    return context;
}

/**
 * Group flat EasyInvoice 43-column rows into per-invoice objects.
 */
function groupRowsByInvoice(rows) {
    const map = new Map();
    for (const r of rows) {
        const maHD = r['MaHD(*)'] || r.MaHD || 'HD1';
        if (!map.has(maHD)) {
            map.set(maHD, {
                maHD,
                ngayHoaDon: r['NgayHoaDon(*)'] || r.NgayHoaDon || '',
                tenNguoiMua: r.TenNguoiMua || ' bán cho người tiêu dùng',
                tenDonVi: r.TenDonVi || '',
                maSoThue: r.MaSoThue || '',
                diaChiKhachHang: r.DiaChiKhachHang || '',
                hinhThucThanhToan: r['HinhThucThanhToan(*)'] || r.HinhThucThanhToan || 'Tiền mặt /Chuyển khoản',
                items: []
            });
        }
        map.get(maHD).items.push({
            name: r['TenHangHoa(*)'] || r.TenHangHoa || '',
            unit: r['DVT(*)'] || r.DVT || 'Ly',
            qty: Number(r['SoLuong(*)'] ?? r.SoLuong ?? 0),
            price: Number(r['DonGia(*)'] ?? r.DonGia ?? 0),
            total: Number(r['ThanhTien(*)'] ?? r.ThanhTien ?? 0)
        });
    }
    return Array.from(map.values());
}

/**
 * Ensure the user is logged into EasyInvoice. If redirected to /Account/LogOn,
 * pause and wait up to 3 minutes for the user to sign in manually (including CAPTCHA).
 */
async function ensureLoggedIn(page, job, branchName) {
    await page.goto(EASYINVOICE_CREATE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });

    if (page.url().includes('/Account/LogOn')) {
        job.status = 'waiting_login';
        job.message = `Vui lòng đăng nhập tài khoản EasyInvoice của ${branchName} (và nhập Mã xác thực) trên cửa sổ Chrome vừa mở. Tool sẽ tự động tiếp tục ngay sau khi đăng nhập xong!`;

        await page.waitForFunction(
            () => !window.location.pathname.toLowerCase().includes('/account/logon'),
            null,
            { timeout: 180000 }
        );

        // After login, ensure we land on the create page for 2C26MAA
        if (!page.url().includes('/EInvoice/create')) {
            await page.goto(EASYINVOICE_CREATE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
        }
    }

    await page.waitForSelector('form[action="/EInvoice/Create"] table.products tbody tr', { timeout: 30000 });
}

/**
 * Fill one draft invoice on /EInvoice/create?Pattern=2C26MAA and click #submitBtn ("Lưu dữ liệu").
 */
async function createSingleDraftInvoice(page, invoice) {
    if (!page.url().includes('/EInvoice/create')) {
        await page.goto(EASYINVOICE_CREATE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    } else {
        // Reload fresh form for each invoice so no stale hidden totals remain
        await page.goto(EASYINVOICE_CREATE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    }

    await page.waitForSelector('form[action="/EInvoice/Create"] table.products tbody tr', { timeout: 30000 });

    // 1. Metadata: ArisingDate & PaymentType
    if (invoice.ngayHoaDon) {
        await page.evaluate((dateVal) => {
            const el = document.getElementById('ArisingDate');
            if (el) {
                el.value = dateVal;
                el.dispatchEvent(new Event('change', { bubbles: true }));
                el.dispatchEvent(new Event('blur', { bubbles: true }));
            }
        }, invoice.ngayHoaDon);
    }

    // PaymentType "3" = Tiền mặt/Chuyển khoản
    await page.selectOption('#PaymentType', '3').catch(() => {});

    // 2. Buyer Info
    await page.fill('#Buyer', invoice.tenNguoiMua || ' bán cho người tiêu dùng');
    if (invoice.tenDonVi) {
        await page.fill('#CusName', invoice.tenDonVi);
    }
    if (invoice.maSoThue) {
        await page.fill('#CusTaxCode', invoice.maSoThue);
    }
    if (invoice.diaChiKhachHang) {
        await page.fill('#CusAddress', invoice.diaChiKhachHang);
    }

    // 3. Product Rows
    for (let i = 0; i < invoice.items.length; i++) {
        const item = invoice.items[i];

        // Ensure row i exists (EasyInvoice starts with 10 rows, focusing .name triggers addNewRow())
        let rowCount = await page.locator('table.products tbody tr').count();
        while (rowCount <= i) {
            await page.locator('table.products tbody tr').last().locator('input.name').focus();
            await page.waitForTimeout(80);
            const newCount = await page.locator('table.products tbody tr').count();
            if (newCount === rowCount) {
                await page.evaluate(() => {
                    if (typeof window.addNewRow === 'function') window.addNewRow();
                });
                await page.waitForTimeout(80);
            }
            rowCount = await page.locator('table.products tbody tr').count();
        }

        const row = page.locator('table.products tbody tr').nth(i);
        await row.locator('input.name').focus();
        await row.locator('input.name').fill(item.name);

        await row.locator('input.unit').fill(item.unit || 'Ly');
        await row.locator('input.quantity').fill(String(item.qty));
        await row.locator('input.price').fill(String(item.price));

        // Trigger blur/change so EasyInvoice's JS computes Thành tiền & totals
        await row.locator('input.price').dispatchEvent('change');
        await row.locator('input.price').dispatchEvent('blur');

        // Fallback check on Thành tiền in case JS didn't populate it immediately
        const currentAmt = await row.locator('input.amount').inputValue();
        const numericAmt = Number(String(currentAmt || '').replace(/[.,\s]/g, ''));
        if (item.total > 0 && (!currentAmt || numericAmt === 0)) {
            await row.locator('input.amount').fill(String(item.total));
            await row.locator('input.amount').dispatchEvent('change');
            await row.locator('input.amount').dispatchEvent('blur');
        }

        // Ensure Tính chất = "1" (HH, DV)
        await row.locator('select.feature').selectOption('1').catch(() => {});
    }

    // Brief settle for EasyInvoice total recalculation
    await page.waitForTimeout(250);

    // 4. Click "Lưu dữ liệu" (#submitBtn) — NEVER click "Phát hành HĐ"
    await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null),
        page.click('#submitBtn')
    ]);

    // Handle optional SweetAlert confirmation if it didn't auto-redirect immediately
    const confirmBtn = page.locator('.swal2-confirm, .sweet-alert button.confirm');
    if (await confirmBtn.isVisible({ timeout: 800 }).catch(() => false)) {
        await confirmBtn.click();
        await page.waitForLoadState('domcontentloaded').catch(() => null);
    }

    // Verify we left the create form or check for validation errors
    if (page.url().includes('/EInvoice/create')) {
        const errText = await page.locator('.validation-summary-errors, .alert-danger, .swal2-html-container').first().innerText().catch(() => '');
        if (errText && errText.trim()) {
            throw new Error(`EasyInvoice báo lỗi khi lưu ${invoice.maHD}: ${errText.trim()}`);
        }
    }
}

/**
 * Start an asynchronous push job and return its jobId immediately.
 */
function startPushJob({ branchKey, branchName, rows }) {
    const invoices = groupRowsByInvoice(rows);
    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const job = {
        jobId,
        branchKey,
        branchName: branchName || branchKey,
        status: 'starting',
        totalInvoices: invoices.length,
        completedInvoices: 0,
        currentInvoice: null,
        message: `Đang mở trình duyệt cho ${branchName || branchKey}...`,
        error: null,
        createdAt: Date.now()
    };
    pushJobs.set(jobId, job);

    // Run automation in background so HTTP request returns immediately
    (async () => {
        try {
            const context = await getBranchContext(branchKey);
            const pages = context.pages();
            const page = pages.length > 0 ? pages[0] : await context.newPage();
            await page.bringToFront();

            await ensureLoggedIn(page, job, job.branchName);

            job.status = 'running';
            for (let idx = 0; idx < invoices.length; idx++) {
                const inv = invoices[idx];
                job.currentInvoice = inv.maHD;
                job.message = `Đang đẩy ${inv.maHD} (${idx + 1}/${invoices.length}) — ${inv.items.length} dòng...`;

                await createSingleDraftInvoice(page, inv);
                job.completedInvoices = idx + 1;
            }

            // Land on /EInvoice/Index so the user sees all drafts ready to review & issue
            await page.goto(EASYINVOICE_INDEX_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
            await page.bringToFront();

            job.status = 'done';
            job.currentInvoice = null;
            job.message = `Đã đẩy xong ${invoices.length}/${invoices.length} hóa đơn nháp lên EasyInvoice! Bạn hãy kiểm tra và bấm Phát hành trên cửa sổ Chrome.`;
        } catch (err) {
            console.error('[EasyInvoice Pusher Error]:', err);
            job.status = 'error';
            job.error = err.message;
            job.message = `Lỗi khi đẩy lên EasyInvoice: ${err.message}`;
        }
    })();

    return job;
}

/**
 * Open EasyInvoice login/index page for a branch so the user can pre-authenticate.
 */
async function openBranchSession(branchKey) {
    const context = await getBranchContext(branchKey);
    const pages = context.pages();
    const page = pages.length > 0 ? pages[0] : await context.newPage();
    await page.bringToFront();
    await page.goto(EASYINVOICE_CREATE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    return { ok: true, url: page.url() };
}

function getJobStatus(jobId) {
    return pushJobs.get(jobId) || null;
}

module.exports = {
    startPushJob,
    openBranchSession,
    getJobStatus
};
