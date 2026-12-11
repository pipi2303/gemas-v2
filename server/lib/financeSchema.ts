// ============================================================
// FINANCE ADD-ON MODULE — Fase 0: Database Foundation
// ============================================================
// Skema PostgreSQL untuk domain akuntansi Finance Add-on, diadaptasi dari
// spesifikasi "Finance_Addon_PostgreSQL_Schema_v1.0.sql".
//
// Adaptasi terhadap spesifikasi asli (diizinkan oleh dokumen sumber —
// lihat BRD v2 §55 "Final Recommendation": nama tabel/tipe data/constraint
// boleh disesuaikan dengan standar aplikasi existing, prinsip akuntansi
// tidak boleh dihilangkan):
//   • Kolom referensi user Admin System (created_by/updated_by/verified_by/
//     approved_by/posted_by/dst) dan organization_id diubah dari UUID → TEXT,
//     karena GEMAS menyimpan id user sebagai string (mis. "u_pipi"), bukan UUID.
//   • organization_id memakai konstanta single-tenant 'gpib-bahtera-kasih' karena
//     GEMAS belum punya konsep multi-organisasi.
//   • Entity milik Finance sendiri (accounts, budgets, transactions, journals,
//     dst.) tetap UUID sesuai spesifikasi asli — relasi antar tabel finance
//     tidak berubah.
//   • Idempotent: aman dijalankan berulang setiap server start (CREATE TABLE/
//     INDEX IF NOT EXISTS, DO-block untuk enum, CREATE OR REPLACE untuk
//     fungsi/view/trigger).
//
// Prinsip akuntansi yang TETAP dijaga di level database:
//   • debit >= 0, credit >= 0, exactly-one-side per baris transaksi/jurnal.
//   • total_debit = total_credit pada finance.journals (CHECK constraint).
//   • Posted journal tidak boleh dihapus (tidak ada ON DELETE CASCADE ke
//     journals/journal_lines dari sisi manapun; FK selalu RESTRICT).
//   • Voucher number & journal number unique per organization.
// ============================================================

