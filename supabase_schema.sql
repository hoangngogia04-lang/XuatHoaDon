-- ============================================================
-- NGÔ GIA POS - SUPABASE DATABASE SCHEMA
-- Copy toàn bộ nội dung file này -> Dán vào Supabase SQL Editor -> Bấm RUN
-- ============================================================

-- 1. Bảng lưu Tài khoản đăng nhập (5 chi nhánh + Admin + tài khoản ca)
CREATE TABLE IF NOT EXISTS public.app_users (
    username TEXT PRIMARY KEY,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'branch',
    display_name TEXT NOT NULL,
    branches JSONB NOT NULL DEFAULT '["xuanloc"]'::jsonb,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Bảng lưu Lịch sử các đợt đã xuất hóa đơn (chống xuất trùng giữa các ca/tiệm)
CREATE TABLE IF NOT EXISTS public.export_batches (
    batch_id TEXT PRIMARY KEY,
    branch_key TEXT NOT NULL,
    report_date TEXT NOT NULL,
    slot_key TEXT NOT NULL DEFAULT 'unexported',
    slot_label TEXT NOT NULL DEFAULT 'Đợt xuất',
    exported_at TEXT NOT NULL,
    exported_by TEXT NOT NULL DEFAULT 'system',
    order_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_orders INTEGER NOT NULL DEFAULT 0,
    total_cups INTEGER NOT NULL DEFAULT 0,
    total_revenue BIGINT NOT NULL DEFAULT 0,
    hd_count INTEGER NOT NULL DEFAULT 1,
    type TEXT NOT NULL DEFAULT 'batch',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index tìm nhanh theo Chi nhánh + Ngày
CREATE INDEX IF NOT EXISTS idx_export_batches_branch_date
    ON public.export_batches (branch_key, report_date, created_at);

-- Thêm 6 tài khoản mặc định (Admin + 5 tiệm)
INSERT INTO public.app_users (username, password, role, display_name, branches, active)
VALUES
    ('admin', '123', 'admin', 'Admin (5 Tiệm)', '["ALL"]'::jsonb, true),
    ('xuanloc', '123', 'branch', 'Xuân Lộc H462', '["xuanloc"]'::jsonb, true),
    ('longkhanh', '123', 'branch', 'Long Khánh H062', '["longkhanh"]'::jsonb, true),
    ('bienhoa', '123', 'branch', 'Biên Hòa H095', '["bienhoa"]'::jsonb, true),
    ('longthanh', '123', 'branch', 'Long Thành H029', '["longthanh"]'::jsonb, true),
    ('leduan', '123', 'branch', 'Lê Duẩn H207', '["leduan"]'::jsonb, true)
ON CONFLICT (username) DO NOTHING;

-- Cấp quyền cho service_role API key truy cập 2 bảng
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON TABLE public.app_users TO service_role;
GRANT ALL ON TABLE public.export_batches TO service_role;
ALTER TABLE public.app_users DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.export_batches DISABLE ROW LEVEL SECURITY;

-- Thêm 3 cột lưu tiền Food / Grab / Khác đã trừ cho mỗi đợt xuất
ALTER TABLE public.export_batches
    ADD COLUMN IF NOT EXISTS deduct_food BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS deduct_grab BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS deduct_other BIGINT NOT NULL DEFAULT 0;