export const FINANCE_SCHEMA_SQL = `
BEGIN;

CREATE SCHEMA IF NOT EXISTS finance;

-- ── ENUM TYPES (idempotent via DO-block) ────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE finance.account_type AS ENUM
    ('ASSET','LIABILITY','FUND_BALANCE','REVENUE','EXPENSE','TRANSFER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE finance.normal_balance AS ENUM ('DEBIT','CREDIT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE finance.period_status AS ENUM
    ('OPEN','SOFT_CLOSED','CLOSED','LOCKED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE finance.budget_status AS ENUM
    ('DRAFT','SUBMITTED','REVIEWED','APPROVED','ACTIVE','REVISED','CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Catatan: REVISION_REQUIRED sengaja BELUM dipakai oleh kode manapun (lihat
-- komentar di server/routes/financeTransaction.ts) — alur REJECTED -> revisi
-- -> DRAFT yang sudah ada sekarang sudah mencakup kasus "kembalikan untuk
-- diperbaiki". Nilai enum ini tetap dipertahankan (bukan dihapus) supaya
-- siap dipakai kalau suatu saat ada keputusan produk yang membedakannya
-- secara jelas dari REJECTED.
DO $$ BEGIN
  CREATE TYPE finance.transaction_status AS ENUM
    ('DRAFT','SUBMITTED','VERIFIED','REJECTED','REVISION_REQUIRED',
     'APPROVED','POSTED','REVERSED','CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE finance.transaction_type AS ENUM
    ('RECEIPT','PAYMENT','CASH_IN','CASH_OUT','BANK_IN','BANK_OUT',
     'TRANSFER','MEMORIAL','ADJUSTMENT','REVERSAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE finance.restriction_type AS ENUM
    ('UNRESTRICTED','RESTRICTED','TEMPORARILY_RESTRICTED','PERMANENTLY_RESTRICTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE finance.fund_type AS ENUM
    ('GENERAL','PROGRAM','SPECIAL','BUILDING','DIAKONIA','SINODAL','OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE finance.donor_type AS ENUM ('INDIVIDUAL','ORGANIZATION','ANONYMOUS');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE finance.reconciliation_status AS ENUM
    ('DRAFT','IN_PROGRESS','COMPLETED','APPROVED','CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE finance.matching_status AS ENUM
    ('MATCHED','PARTIAL','UNMATCHED','ADJUSTMENT','RECONCILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── COMMON TRIGGER FUNCTION ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION finance.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $f$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$f$;

-- ── ACCOUNT GROUPS ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.account_groups (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  code              VARCHAR(20) NOT NULL,
  name              VARCHAR(100) NOT NULL,
  account_type      finance.account_type NOT NULL,
  normal_balance    finance.normal_balance NOT NULL,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  deleted_at        TIMESTAMPTZ,
  CONSTRAINT uq_account_group_code UNIQUE (organization_id, code)
);
CREATE INDEX IF NOT EXISTS idx_account_groups_org_type
  ON finance.account_groups (organization_id, account_type);

-- ── CHART OF ACCOUNTS ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.accounts (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  group_id             UUID NOT NULL REFERENCES finance.account_groups(id) ON DELETE RESTRICT,
  parent_id            UUID REFERENCES finance.accounts(id) ON DELETE RESTRICT,
  code                 VARCHAR(30) NOT NULL,
  name                 VARCHAR(200) NOT NULL,
  account_type         finance.account_type NOT NULL,
  normal_balance       finance.normal_balance NOT NULL,
  level                SMALLINT NOT NULL DEFAULT 1,
  is_postable          BOOLEAN NOT NULL DEFAULT TRUE,
  is_control_account   BOOLEAN NOT NULL DEFAULT FALSE,
  opening_balance      NUMERIC(20,2) NOT NULL DEFAULT 0,
  is_active            BOOLEAN NOT NULL DEFAULT TRUE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by           TEXT NOT NULL,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by           TEXT,
  deleted_at           TIMESTAMPTZ,
  CONSTRAINT uq_account_code UNIQUE (organization_id, code),
  CONSTRAINT ck_account_level CHECK (level >= 1),
  CONSTRAINT ck_account_opening_balance CHECK (opening_balance >= 0),
  CONSTRAINT ck_account_not_self_parent CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX IF NOT EXISTS idx_accounts_org_parent ON finance.accounts (organization_id, parent_id);
CREATE INDEX IF NOT EXISTS idx_accounts_org_type ON finance.accounts (organization_id, account_type);
CREATE INDEX IF NOT EXISTS idx_accounts_org_postable ON finance.accounts (organization_id, is_postable);

-- ── FIELDS (Bidang/Unit) ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.fields (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  parent_id         UUID REFERENCES finance.fields(id) ON DELETE RESTRICT,
  code              VARCHAR(30) NOT NULL,
  name              VARCHAR(150) NOT NULL,
  description       TEXT,
  manager_user_id   TEXT,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  deleted_at        TIMESTAMPTZ,
  CONSTRAINT uq_field_code UNIQUE (organization_id, code),
  CONSTRAINT ck_field_not_self_parent CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX IF NOT EXISTS idx_fields_org_parent ON finance.fields (organization_id, parent_id);
CREATE INDEX IF NOT EXISTS idx_fields_manager ON finance.fields (manager_user_id);

-- ── PROGRAMS ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.programs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  field_id          UUID NOT NULL REFERENCES finance.fields(id) ON DELETE RESTRICT,
  code              VARCHAR(30) NOT NULL,
  name              VARCHAR(200) NOT NULL,
  description       TEXT,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  deleted_at        TIMESTAMPTZ,
  CONSTRAINT uq_program_code UNIQUE (organization_id, field_id, code)
);
CREATE INDEX IF NOT EXISTS idx_programs_field ON finance.programs (field_id);

-- ── ACTIVITIES (Kegiatan) ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.activities (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  program_id        UUID NOT NULL REFERENCES finance.programs(id) ON DELETE RESTRICT,
  code              VARCHAR(30) NOT NULL,
  name              VARCHAR(200) NOT NULL,
  description       TEXT,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  deleted_at        TIMESTAMPTZ,
  CONSTRAINT uq_activity_code UNIQUE (organization_id, program_id, code)
);
CREATE INDEX IF NOT EXISTS idx_activities_program ON finance.activities (program_id);

-- ── FUNDS ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.funds (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  parent_id         UUID REFERENCES finance.funds(id) ON DELETE RESTRICT,
  code              VARCHAR(30) NOT NULL,
  name              VARCHAR(150) NOT NULL,
  fund_type         finance.fund_type NOT NULL,
  restriction_type  finance.restriction_type NOT NULL,
  opening_balance   NUMERIC(20,2) NOT NULL DEFAULT 0,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  deleted_at        TIMESTAMPTZ,
  CONSTRAINT uq_fund_code UNIQUE (organization_id, code),
  CONSTRAINT ck_fund_opening_balance CHECK (opening_balance >= 0),
  CONSTRAINT ck_fund_not_self_parent CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX IF NOT EXISTS idx_funds_org_type ON finance.funds (organization_id, fund_type);

-- ── VENDORS (Pemasok) ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.vendors (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  code                VARCHAR(30) NOT NULL,
  name                VARCHAR(200) NOT NULL,
  contact_person      VARCHAR(150),
  phone               VARCHAR(30),
  email               VARCHAR(150),
  address             TEXT,
  npwp                VARCHAR(30),
  bank_name           VARCHAR(100),
  bank_account_number VARCHAR(50),
  notes               TEXT,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by          TEXT NOT NULL,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by          TEXT,
  deleted_at          TIMESTAMPTZ,
  CONSTRAINT uq_vendor_code UNIQUE (organization_id, code)
);
CREATE INDEX IF NOT EXISTS idx_vendors_org ON finance.vendors (organization_id);

-- ── DONORS (Donatur) ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.donors (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  code              VARCHAR(30) NOT NULL,
  name              VARCHAR(200) NOT NULL,
  donor_type        finance.donor_type NOT NULL DEFAULT 'INDIVIDUAL',
  contact_person    VARCHAR(150),
  phone             VARCHAR(30),
  email             VARCHAR(150),
  address           TEXT,
  notes             TEXT,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  deleted_at        TIMESTAMPTZ,
  CONSTRAINT uq_donor_code UNIQUE (organization_id, code)
);
CREATE INDEX IF NOT EXISTS idx_donors_org ON finance.donors (organization_id);

-- ── COST CENTERS (Pusat Biaya) ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.cost_centers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  parent_id         UUID REFERENCES finance.cost_centers(id) ON DELETE RESTRICT,
  code              VARCHAR(30) NOT NULL,
  name              VARCHAR(150) NOT NULL,
  description       TEXT,
  manager_user_id   TEXT,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  deleted_at        TIMESTAMPTZ,
  CONSTRAINT uq_cost_center_code UNIQUE (organization_id, code),
  CONSTRAINT ck_cost_center_not_self_parent CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE INDEX IF NOT EXISTS idx_cost_centers_org_parent ON finance.cost_centers (organization_id, parent_id);

-- ── FISCAL YEARS ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.fiscal_years (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  code              VARCHAR(20) NOT NULL,
  name              VARCHAR(100) NOT NULL,
  start_date        DATE NOT NULL,
  end_date          DATE NOT NULL,
  status            VARCHAR(20) NOT NULL DEFAULT 'OPEN',
  is_current        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  CONSTRAINT uq_fiscal_year_code UNIQUE (organization_id, code),
  CONSTRAINT ck_fiscal_year_dates CHECK (start_date < end_date)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fiscal_year_current
  ON finance.fiscal_years (organization_id) WHERE is_current = TRUE;

-- ── PERIODS ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.periods (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fiscal_year_id   UUID NOT NULL REFERENCES finance.fiscal_years(id) ON DELETE RESTRICT,
  period_number    SMALLINT NOT NULL,
  code             VARCHAR(20) NOT NULL,
  name             VARCHAR(50) NOT NULL,
  start_date       DATE NOT NULL,
  end_date         DATE NOT NULL,
  quarter          SMALLINT NOT NULL,
  status           finance.period_status NOT NULL DEFAULT 'OPEN',
  closed_at        TIMESTAMPTZ,
  closed_by        TEXT,
  CONSTRAINT uq_period_number UNIQUE (fiscal_year_id, period_number),
  CONSTRAINT uq_period_code UNIQUE (fiscal_year_id, code),
  CONSTRAINT ck_period_number CHECK (period_number BETWEEN 1 AND 12),
  CONSTRAINT ck_period_quarter CHECK (quarter BETWEEN 1 AND 4),
  CONSTRAINT ck_period_dates CHECK (start_date <= end_date)
);
CREATE INDEX IF NOT EXISTS idx_periods_status ON finance.periods (status);

-- ── CASH ACCOUNTS ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.cash_accounts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  account_id        UUID NOT NULL REFERENCES finance.accounts(id) ON DELETE RESTRICT,
  code              VARCHAR(30) NOT NULL,
  name              VARCHAR(150) NOT NULL,
  location          VARCHAR(200),
  opening_balance   NUMERIC(20,2) NOT NULL DEFAULT 0,
  current_balance   NUMERIC(20,2) NOT NULL DEFAULT 0,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  CONSTRAINT uq_cash_account_code UNIQUE (organization_id, code),
  CONSTRAINT ck_cash_balance CHECK (current_balance >= 0)
);
CREATE INDEX IF NOT EXISTS idx_cash_accounts_gl ON finance.cash_accounts (account_id);

-- ── BANK ACCOUNTS ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.bank_accounts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  account_id        UUID NOT NULL REFERENCES finance.accounts(id) ON DELETE RESTRICT,
  bank_name         VARCHAR(100) NOT NULL,
  bank_code         VARCHAR(20),
  account_number    VARCHAR(100) NOT NULL,
  account_name      VARCHAR(200) NOT NULL,
  currency          CHAR(3) NOT NULL DEFAULT 'IDR',
  opening_balance   NUMERIC(20,2) NOT NULL DEFAULT 0,
  current_balance   NUMERIC(20,2) NOT NULL DEFAULT 0,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  CONSTRAINT uq_bank_account_number UNIQUE (organization_id, account_number),
  CONSTRAINT ck_bank_currency CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT ck_bank_balance CHECK (current_balance >= 0)
);
CREATE INDEX IF NOT EXISTS idx_bank_accounts_gl ON finance.bank_accounts (account_id);
CREATE INDEX IF NOT EXISTS idx_bank_accounts_bank ON finance.bank_accounts (organization_id, bank_name);

-- ── VOUCHER TYPES ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.voucher_types (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  code               VARCHAR(20) NOT NULL,
  name               VARCHAR(100) NOT NULL,
  transaction_type   finance.transaction_type NOT NULL,
  prefix             VARCHAR(20) NOT NULL,
  sequence_scope     VARCHAR(30) NOT NULL DEFAULT 'FISCAL_YEAR',
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by         TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by         TEXT,
  CONSTRAINT uq_voucher_type_code UNIQUE (organization_id, code)
);

-- ── VOUCHER SEQUENCES ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.voucher_sequences (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  fiscal_year_id    UUID NOT NULL REFERENCES finance.fiscal_years(id) ON DELETE RESTRICT,
  voucher_type_id   UUID NOT NULL REFERENCES finance.voucher_types(id) ON DELETE RESTRICT,
  current_number    BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT uq_voucher_sequence UNIQUE (organization_id, fiscal_year_id, voucher_type_id),
  CONSTRAINT ck_voucher_sequence_number CHECK (current_number >= 0)
);

-- ── JOURNAL SEQUENCES ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.journal_sequences (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  fiscal_year_id    UUID NOT NULL REFERENCES finance.fiscal_years(id) ON DELETE RESTRICT,
  current_number    BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT uq_journal_sequence UNIQUE (organization_id, fiscal_year_id),
  CONSTRAINT ck_journal_sequence_number CHECK (current_number >= 0)
);

-- ── BUDGETS / RKA ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.budgets (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  fiscal_year_id     UUID NOT NULL REFERENCES finance.fiscal_years(id) ON DELETE RESTRICT,
  version            INTEGER NOT NULL DEFAULT 1,
  code               VARCHAR(50) NOT NULL,
  name               VARCHAR(200) NOT NULL,
  status             finance.budget_status NOT NULL DEFAULT 'DRAFT',
  submitted_at       TIMESTAMPTZ,
  submitted_by       TEXT,
  approved_at        TIMESTAMPTZ,
  approved_by        TEXT,
  revision_reason    TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by         TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by         TEXT,
  CONSTRAINT uq_budget_code UNIQUE (organization_id, code),
  CONSTRAINT uq_budget_version UNIQUE (organization_id, fiscal_year_id, version),
  CONSTRAINT ck_budget_version CHECK (version >= 1)
);
CREATE INDEX IF NOT EXISTS idx_budgets_fiscal_status ON finance.budgets (fiscal_year_id, status);
-- Pengaman lapis kedua di level database terhadap 2 RKA ACTIVE sekaligus untuk
-- 1 Tahun Fiskal (lock baris finance.fiscal_years di PUT /:id/activate adalah
-- pengaman utama; index ini menjaga kalau lock itu sampai terlewati).
CREATE UNIQUE INDEX IF NOT EXISTS uq_budgets_one_active_per_fiscal_year
  ON finance.budgets (organization_id, fiscal_year_id) WHERE status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS finance.budget_lines (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_id          UUID NOT NULL REFERENCES finance.budgets(id) ON DELETE RESTRICT,
  account_id         UUID NOT NULL REFERENCES finance.accounts(id) ON DELETE RESTRICT,
  field_id           UUID REFERENCES finance.fields(id) ON DELETE RESTRICT,
  program_id         UUID REFERENCES finance.programs(id) ON DELETE RESTRICT,
  activity_id        UUID REFERENCES finance.activities(id) ON DELETE RESTRICT,
  fund_id            UUID REFERENCES finance.funds(id) ON DELETE RESTRICT,
  period_id          UUID NOT NULL REFERENCES finance.periods(id) ON DELETE RESTRICT,
  description        TEXT,
  budget_amount      NUMERIC(20,2) NOT NULL DEFAULT 0,
  committed_amount   NUMERIC(20,2) NOT NULL DEFAULT 0,
  actual_amount      NUMERIC(20,2) NOT NULL DEFAULT 0,
  available_amount   NUMERIC(20,2) GENERATED ALWAYS AS
    (budget_amount - committed_amount - actual_amount) STORED,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by         TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by         TEXT,
  CONSTRAINT ck_budget_amount CHECK (budget_amount >= 0),
  CONSTRAINT ck_budget_committed CHECK (committed_amount >= 0),
  CONSTRAINT ck_budget_actual CHECK (actual_amount >= 0)
);
CREATE INDEX IF NOT EXISTS idx_budget_lines_budget ON finance.budget_lines (budget_id);
CREATE INDEX IF NOT EXISTS idx_budget_lines_account_period ON finance.budget_lines (account_id, period_id);
CREATE INDEX IF NOT EXISTS idx_budget_lines_field ON finance.budget_lines (field_id);
CREATE INDEX IF NOT EXISTS idx_budget_lines_program ON finance.budget_lines (program_id);
CREATE INDEX IF NOT EXISTS idx_budget_lines_fund ON finance.budget_lines (fund_id);

-- ── VOUCHERS ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.vouchers (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  fiscal_year_id     UUID NOT NULL REFERENCES finance.fiscal_years(id) ON DELETE RESTRICT,
  period_id          UUID NOT NULL REFERENCES finance.periods(id) ON DELETE RESTRICT,
  voucher_type_id    UUID NOT NULL REFERENCES finance.voucher_types(id) ON DELETE RESTRICT,
  voucher_number     VARCHAR(60) NOT NULL,
  voucher_date       DATE NOT NULL,
  reference_number   VARCHAR(100),
  description        TEXT,
  status             finance.transaction_status NOT NULL DEFAULT 'DRAFT',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by         TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by         TEXT,
  CONSTRAINT uq_voucher_number UNIQUE (organization_id, fiscal_year_id, voucher_number)
);
CREATE INDEX IF NOT EXISTS idx_vouchers_period_date ON finance.vouchers (period_id, voucher_date);

-- ── TRANSACTIONS ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.transactions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  voucher_id         UUID NOT NULL UNIQUE REFERENCES finance.vouchers(id) ON DELETE RESTRICT,
  fiscal_year_id     UUID NOT NULL REFERENCES finance.fiscal_years(id) ON DELETE RESTRICT,
  period_id          UUID NOT NULL REFERENCES finance.periods(id) ON DELETE RESTRICT,
  transaction_type   finance.transaction_type NOT NULL,
  transaction_date   DATE NOT NULL,
  payer_name         VARCHAR(200),
  payee_name         VARCHAR(200),
  description        TEXT NOT NULL,
  reference_number   VARCHAR(100),
  total_debit        NUMERIC(20,2) NOT NULL DEFAULT 0,
  total_credit       NUMERIC(20,2) NOT NULL DEFAULT 0,
  status             finance.transaction_status NOT NULL DEFAULT 'DRAFT',
  submitted_at       TIMESTAMPTZ,
  submitted_by       TEXT,
  verified_at        TIMESTAMPTZ,
  verified_by        TEXT,
  approved_at        TIMESTAMPTZ,
  approved_by        TEXT,
  posted_at          TIMESTAMPTZ,
  posted_by          TEXT,
  rejection_reason   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by         TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by         TEXT,
  CONSTRAINT ck_transaction_totals CHECK (total_debit >= 0 AND total_credit >= 0)
);
CREATE INDEX IF NOT EXISTS idx_transactions_org_date ON finance.transactions (organization_id, transaction_date);
CREATE INDEX IF NOT EXISTS idx_transactions_org_status ON finance.transactions (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_transactions_period_status ON finance.transactions (period_id, status);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON finance.transactions (organization_id, transaction_type);

CREATE TABLE IF NOT EXISTS finance.transaction_lines (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id     UUID NOT NULL REFERENCES finance.transactions(id) ON DELETE CASCADE,
  line_number        INTEGER NOT NULL,
  account_id         UUID NOT NULL REFERENCES finance.accounts(id) ON DELETE RESTRICT,
  field_id           UUID REFERENCES finance.fields(id) ON DELETE RESTRICT,
  program_id         UUID REFERENCES finance.programs(id) ON DELETE RESTRICT,
  activity_id        UUID REFERENCES finance.activities(id) ON DELETE RESTRICT,
  fund_id            UUID REFERENCES finance.funds(id) ON DELETE RESTRICT,
  cash_account_id    UUID REFERENCES finance.cash_accounts(id) ON DELETE RESTRICT,
  bank_account_id    UUID REFERENCES finance.bank_accounts(id) ON DELETE RESTRICT,
  description        TEXT,
  debit              NUMERIC(20,2) NOT NULL DEFAULT 0,
  credit             NUMERIC(20,2) NOT NULL DEFAULT 0,
  budget_line_id     UUID REFERENCES finance.budget_lines(id) ON DELETE RESTRICT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_transaction_line UNIQUE (transaction_id, line_number),
  CONSTRAINT ck_transaction_line_amount CHECK (debit >= 0 AND credit >= 0),
  CONSTRAINT ck_transaction_line_one_side CHECK
    ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE INDEX IF NOT EXISTS idx_transaction_lines_account ON finance.transaction_lines (account_id);
CREATE INDEX IF NOT EXISTS idx_transaction_lines_field ON finance.transaction_lines (field_id);
CREATE INDEX IF NOT EXISTS idx_transaction_lines_program ON finance.transaction_lines (program_id);
CREATE INDEX IF NOT EXISTS idx_transaction_lines_fund ON finance.transaction_lines (fund_id);
CREATE INDEX IF NOT EXISTS idx_transaction_lines_budget ON finance.transaction_lines (budget_line_id);

-- ── JOURNALS ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.journals (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  transaction_id           UUID NOT NULL REFERENCES finance.transactions(id) ON DELETE RESTRICT,
  voucher_id               UUID NOT NULL REFERENCES finance.vouchers(id) ON DELETE RESTRICT,
  fiscal_year_id           UUID NOT NULL REFERENCES finance.fiscal_years(id) ON DELETE RESTRICT,
  period_id                UUID NOT NULL REFERENCES finance.periods(id) ON DELETE RESTRICT,
  journal_number           VARCHAR(60) NOT NULL,
  journal_date             DATE NOT NULL,
  description              TEXT,
  total_debit              NUMERIC(20,2) NOT NULL DEFAULT 0,
  total_credit             NUMERIC(20,2) NOT NULL DEFAULT 0,
  status                   VARCHAR(20) NOT NULL DEFAULT 'POSTED',
  posted_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  posted_by                TEXT NOT NULL,
  reversal_of_journal_id   UUID REFERENCES finance.journals(id) ON DELETE RESTRICT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_journal_number UNIQUE (organization_id, journal_number),
  CONSTRAINT ck_journal_totals CHECK (total_debit = total_credit)
);
CREATE INDEX IF NOT EXISTS idx_journals_org_date ON finance.journals (organization_id, journal_date);
CREATE INDEX IF NOT EXISTS idx_journals_period ON finance.journals (period_id);
-- Migrasi untuk instalasi lama: konstrain UNIQUE polos di transaction_id (dari versi
-- schema sebelumnya) membuat /:id/reverse SELALU gagal dengan duplicate-key, karena
-- jurnal pembalik sengaja memakai transaction_id yang SAMA dengan jurnal asal. Diganti
-- dengan unique index parsial: hanya jurnal ASLI (reversal_of_journal_id IS NULL) yang
-- wajib unik per transaksi, jurnal pembalik (reversal_of_journal_id IS NOT NULL)
-- dikecualikan.
ALTER TABLE finance.journals DROP CONSTRAINT IF EXISTS journals_transaction_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_journal_transaction_original
  ON finance.journals (transaction_id) WHERE reversal_of_journal_id IS NULL;

CREATE TABLE IF NOT EXISTS finance.journal_lines (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_id     UUID NOT NULL REFERENCES finance.journals(id) ON DELETE RESTRICT,
  line_number    INTEGER NOT NULL,
  account_id     UUID NOT NULL REFERENCES finance.accounts(id) ON DELETE RESTRICT,
  field_id       UUID REFERENCES finance.fields(id) ON DELETE RESTRICT,
  program_id     UUID REFERENCES finance.programs(id) ON DELETE RESTRICT,
  activity_id    UUID REFERENCES finance.activities(id) ON DELETE RESTRICT,
  fund_id        UUID REFERENCES finance.funds(id) ON DELETE RESTRICT,
  debit          NUMERIC(20,2) NOT NULL DEFAULT 0,
  credit         NUMERIC(20,2) NOT NULL DEFAULT 0,
  description    TEXT,
  CONSTRAINT uq_journal_line UNIQUE (journal_id, line_number),
  CONSTRAINT ck_journal_line_amount CHECK (debit >= 0 AND credit >= 0),
  CONSTRAINT ck_journal_line_one_side CHECK
    ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON finance.journal_lines (account_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_field ON finance.journal_lines (field_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_program ON finance.journal_lines (program_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_fund ON finance.journal_lines (fund_id);

-- ── DIMENSI TAMBAHAN: Vendor/Donatur di header transaksi, Pusat Biaya di baris ──
-- Ditambahkan lewat ALTER TABLE (bukan ikut di definisi CREATE TABLE di atas)
-- karena finance.transactions/transaction_lines/journal_lines sudah live di
-- database produksi sebelum fitur ini dibuat — CREATE TABLE IF NOT EXISTS
-- tidak menambah kolom baru ke tabel yang sudah ada, jadi harus ALTER TABLE
-- ADD COLUMN IF NOT EXISTS supaya aman dijalankan berulang di database yang
-- sudah maupun belum punya kolom ini.
ALTER TABLE finance.transactions
  ADD COLUMN IF NOT EXISTS vendor_id UUID REFERENCES finance.vendors(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS donor_id  UUID REFERENCES finance.donors(id)  ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_transactions_vendor ON finance.transactions (vendor_id);
CREATE INDEX IF NOT EXISTS idx_transactions_donor ON finance.transactions (donor_id);

ALTER TABLE finance.transaction_lines
  ADD COLUMN IF NOT EXISTS cost_center_id UUID REFERENCES finance.cost_centers(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_transaction_lines_cost_center ON finance.transaction_lines (cost_center_id);

-- ── APPROVAL BISA AKTIF/NONAKTIF PER JENIS VOUCHER ────────────────────────────
-- Ditambahkan lewat ALTER TABLE (bukan ikut CREATE TABLE voucher_types di atas)
-- dengan alasan yang sama seperti blok ALTER TABLE lain di file ini: tabel ini
-- sudah live di database produksi. Default TRUE supaya seluruh jenis voucher
-- yang sudah ada tetap wajib melalui alur approval berjenjang seperti
-- sebelumnya -- perilaku lama tidak berubah sampai Admin/Majelis secara
-- eksplisit menonaktifkannya untuk jenis voucher tertentu di Master Data
-- Finance. Saat requires_approval = FALSE, endpoint PUT /transactions/:id/submit
-- (lihat financeTransaction.ts) langsung memposting transaksi ke General Ledger
-- dalam satu langkah -- TANPA tahap verifikasi/persetujuan terpisah, dan TANPA
-- pengecekan segregation-of-duties (konsekuensi yang disengaja, bukan bug:
-- jenis voucher yang dianggap berisiko rendah tidak lagi butuh 4-mata).
ALTER TABLE finance.voucher_types
  ADD COLUMN IF NOT EXISTS requires_approval BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE finance.journal_lines
  ADD COLUMN IF NOT EXISTS cost_center_id UUID REFERENCES finance.cost_centers(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_journal_lines_cost_center ON finance.journal_lines (cost_center_id);

-- ── BANK STATEMENTS ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.bank_statements (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  bank_account_id    UUID NOT NULL REFERENCES finance.bank_accounts(id) ON DELETE RESTRICT,
  statement_number   VARCHAR(100),
  statement_date     DATE NOT NULL,
  opening_balance    NUMERIC(20,2) NOT NULL,
  closing_balance    NUMERIC(20,2) NOT NULL,
  source_type        VARCHAR(20) NOT NULL DEFAULT 'MANUAL',
  file_id            TEXT,
  imported_at        TIMESTAMPTZ,
  imported_by        TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bank_statements_account_date ON finance.bank_statements (bank_account_id, statement_date);

CREATE TABLE IF NOT EXISTS finance.bank_statement_lines (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id       UUID NOT NULL REFERENCES finance.bank_statements(id) ON DELETE CASCADE,
  line_number        INTEGER NOT NULL,
  transaction_date   DATE NOT NULL,
  value_date         DATE,
  reference_number   VARCHAR(200),
  description        TEXT,
  debit              NUMERIC(20,2) NOT NULL DEFAULT 0,
  credit             NUMERIC(20,2) NOT NULL DEFAULT 0,
  balance            NUMERIC(20,2),
  matching_status    finance.matching_status NOT NULL DEFAULT 'UNMATCHED',
  external_hash      VARCHAR(128),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_bank_statement_line UNIQUE (statement_id, line_number),
  CONSTRAINT ck_statement_line_amount CHECK (debit >= 0 AND credit >= 0),
  CONSTRAINT ck_statement_line_one_side CHECK
    ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_statement_external_hash
  ON finance.bank_statement_lines (statement_id, external_hash) WHERE external_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bank_statement_lines_matching ON finance.bank_statement_lines (statement_id, matching_status);

-- Tautan transaksi penyesuaian rekonsiliasi -> baris rekening koran asalnya, supaya
-- create-adjustment tidak membuat voucher ganda untuk baris yang sama (klik ganda / retry).
ALTER TABLE finance.transactions
  ADD COLUMN IF NOT EXISTS source_statement_line_id UUID REFERENCES finance.bank_statement_lines(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_transactions_source_statement_line ON finance.transactions (source_statement_line_id) WHERE source_statement_line_id IS NOT NULL;

-- ── RECONCILIATION ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.reconciliations (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  bank_account_id    UUID NOT NULL REFERENCES finance.bank_accounts(id) ON DELETE RESTRICT,
  period_id          UUID NOT NULL REFERENCES finance.periods(id) ON DELETE RESTRICT,
  statement_id       UUID REFERENCES finance.bank_statements(id) ON DELETE RESTRICT,
  system_balance     NUMERIC(20,2) NOT NULL,
  bank_balance       NUMERIC(20,2) NOT NULL,
  difference         NUMERIC(20,2) NOT NULL,
  status             finance.reconciliation_status NOT NULL DEFAULT 'DRAFT',
  completed_at       TIMESTAMPTZ,
  completed_by       TEXT,
  approved_at        TIMESTAMPTZ,
  approved_by        TEXT,
  notes              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by         TEXT NOT NULL,
  CONSTRAINT ck_reconciliation_difference CHECK (difference = bank_balance - system_balance)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_reconciliation_period
  ON finance.reconciliations (bank_account_id, period_id) WHERE status <> 'CANCELLED';

CREATE TABLE IF NOT EXISTS finance.reconciliation_matches (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_id    UUID NOT NULL REFERENCES finance.reconciliations(id) ON DELETE CASCADE,
  statement_line_id    UUID NOT NULL REFERENCES finance.bank_statement_lines(id) ON DELETE RESTRICT,
  transaction_id       UUID REFERENCES finance.transactions(id) ON DELETE RESTRICT,
  journal_id           UUID REFERENCES finance.journals(id) ON DELETE RESTRICT,
  matched_amount       NUMERIC(20,2) NOT NULL,
  match_type           VARCHAR(20) NOT NULL,
  confidence_score     NUMERIC(5,2),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by           TEXT NOT NULL,
  CONSTRAINT ck_match_amount CHECK (matched_amount > 0),
  CONSTRAINT ck_match_confidence CHECK (confidence_score IS NULL OR confidence_score BETWEEN 0 AND 100)
);
CREATE INDEX IF NOT EXISTS idx_recon_matches_statement ON finance.reconciliation_matches (statement_line_id);
CREATE INDEX IF NOT EXISTS idx_recon_matches_transaction ON finance.reconciliation_matches (transaction_id);
-- Pengaman lapis kedua di level database supaya 1 transaksi tidak pernah bisa
-- tercocok lebih dari sekali (mis. lewat 2 sesi rekonsiliasi berbeda yang
-- berjalan bersamaan) -- pengecekan "sudah dicocokkan?" di rute POST /matches
-- & /auto-match hanya snapshot read, bukan lock lintas-sesi. NULL (baris
-- penyesuaian tanpa transaksi GL) tetap boleh berulang seperti biasa --
-- Postgres tidak menganggap NULL "sama" pada unique index biasa.
--
-- Fase B (pencocokan sebagian/split) SENGAJA MELEPAS keunikan ini: 1
-- transaksi sekarang boleh muncul di lebih dari 1 baris reconciliation_matches
-- kalau dicocokkan sebagian ke beberapa baris rekening koran. Invariant "tidak
-- boleh over-allocated melebihi total transaksi" sekarang dijaga di kode
-- (financeReconciliation.ts: lock baris transaksi + jumlahkan matched_amount
-- sebelum insert), bukan lagi lewat constraint database. DROP eksplisit di
-- sini diperlukan karena index ini kadung dibuat di database yang sudah
-- berjalan sebelum Fase B (CREATE UNIQUE INDEX IF NOT EXISTS saja tidak akan
-- menghapusnya lagi).
DROP INDEX IF EXISTS finance.uq_recon_matches_transaction;

-- ── PERIOD CLOSING ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS finance.period_closings (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id          UUID NOT NULL UNIQUE REFERENCES finance.periods(id) ON DELETE RESTRICT,
  checklist_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
  unresolved_count   INTEGER NOT NULL DEFAULT 0,
  status             VARCHAR(20) NOT NULL DEFAULT 'OPEN',
  closed_at          TIMESTAMPTZ,
  closed_by          TEXT,
  reopened_at        TIMESTAMPTZ,
  reopened_by        TEXT,
  reopen_reason      TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ck_closing_unresolved CHECK (unresolved_count >= 0)
);

-- ── UPDATED_AT TRIGGERS (idempotent via CREATE OR REPLACE TRIGGER, PG14+) ────
CREATE OR REPLACE TRIGGER trg_account_groups_updated
  BEFORE UPDATE ON finance.account_groups FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_accounts_updated
  BEFORE UPDATE ON finance.accounts FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_fields_updated
  BEFORE UPDATE ON finance.fields FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_programs_updated
  BEFORE UPDATE ON finance.programs FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_activities_updated
  BEFORE UPDATE ON finance.activities FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_funds_updated
  BEFORE UPDATE ON finance.funds FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_fiscal_years_updated
  BEFORE UPDATE ON finance.fiscal_years FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_cash_accounts_updated
  BEFORE UPDATE ON finance.cash_accounts FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_bank_accounts_updated
  BEFORE UPDATE ON finance.bank_accounts FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_budgets_updated
  BEFORE UPDATE ON finance.budgets FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_transactions_updated
  BEFORE UPDATE ON finance.transactions FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_vendors_updated
  BEFORE UPDATE ON finance.vendors FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_donors_updated
  BEFORE UPDATE ON finance.donors FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();
CREATE OR REPLACE TRIGGER trg_cost_centers_updated
  BEFORE UPDATE ON finance.cost_centers FOR EACH ROW EXECUTE FUNCTION finance.set_updated_at();

-- ── ACCOUNTING VALIDATION FUNCTIONS ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION finance.validate_transaction_balance(p_transaction_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql AS $f$
DECLARE v_debit NUMERIC(20,2); v_credit NUMERIC(20,2);
BEGIN
  SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0)
    INTO v_debit, v_credit
    FROM finance.transaction_lines WHERE transaction_id = p_transaction_id;
  RETURN v_debit = v_credit AND v_debit > 0;
END;
$f$;

CREATE OR REPLACE FUNCTION finance.validate_journal_balance(p_journal_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql AS $f$
DECLARE v_debit NUMERIC(20,2); v_credit NUMERIC(20,2);
BEGIN
  SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0)
    INTO v_debit, v_credit
    FROM finance.journal_lines WHERE journal_id = p_journal_id;
  RETURN v_debit = v_credit AND v_debit > 0;
END;
$f$;

-- ── REPORTING VIEWS ───────────────────────────────────────────────────────────
-- PENTING -- baca sebelum mengubah SELECT list view ini lagi:
-- PostgreSQL MELARANG CREATE OR REPLACE VIEW mengubah urutan ATAU nama kolom
-- yang SUDAH ADA (cuma boleh MENAMBAH kolom baru di PALING AKHIR daftar).
-- Versi Sept 2026 sebelumnya (commit 9220021) melanggar ini: menyisipkan
-- kolom baru di TENGAH urutan lama & mengganti nama kolom terakhir dari
-- "description" jadi "line_description" -- di production, CREATE OR REPLACE
-- VIEW ini gagal diam-diam (ditangkap try/catch generik di db.ts, cuma
-- ter-log sebagai warning), view LAMA tetap terpakai, lalu GET /gl/entries
-- (financeLedger.ts) coba SELECT kolom2 baru yang belum ada di view
-- sungguhan -> Postgres error "column does not exist" -> 500 -> muncul ke
-- user sebagai toast "[object Object]" (lihat juga fix di apiClient.ts utk
-- bug kedua ini). Diperbaiki (2026-10-02): 22 kolom pertama di bawah
-- PERSIS sama urutan & nama dengan versi ASLI (commit fc9840c) -- termasuk
-- kolom terakhir TETAP bernama "description" (bukan "line_description"),
-- konsumen (financeLedger.ts) yang memberi alias "line_description" lewat
-- SELECT-nya sendiri. Kolom BARU (journal_description, reversal_of_journal_id,
-- transaction_id, voucher_number, line_number, normal_balance) SEMUA
-- ditambahkan di AKHIR saja, supaya migrasi ini valid dijalankan di atas
-- view lama yang sudah ada di production.
CREATE OR REPLACE VIEW finance.v_general_ledger AS
SELECT
  j.organization_id, j.id AS journal_id, j.journal_number, j.journal_date,
  j.period_id, j.fiscal_year_id,
  jl.id AS journal_line_id, jl.account_id, a.code AS account_code, a.name AS account_name,
  jl.field_id, f.code AS field_code, f.name AS field_name,
  jl.program_id, p.code AS program_code, p.name AS program_name,
  jl.fund_id, fu.code AS fund_code, fu.name AS fund_name,
  jl.debit, jl.credit, jl.description,
  -- Kolom baru (Sept 2026) -- HANYA ditambah di sini, di akhir, jangan
  -- pernah disisipkan ke atas / mengubah nama 22 kolom di atas lagi.
  j.description AS journal_description, j.reversal_of_journal_id,
  j.transaction_id, v.voucher_number, jl.line_number, a.normal_balance
FROM finance.journals j
JOIN finance.journal_lines jl ON jl.journal_id = j.id
JOIN finance.accounts a ON a.id = jl.account_id
JOIN finance.vouchers v ON v.id = j.voucher_id
LEFT JOIN finance.fields f ON f.id = jl.field_id
LEFT JOIN finance.programs p ON p.id = jl.program_id
LEFT JOIN finance.funds fu ON fu.id = jl.fund_id
WHERE j.status = 'POSTED';

-- 2026-10-02 (dead-code cleanup, lihat audit "apalagi yang kurang"):
-- view ini TERKONFIRMASI 0 pemakai (grep ke semua server/routes/*.ts nihil)
-- -- GET /reports/budget-realization (financeReports.ts) SENGAJA menghitung
-- langsung dari finance.transaction_lines, bukan dari view ini (lihat
-- komentar di kepala financeReports.ts: konsisten dgn pola Trial Balance di
-- financeLedger.ts, dan supaya tidak bergantung pada satu titik sinkronisasi
-- cache yang bisa tertinggal). Di-drop daripada dibiarkan jadi skema mati --
-- DROP VIEW IF EXISTS aman dijalankan ulang (idempotent) & tidak ada view/
-- fungsi lain yang bergantung padanya.
DROP VIEW IF EXISTS finance.v_budget_vs_actual;

-- ── OFFERING DEPOSIT MAP (dipakai fitur "Setor ke Buku Besar") ────────────────
-- Memetakan kategori persembahan (Mingguan/Syukur/dst, ditambah 2 kunci
-- khusus CASH_DEBIT/BANK_DEBIT untuk sisi debit Kas/Bank) ke akun GL/dana/kas
-- Finance Add-on LEWAT REFERENSI ID, bukan kode akun (finance.accounts.code
-- bisa diubah kapan saja lewat Master Data > Akun) -- supaya bendahara boleh
-- mengganti nama/kode akun tanpa merusak fitur setoran ini. Baris seed awal
-- (lihat FINANCE_SEED_SQL di bawah) diisi dengan resolve kode->ID SEKALI saat
-- database pertama kali disiapkan; sesudah itu yang dipakai selalu ID-nya.
CREATE TABLE IF NOT EXISTS finance.offering_deposit_map (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  map_key           VARCHAR(40) NOT NULL,
  account_id        UUID REFERENCES finance.accounts(id) ON DELETE SET NULL,
  fund_id           UUID REFERENCES finance.funds(id) ON DELETE SET NULL,
  cash_account_id   UUID REFERENCES finance.cash_accounts(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  CONSTRAINT uq_offering_deposit_map_key UNIQUE (organization_id, map_key)
);

-- ── BANK ADJUSTMENT MAP (dipakai fitur "Buat Jurnal Penyesuaian" di Rekonsiliasi
-- Bank) ──────────────────────────────────────────────────────────────────────
-- Sama polanya dengan finance.offering_deposit_map di atas: memetakan "alasan"
-- penyesuaian (BANK_ADMIN_FEE, BANK_INTEREST_INCOME, BANK_TAX_WITHHOLDING, dst)
-- ke akun GL/dana lewat REFERENSI ID, bukan kode akun. account_id BOLEH NULL
-- (alasan tersedia di dropdown tapi belum dikonfigurasi -- endpoint pemakainya
-- akan menolak dgn pesan jelas "belum dipetakan" alih-alih memakai akun yang
-- salah). Dikonfigurasi lewat Master Data > Peta Penyesuaian Bank.
CREATE TABLE IF NOT EXISTS finance.bank_adjustment_map (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  map_key           VARCHAR(40) NOT NULL,
  account_id        UUID REFERENCES finance.accounts(id) ON DELETE SET NULL,
  fund_id           UUID REFERENCES finance.funds(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  CONSTRAINT uq_bank_adjustment_map_key UNIQUE (organization_id, map_key)
);


-- ── INTEGRASI AKUNTANSI ASET (server/lib/financeAssetIntegration.ts) ────────
-- Menautkan modul Manajemen Aset (ChurchAsset, koleksi generik churchAssets)
-- ke Finance Add-on TANPA menyentuh Kas/Bank sama sekali (lihat catatan
-- panjang soal bug double-counting yang pernah terjadi di sistem lama, di
-- AssetManagement.tsx baris ~408-417). Setiap AssetCategory (src/app/types/
-- index.ts) punya 3 akun lewat map_key ASSET_<KATEGORI>/ACCUM_DEP_<KATEGORI>/
-- EXPENSE_<KATEGORI>, plus 1 akun bersama EQUITY_CREDIT ("Investasi dalam
-- Aset Tetap") yang jadi sisi Kredit untuk SEMUA jurnal kapitalisasi, apa pun
-- acquisitionMethod-nya -- keputusan desain disengaja supaya jurnal
-- kapitalisasi otomatis ini TIDAK PERNAH berisiko dobel-hitung dengan
-- voucher kas manual yang mungkin dibuat bendahara terpisah untuk pembelian
-- yang sama. map_key DEFAULT_FUND (account_id NULL, fund_id terisi) dipakai
-- sebagai dana default. account_id/fund_id sengaja ON DELETE SET NULL --
-- pola yang sama seperti finance.offering_deposit_map/bank_adjustment_map.
CREATE TABLE IF NOT EXISTS finance.asset_accounting_map (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  map_key           VARCHAR(60) NOT NULL,
  account_id        UUID REFERENCES finance.accounts(id) ON DELETE SET NULL,
  fund_id           UUID REFERENCES finance.funds(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  CONSTRAINT uq_asset_accounting_map_key UNIQUE (organization_id, map_key)
);

-- Log idempoten jurnal KAPITALISASI (1x per aset) -- asset_id merujuk ke id
-- ChurchAsset di koleksi generik churchAssets (BUKAN foreign key -- lintas
-- penyimpanan, sama seperti pola qris_code_categories.category di bawah).
CREATE TABLE IF NOT EXISTS finance.asset_capitalization_log (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  asset_id          TEXT NOT NULL,
  transaction_id    UUID REFERENCES finance.transactions(id) ON DELETE SET NULL,
  journal_id        UUID REFERENCES finance.journals(id) ON DELETE SET NULL,
  amount            NUMERIC(20,2) NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_asset_capitalization_log UNIQUE (organization_id, asset_id)
);

-- Log idempoten jurnal PENYUSUTAN BULANAN -- satu baris per aset per
-- bulan-tahun (period_year_month, format 'YYYY-MM') supaya cron penyusutan
-- (server/lib/assetDepreciationJob.ts, dijadwalkan di server/index.ts) tidak
-- pernah posting dobel untuk bulan yang sama walau dijalankan berkali-kali
-- (idempotent by design, sama seperti pola offerings.depositedTransactionId).
CREATE TABLE IF NOT EXISTS finance.asset_depreciation_log (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  asset_id            TEXT NOT NULL,
  period_year_month   VARCHAR(7) NOT NULL,
  transaction_id      UUID REFERENCES finance.transactions(id) ON DELETE SET NULL,
  journal_id          UUID REFERENCES finance.journals(id) ON DELETE SET NULL,
  amount              NUMERIC(20,2) NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_asset_depreciation_log UNIQUE (organization_id, asset_id, period_year_month)
);

-- Log idempoten jurnal PELEPASAN aset (Okt 2026): satu baris per aset yang
-- dihapus dari Manajemen Aset setelah pernah dikapitalisasi. Jurnal pelepasan
-- membalik kapitalisasi (Debit Akumulasi Penyusutan + Debit Investasi dalam
-- Aset Tetap sebesar nilai buku, Kredit Aset Tetap sebesar nilai perolehan).
CREATE TABLE IF NOT EXISTS finance.asset_disposal_log (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  asset_id          TEXT NOT NULL,
  transaction_id    UUID REFERENCES finance.transactions(id) ON DELETE SET NULL,
  journal_id        UUID REFERENCES finance.journals(id) ON DELETE SET NULL,
  cost              NUMERIC(20,2) NOT NULL,
  accumulated       NUMERIC(20,2) NOT NULL,
  net_book_value    NUMERIC(20,2) NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_asset_disposal_log UNIQUE (organization_id, asset_id)
);

-- Pengaturan mode integrasi aset (Okt 2026): satu baris per organisasi.
--   JOURNALED = kapitalisasi + penyusutan bulanan dijurnal otomatis ke buku
--               besar Finance (perilaku sebelum ada pengaturan ini).
--   SEPARATE  = Manajemen Aset berdiri sendiri, tidak ada jurnal baru.
-- Tidak ada baris seed: baris yang belum ada diperlakukan JOURNALED oleh kode
-- (lihat getAssetAccountingMode di server/lib/financeAssetIntegration.ts),
-- jadi database lama tidak berubah perilakunya sampai ada yang menyimpan.
CREATE TABLE IF NOT EXISTS finance.asset_accounting_settings (
  organization_id   TEXT PRIMARY KEY DEFAULT 'gpib-bahtera-kasih',
  mode              VARCHAR(12) NOT NULL DEFAULT 'JOURNALED',
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT,
  CONSTRAINT ck_asset_accounting_mode CHECK (mode IN ('JOURNALED','SEPARATE'))
);


-- ── QRIS CODES (Data QRIS) ────────────────────────────────────────────────────
-- Menyimpan gambar kode QRIS statis yang dipakai aplikasi (ditampilkan ke
-- jemaat di Persembahan Digital & E-Warta supaya bisa discan) -- BUKAN
-- integrasi payment gateway (tidak ada generate QR dinamis/webhook). Boleh
-- lebih dari satu kode sekaligus (per kategori persembahan, per rekening,
-- atau per event/musim seperti Natal/Paskah -- lihat qris_code_categories
-- untuk relasi many-to-many ke kategori). is_active dipakai sebagai
-- soft-delete (bukan DELETE fisik) karena record persembahan bisa
-- menyimpan qrisCodeId yang mereferensikan baris ini (lihat
-- server/routes/data.ts, collection 'offerings') -- kode yang sudah pernah
-- dipakai tidak boleh hilang total dari database supaya riwayat transaksi
-- lama tetap bisa ditelusuri ke kode yang dipakai saat itu (nama kode juga
-- disalin sebagai snapshot ke record offering itu sendiri, jadi tampilan
-- riwayat tidak bergantung pada baris ini tetap ada). is_displayed terpisah
-- dari is_active: is_active soal boleh/tidak dipakai mencatat transaksi baru,
-- is_displayed soal tampil/tidak di kanal publik (Persembahan Digital,
-- E-Warta) -- kode boleh nonaktif ditampilkan tapi tetap aktif dipakai untuk
-- pencatatan internal, atau sebaliknya.
CREATE TABLE IF NOT EXISTS finance.qris_codes (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL DEFAULT 'gpib-bahtera-kasih',
  label             VARCHAR(120) NOT NULL,
  image_data        TEXT NOT NULL,
  mime_type         VARCHAR(40) NOT NULL,
  bank_account_id   UUID REFERENCES finance.bank_accounts(id) ON DELETE SET NULL,
  cash_account_id   UUID REFERENCES finance.cash_accounts(id) ON DELETE SET NULL,
  event_tag         VARCHAR(120),
  is_displayed      BOOLEAN NOT NULL DEFAULT TRUE,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order        INT NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by        TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by        TEXT
);

-- Relasi many-to-many kode QRIS <-> kategori persembahan. category teks
-- biasa (cocok dengan nilai jenis_persembahan), BUKAN foreign key -- alasan
-- & risikonya sama seperti finance.offering_deposit_map.map_key (lihat
-- catatan di tabel itu di atas): pendekatan ringan yang disengaja, ditutup
-- sebagian lewat guard pemakaian di endpoint jenis_persembahan
-- (server/routes/data.ts), bukan lewat foreign key.
CREATE TABLE IF NOT EXISTS finance.qris_code_categories (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  qris_code_id  UUID NOT NULL REFERENCES finance.qris_codes(id) ON DELETE CASCADE,
  category      VARCHAR(60) NOT NULL,
  CONSTRAINT uq_qris_code_category UNIQUE (qris_code_id, category)
);

-- ── TRANSAKSI OTOMATIS DARI MODUL LAIN (server/lib/financeAutoLedger.ts) ─────
-- source_key menandai transaksi DRAFT yang dibuat & dikelola sistem dari modul
-- sumber: 'offering:<tanggal>:<CASH|BANK:...>' (Persembahan Digital, satu draft
-- per tanggal per kas/rekening) dan 'aid:<id>' (Distribusi Bantuan diakonia).
-- Baris transaksi berlabel source_key dibangun ulang otomatis dari data sumbernya,
-- jadi tidak boleh diedit manual lewat endpoint baris transaksi selama masih Draft.
ALTER TABLE finance.transactions ADD COLUMN IF NOT EXISTS source_key VARCHAR(160);
CREATE INDEX IF NOT EXISTS idx_transactions_source_key_draft
  ON finance.transactions (organization_id, source_key) WHERE status = 'DRAFT';

COMMIT;
`;

// ── SEED DATA (idempotent, ON CONFLICT DO NOTHING) ───────────────────────────
// Default account groups (satu per account_type), jenis voucher standar
// (BKM/BKK/BBM/BBK/BM/BT), Chart of Accounts minimal (Kas/Bank + 6 akun
// Penerimaan Persembahan), 3 kelompok dana (Dana Umum/Pembangunan/Diakonia),
// 1 kas tunai jemaat, dan Tahun Anggaran berjalan + 12 periode bulanan —
// supaya Master Data Finance sudah siap pakai sejak modul pertama kali aktif,
// termasuk untuk fitur "Setor ke Buku Besar" (deposit Persembahan/QRIS).
export const FINANCE_SEED_SQL = `
INSERT INTO finance.account_groups (organization_id, code, name, account_type, normal_balance, sort_order, created_by)
VALUES
  ('gpib-bahtera-kasih', 'AST', 'Aset',              'ASSET',        'DEBIT',  1, 'system'),
  ('gpib-bahtera-kasih', 'LIB', 'Kewajiban',         'LIABILITY',    'CREDIT', 2, 'system'),
  ('gpib-bahtera-kasih', 'FBL', 'Saldo Dana',        'FUND_BALANCE', 'CREDIT', 3, 'system'),
  ('gpib-bahtera-kasih', 'REV', 'Penerimaan',        'REVENUE',      'CREDIT', 4, 'system'),
  ('gpib-bahtera-kasih', 'EXP', 'Pengeluaran',       'EXPENSE',      'DEBIT',  5, 'system'),
  ('gpib-bahtera-kasih', 'TRF', 'Mutasi/Transfer',   'TRANSFER',     'DEBIT',  6, 'system')
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO finance.voucher_types (organization_id, code, name, transaction_type, prefix, created_by)
VALUES
  ('gpib-bahtera-kasih', 'BKM', 'Bukti Kas Masuk',   'CASH_IN',   'BKM', 'system'),
  ('gpib-bahtera-kasih', 'BKK', 'Bukti Kas Keluar',  'CASH_OUT',  'BKK', 'system'),
  ('gpib-bahtera-kasih', 'BBM', 'Bukti Bank Masuk',  'BANK_IN',   'BBM', 'system'),
  ('gpib-bahtera-kasih', 'BBK', 'Bukti Bank Keluar', 'BANK_OUT',  'BBK', 'system'),
  ('gpib-bahtera-kasih', 'BM',  'Bukti Memorial',    'MEMORIAL',  'BM',  'system'),
  ('gpib-bahtera-kasih', 'BT',  'Bukti Transfer',    'TRANSFER',  'BT',  'system')
ON CONFLICT (organization_id, code) DO NOTHING;

-- Chart of Accounts default: 2 akun ASET (kas tunai + bank jemaat) dan 6 akun
-- PENERIMAAN (satu per kategori persembahan yang sudah dipakai modul
-- Persembahan/QRIS), supaya modul Finance Add-on punya akun rujukan siap
-- pakai sejak awal, termasuk untuk fitur "Setor ke Buku Besar" berikutnya.
INSERT INTO finance.accounts (organization_id, group_id, code, name, account_type, normal_balance, level, is_postable, created_by)
SELECT 'gpib-bahtera-kasih', (SELECT id FROM finance.account_groups WHERE organization_id = 'gpib-bahtera-kasih' AND code = 'AST'),
       x.code, x.name, 'ASSET', 'DEBIT', 1, TRUE, 'system'
FROM (VALUES
  ('1101', 'Kas Tunai Jemaat'),
  ('1102', 'Bank Jemaat')
) AS x(code, name)
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO finance.accounts (organization_id, group_id, code, name, account_type, normal_balance, level, is_postable, created_by)
SELECT 'gpib-bahtera-kasih', (SELECT id FROM finance.account_groups WHERE organization_id = 'gpib-bahtera-kasih' AND code = 'REV'),
       x.code, x.name, 'REVENUE', 'CREDIT', 1, TRUE, 'system'
FROM (VALUES
  ('4101', 'Persembahan Mingguan'),
  ('4102', 'Persembahan Syukur'),
  ('4103', 'Persembahan Persepuluhan'),
  ('4104', 'Persembahan Pembangunan'),
  ('4105', 'Persembahan Diakonia'),
  ('4106', 'Persembahan Lainnya')
) AS x(code, name)
ON CONFLICT (organization_id, code) DO NOTHING;

-- Kelompok dana (fund accounting) default, selaras dengan kategori persembahan di atas.
INSERT INTO finance.funds (organization_id, code, name, fund_type, restriction_type, created_by)
VALUES
  ('gpib-bahtera-kasih', 'DU', 'Dana Umum',        'GENERAL',  'UNRESTRICTED',           'system'),
  ('gpib-bahtera-kasih', 'DP', 'Dana Pembangunan', 'BUILDING', 'TEMPORARILY_RESTRICTED', 'system'),
  ('gpib-bahtera-kasih', 'DD', 'Dana Diakonia',    'DIAKONIA', 'TEMPORARILY_RESTRICTED', 'system')
ON CONFLICT (organization_id, code) DO NOTHING;

-- Kas tunai jemaat, ditautkan ke akun GL 1101 di atas. Rekening bank sengaja
-- TIDAK di-seed di sini karena nomor rekening riil jemaat harus diisi manual
-- oleh bendahara lewat Master Data > Rekening Bank (akun GL 1102 sudah tersedia).
INSERT INTO finance.cash_accounts (organization_id, account_id, code, name, opening_balance, current_balance, created_by)
SELECT 'gpib-bahtera-kasih', a.id, 'KAS-01', 'Kas Tunai Jemaat', 0, 0, 'system'
FROM finance.accounts a
WHERE a.organization_id = 'gpib-bahtera-kasih' AND a.code = '1101'
ON CONFLICT (organization_id, code) DO NOTHING;

-- Tahun Anggaran berjalan + 12 periode bulanan. is_current hanya diset TRUE
-- kalau belum ada tahun anggaran lain yang sedang aktif, supaya seed ini aman
-- dijalankan ulang di database yang sudah punya data (menjaga partial unique
-- index uq_fiscal_year_current agar startup tidak pernah gagal).
INSERT INTO finance.fiscal_years (organization_id, code, name, start_date, end_date, status, is_current, created_by)
SELECT 'gpib-bahtera-kasih', '2026', 'Tahun Anggaran 2026', '2026-01-01', '2026-12-31', 'OPEN',
       NOT EXISTS (
         SELECT 1 FROM finance.fiscal_years WHERE organization_id = 'gpib-bahtera-kasih' AND is_current = TRUE
       ),
       'system'
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO finance.periods (fiscal_year_id, period_number, code, name, start_date, end_date, quarter, status)
SELECT
  fy.id,
  gs.m + 1,
  fy.code || '-P' || lpad((gs.m + 1)::text, 2, '0'),
  (ARRAY['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'])[gs.m + 1]
    || ' ' || EXTRACT(YEAR FROM (fy.start_date + (gs.m::text || ' months')::interval))::text,
  (fy.start_date + (gs.m::text || ' months')::interval)::date,
  ((fy.start_date + ((gs.m + 1)::text || ' months')::interval) - INTERVAL '1 day')::date,
  (gs.m / 3) + 1,
  'OPEN'
FROM finance.fiscal_years fy
CROSS JOIN generate_series(0, 11) AS gs(m)
WHERE fy.organization_id = 'gpib-bahtera-kasih' AND fy.code = '2026'
ON CONFLICT (fiscal_year_id, period_number) DO NOTHING;

-- Peta setoran persembahan default -- resolve KODE -> ID sekali di sini
-- (lihat catatan di CREATE TABLE finance.offering_deposit_map di atas: sesudah
-- baris ini ada, fitur "Setor ke Buku Besar" selalu memakai ID-nya, bukan
-- kode, jadi aman kalau kode/nama akunnya diubah belakangan lewat Master Data).
INSERT INTO finance.offering_deposit_map (organization_id, map_key, account_id, cash_account_id, created_by)
SELECT 'gpib-bahtera-kasih', 'CASH_DEBIT', a.id, ca.id, 'system'
FROM finance.accounts a
JOIN finance.cash_accounts ca ON ca.organization_id = 'gpib-bahtera-kasih' AND ca.code = 'KAS-01'
WHERE a.organization_id = 'gpib-bahtera-kasih' AND a.code = '1101'
ON CONFLICT (organization_id, map_key) DO NOTHING;

INSERT INTO finance.offering_deposit_map (organization_id, map_key, account_id, created_by)
SELECT 'gpib-bahtera-kasih', 'BANK_DEBIT', a.id, 'system'
FROM finance.accounts a
WHERE a.organization_id = 'gpib-bahtera-kasih' AND a.code = '1102'
ON CONFLICT (organization_id, map_key) DO NOTHING;

INSERT INTO finance.offering_deposit_map (organization_id, map_key, account_id, fund_id, created_by)
SELECT 'gpib-bahtera-kasih', x.category, a.id, f.id, 'system'
FROM (VALUES
  ('Mingguan', '4101', 'DU'), ('Syukur', '4102', 'DU'), ('Persepuluhan', '4103', 'DU'),
  ('Pembangunan', '4104', 'DP'), ('Diakonia', '4105', 'DD'), ('Lainnya', '4106', 'DU')
) AS x(category, account_code, fund_code)
JOIN finance.accounts a ON a.organization_id = 'gpib-bahtera-kasih' AND a.code = x.account_code
JOIN finance.funds f ON f.organization_id = 'gpib-bahtera-kasih' AND f.code = x.fund_code
ON CONFLICT (organization_id, map_key) DO NOTHING;

-- Peta penyesuaian rekonsiliasi bank -- alasan tersedia di dropdown sejak
-- awal, account_id sengaja NULL (belum dikonfigurasi -- kode akun Biaya
-- Admin Bank/Pendapatan Bunga bervariasi per gereja, jadi tidak ditebak di
-- sini). Bendahara mengisi akunnya lewat Master Data > Peta Penyesuaian Bank.
INSERT INTO finance.bank_adjustment_map (organization_id, map_key, created_by)
VALUES
  ('gpib-bahtera-kasih', 'BANK_ADMIN_FEE', 'system'),
  ('gpib-bahtera-kasih', 'BANK_INTEREST_INCOME', 'system'),
  ('gpib-bahtera-kasih', 'BANK_TAX_WITHHOLDING', 'system')
ON CONFLICT (organization_id, map_key) DO NOTHING;

-- Jenis voucher khusus jurnal penyusutan otomatis (kapitalisasi tetap pakai
-- BM/Bukti Memorial yang sudah ada -- keduanya transaction_type non-kas:
-- MEMORIAL untuk kapitalisasi, ADJUSTMENT untuk penyusutan berkala, supaya
-- gampang dibedakan di Laporan/Buku Besar).
INSERT INTO finance.voucher_types (organization_id, code, name, transaction_type, prefix, created_by)
VALUES
  ('gpib-bahtera-kasih', 'BP', 'Bukti Penyusutan', 'ADJUSTMENT', 'BP', 'system')
ON CONFLICT (organization_id, code) DO NOTHING;

-- Chart of Accounts untuk integrasi Aset: 7 akun Aset Tetap (1 per
-- AssetCategory di src/app/types/index.ts), 7 akun kontra-aset Akumulasi
-- Penyusutan (ASET/KREDIT -- normal_balance boleh KREDIT walau account_type
-- ASET karena tidak ada CHECK constraint yang mengikat keduanya, lihat
-- finance.accounts), dan 7 akun Beban Penyusutan.
INSERT INTO finance.accounts (organization_id, group_id, code, name, account_type, normal_balance, level, is_postable, created_by)
SELECT 'gpib-bahtera-kasih', (SELECT id FROM finance.account_groups WHERE organization_id = 'gpib-bahtera-kasih' AND code = 'AST'),
       x.code, x.name, 'ASSET', 'DEBIT', 1, TRUE, 'system'
FROM (VALUES
  ('1210', 'Aset Tetap - Tanah'),
  ('1220', 'Aset Tetap - Bangunan'),
  ('1230', 'Aset Tetap - Kendaraan'),
  ('1240', 'Aset Tetap - Inventaris'),
  ('1250', 'Aset Tetap - Elektronik'),
  ('1260', 'Aset Tetap - Peralatan Ibadah'),
  ('1270', 'Aset Tetap - Lainnya')
) AS x(code, name)
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO finance.accounts (organization_id, group_id, code, name, account_type, normal_balance, level, is_postable, created_by)
SELECT 'gpib-bahtera-kasih', (SELECT id FROM finance.account_groups WHERE organization_id = 'gpib-bahtera-kasih' AND code = 'AST'),
       x.code, x.name, 'ASSET', 'CREDIT', 1, TRUE, 'system'
FROM (VALUES
  ('1211', 'Akumulasi Penyusutan - Tanah'),
  ('1221', 'Akumulasi Penyusutan - Bangunan'),
  ('1231', 'Akumulasi Penyusutan - Kendaraan'),
  ('1241', 'Akumulasi Penyusutan - Inventaris'),
  ('1251', 'Akumulasi Penyusutan - Elektronik'),
  ('1261', 'Akumulasi Penyusutan - Peralatan Ibadah'),
  ('1271', 'Akumulasi Penyusutan - Lainnya')
) AS x(code, name)
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO finance.accounts (organization_id, group_id, code, name, account_type, normal_balance, level, is_postable, created_by)
SELECT 'gpib-bahtera-kasih', (SELECT id FROM finance.account_groups WHERE organization_id = 'gpib-bahtera-kasih' AND code = 'EXP'),
       x.code, x.name, 'EXPENSE', 'DEBIT', 1, TRUE, 'system'
FROM (VALUES
  ('5210', 'Beban Penyusutan - Tanah'),
  ('5220', 'Beban Penyusutan - Bangunan'),
  ('5230', 'Beban Penyusutan - Kendaraan'),
  ('5240', 'Beban Penyusutan - Inventaris'),
  ('5250', 'Beban Penyusutan - Elektronik'),
  ('5260', 'Beban Penyusutan - Peralatan Ibadah'),
  ('5270', 'Beban Penyusutan - Lainnya')
) AS x(code, name)
ON CONFLICT (organization_id, code) DO NOTHING;

-- 1 akun Saldo Dana bersama, sisi Kredit untuk SEMUA jurnal kapitalisasi aset
-- (lihat catatan panjang di CREATE TABLE finance.asset_accounting_map di atas).
INSERT INTO finance.accounts (organization_id, group_id, code, name, account_type, normal_balance, level, is_postable, created_by)
SELECT 'gpib-bahtera-kasih', (SELECT id FROM finance.account_groups WHERE organization_id = 'gpib-bahtera-kasih' AND code = 'FBL'),
       '3101', 'Investasi dalam Aset Tetap', 'FUND_BALANCE', 'CREDIT', 1, TRUE, 'system'
ON CONFLICT (organization_id, code) DO NOTHING;

-- Peta akuntansi aset default -- resolve KODE -> ID sekali di sini (sesudah
-- baris ini ada, integrasi Aset selalu memakai ID-nya, bukan kode, jadi aman
-- kalau kode/nama akun diubah belakangan lewat Master Data).
INSERT INTO finance.asset_accounting_map (organization_id, map_key, account_id, created_by)
SELECT 'gpib-bahtera-kasih', x.map_key, a.id, 'system'
FROM (VALUES
  ('ASSET_TANAH', '1210'), ('ACCUM_DEP_TANAH', '1211'), ('EXPENSE_TANAH', '5210'),
  ('ASSET_BANGUNAN', '1220'), ('ACCUM_DEP_BANGUNAN', '1221'), ('EXPENSE_BANGUNAN', '5220'),
  ('ASSET_KENDARAAN', '1230'), ('ACCUM_DEP_KENDARAAN', '1231'), ('EXPENSE_KENDARAAN', '5230'),
  ('ASSET_INVENTARIS', '1240'), ('ACCUM_DEP_INVENTARIS', '1241'), ('EXPENSE_INVENTARIS', '5240'),
  ('ASSET_ELEKTRONIK', '1250'), ('ACCUM_DEP_ELEKTRONIK', '1251'), ('EXPENSE_ELEKTRONIK', '5250'),
  ('ASSET_PERALATAN_IBADAH', '1260'), ('ACCUM_DEP_PERALATAN_IBADAH', '1261'), ('EXPENSE_PERALATAN_IBADAH', '5260'),
  ('ASSET_LAINNYA', '1270'), ('ACCUM_DEP_LAINNYA', '1271'), ('EXPENSE_LAINNYA', '5270')
) AS x(map_key, account_code)
JOIN finance.accounts a ON a.organization_id = 'gpib-bahtera-kasih' AND a.code = x.account_code
ON CONFLICT (organization_id, map_key) DO NOTHING;

INSERT INTO finance.asset_accounting_map (organization_id, map_key, account_id, created_by)
SELECT 'gpib-bahtera-kasih', 'EQUITY_CREDIT', a.id, 'system'
FROM finance.accounts a
WHERE a.organization_id = 'gpib-bahtera-kasih' AND a.code = '3101'
ON CONFLICT (organization_id, map_key) DO NOTHING;

INSERT INTO finance.asset_accounting_map (organization_id, map_key, fund_id, created_by)
SELECT 'gpib-bahtera-kasih', 'DEFAULT_FUND', f.id, 'system'
FROM finance.funds f
WHERE f.organization_id = 'gpib-bahtera-kasih' AND f.code = 'DU'
ON CONFLICT (organization_id, map_key) DO NOTHING;

-- Distribusi Bantuan diakonia -> Finance Add-on (lihat financeAutoLedger.ts):
-- akun beban bantuan + map_key AID_EXPENSE (akun + Dana Diakonia). Sisi kredit
-- memakai map_key CASH_DEBIT/BANK_DEBIT yang sudah ada (akun Kas/Bank).
INSERT INTO finance.accounts (organization_id, group_id, code, name, account_type, normal_balance, level, is_postable, created_by)
SELECT 'gpib-bahtera-kasih', (SELECT id FROM finance.account_groups WHERE organization_id = 'gpib-bahtera-kasih' AND code = 'EXP'),
       '5301', 'Beban Bantuan Diakonia', 'EXPENSE', 'DEBIT', 1, TRUE, 'system'
ON CONFLICT (organization_id, code) DO NOTHING;

INSERT INTO finance.offering_deposit_map (organization_id, map_key, account_id, fund_id, created_by)
SELECT 'gpib-bahtera-kasih', 'AID_EXPENSE', a.id, f.id, 'system'
FROM finance.accounts a
JOIN finance.funds f ON f.organization_id = 'gpib-bahtera-kasih' AND f.code = 'DD'
WHERE a.organization_id = 'gpib-bahtera-kasih' AND a.code = '5301'
ON CONFLICT (organization_id, map_key) DO NOTHING;
`;

export async function initFinanceSchema(pool: { query: (sql: string) => Promise<any> }) {
  await pool.query(FINANCE_SCHEMA_SQL);
  await pool.query(FINANCE_SEED_SQL);
}
