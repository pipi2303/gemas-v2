# APPLICATION QA REPORT — GEMAS (gemas-bk / GPIB Bahtera Kasih Church Management System)

**Date:** 2026-09-15
**Branch / commit tested:** `main` @ `21730dc` (local, 2 commits ahead of `origin/main`, not yet pushed)
**Tester:** Claude (Cowork), acting as QA/SDET/Architect

---

## Methodology note (read this first)

This report is based on a mix of **actual execution** and **static/code analysis**. Being explicit about which is which, per the testing brief's own rules ("do not claim something was tested if you did not"):

**Actually executed (real evidence, not just code reading):**
- `npm install` in an isolated scratch copy of the repo (Linux arm64, separate from your real `node_modules` — your Mac project folder was never touched)
- `npm run build` (full Vite frontend build + esbuild backend bundle) — validates all TypeScript/TSX in the repo, including every change made earlier in this session
- `npm test` (vitest, 157 tests across 22 files)
- Started the actual Express server (`tsx server/index.ts`) and hit it with real HTTP requests via `curl` — login, protected routes, malformed input, unknown routes, and the new Master Data feature's API

**Could NOT execute (environment limitation, not an application problem):**
- No real PostgreSQL was available in the test sandbox (no root/sudo, no Docker). All live testing ran against the app's **in-memory fallback store**, not real Postgres. This is itself directly relevant to one of the findings below (H-1).
- No browser was available to click through the actual React UI (no dev server reachable from a browser tool in this environment). **All UI/UX, responsive-layout, and accessibility testing below is code-based, not click-tested**, and is marked as such.
- `npm i` on the CDN-hosted `xlsx` package is blocked by this sandbox's network allowlist (`cdn.sheetjs.com` returns 403) — for the build test only, I substituted `xlsx@0.18.5` from the public npm registry in the scratch copy. This does not affect your real project.

---

## 1. Executive Summary

The application is a substantial, well-engineered church management system (GEMAS) covering membership, worship scheduling, correspondence, assets, and a fairly sophisticated double-entry Finance Add-on. Code quality is generally good: there's real attention to security hardening already present in the codebase (helmet/CSP, rate limiting, parameterized SQL, segregation-of-duties checks in Finance, audit logging, soft-deletes) — many of these came from documented "audit gap fix" commits, suggesting the app has already been through at least one prior security/QA pass.

However, this pass surfaced a **critical, confirmed, execution-verified security issue (H-1)**: a chain of three separate problems (silent DB fallback → health check that misreports the fallback as "connected" → hardcoded default admin accounts with weak, guessable passwords and no server-side enforcement of the "must change password" flag) combines into a realistic path to full authentication bypass if PostgreSQL ever becomes unreachable in production. Each link in this chain was independently reproduced with real HTTP requests, not inferred from code alone.

There is also a genuine, confirmed **data-integrity gap**: the Finance module's behavior diverges significantly between real Postgres and the in-memory fallback (28 of 28 test failures were isolated entirely to Finance-module tests). If the fallback ever activates in production, the Finance Add-on would very likely start returning errors or producing incorrect financial data rather than failing cleanly.

**Final status: NEEDS FIXES BEFORE RELEASE.**

Rationale: the application's happy-path functionality (auth, CRUD, permissions, finance workflow logic against real Postgres in CI) is solid and the build is clean. But H-1 is a realistic, low-effort-to-trigger authentication bypass in a system that stores personally identifiable congregation data and financial records, and it must be closed before this goes live on a public VPS. The fixes are contained and well-understood (see §11).

---

## 2. Environment Tested

- **Runtime:** Node.js v22.23.2, npm 10.9.8, Linux aarch64 (Ubuntu 22.04) — isolated scratch copy, not your real Mac environment
- **Frontend:** React 18.3.1 + Vite 6.4.3 + TypeScript, Tailwind 4, Radix UI
- **Backend:** Express 5.2.1 + tsx (dev) / esbuild bundle (prod), Node
- **Database:** PostgreSQL 16 (target) — **not available in test environment**; all live testing ran on the app's in-memory fallback store
- **Test framework:** Vitest 4.1.11 + Supertest (backend integration tests only; no frontend test suite exists)
- **Build tools:** Vite (frontend), esbuild 0.28.2 (backend bundle + lint check)
- **Browser:** none available in this environment — no UI click-testing was performed
- **Branch/commit:** `main`, local commit `21730dc` (includes this session's branding rebrand + Master Data numbering feature + earlier CORS/Portainer fixes), 2 commits ahead of `origin/main`

---

## 3. Application Map

**Type:** Full-stack monolith — single Express process serves both the REST API (`/api/*`) and the built React SPA (static files), per `server/index.ts`. Not microservices.

**Auth:** JWT (httpOnly cookie primary, `Authorization: Bearer` header fallback), bcrypt password hashing, role-based (`role: 'Admin' | ...` + a `CustomRole`/RBAC permission-matrix system layered on top — `server/lib/permissionCache.ts`, `COLLECTION_PAGE` maps DB collections to UI "pages" for permission checks).

**API architecture:** REST, mostly one generic collection-store router (`server/routes/data.ts`, `GET/PUT/DELETE /api/data/:collection[/:id]`) backed by a Postgres JSONB-style key-value table (`gemas_store`: collection/id/data/updated_at) plus a genuinely relational Finance schema (`finance.*` tables — accounts, journals, journal_lines, budgets, vendors, etc.) for the double-entry accounting module. Auth, backup, permissions, admin, and the Finance sub-modules each have their own dedicated route files.

**Database:** PostgreSQL 16, with a **hand-rolled in-memory fallback** (`server/lib/db.ts`) that activates automatically if Postgres is unreachable — this is central to Finding H-1/H-2 below.

**State management:** Single large React Context (`AppContext.tsx`) — no Redux/Zustand. ~40 collections loaded in parallel on login via a generic `load()` helper.

**External services:** None beyond GHCR (image registry) and Portainer (deploy orchestration) — no third-party SaaS integrations, no payment gateway despite "QRIS" naming (QRIS here just means recording offering deposits that were collected via QRIS elsewhere, not a live payment integration).

**Testing:** Vitest + Supertest, backend-only, 22 test files / 157 tests, run against a real Postgres service container in CI (`.github/workflows/deploy.yml`). **No frontend tests exist at all** (no component tests, no E2E).

**Major modules:** Membership (Database Warga, Family, Sectors, Sacraments, Attestation/transfer), Worship (schedules, liturgy, sermon archive, attendance QR), Correspondence (outgoing/incoming letters with configurable numbering, letterhead, signatures), Finance Add-on (GL, budgets (RKA), transactions with approval workflow, reconciliation, period closing, reports — ISAK 35 compliant), Assets, Room booking, Announcements/livestream, Master Data (reference lists + the numbering settings I added this session), User/Role management, Backup/Restore, Audit log.

**Roles:** `Admin` plus a custom-role/permission-matrix system (`RolesManagement.tsx`, `customRoles`, `builtinRoleOverrides`) — page-level and action-level (`view/create/edit/delete/approve/export`) permissions, checked both client-side (`can()`) and server-side (`checkPermission()` in `permissionCache.ts`).

**Main user journeys:** Login → Dashboard → (per-role) manage members/finance/letters/etc. → logout. Finance has a distinct multi-actor workflow: Draft → Submit → Verify → Approve → Post, each stage enforced to require a *different* user (segregation of duties) — this is a genuinely sophisticated piece of business logic and it's well-covered by tests (against real Postgres).

---

## 4. Application Areas Tested

Legend: ✅ tested & working · ⚠️ tested with issue · ❌ broken · ⏭️ unable to test

| Area | Status | Notes |
|---|---|---|
| Backend build (esbuild bundle) | ✅ | Clean, no errors |
| Frontend build (Vite) | ✅ | Clean, 3468 modules, no errors; large bundle warning (P3, see §9) |
| Server startup | ✅ | Starts cleanly, logs structured JSON |
| Health check endpoint | ❌ | Misreports DB state — see H-2 |
| Auth: login (valid/invalid/empty/malformed) | ✅⚠️ | Core flow correct; malformed JSON gives wrong status code (P3) |
| Auth: default seeded credentials | ❌ | H-1 — critical |
| Auth: forced password-change enforcement | ❌ | H-1 — not enforced server-side at all |
| Protected route without token | ✅ | Correct 401 |
| Unknown API route | ✅ | Clean 404 with structured error |
| SQL-injection-style input in login | ✅ | Handled safely (parameterized queries) |
| Backend test suite — non-Finance modules | ✅ | 126/126 passed against in-memory store |
| Backend test suite — Finance modules | ⚠️ | 28/28 relevant failures, isolated entirely to Finance; almost certainly an in-memory-fallback-parity gap, not a Postgres-mode bug — see F-1 |
| Master Data → new "Kode Gereja" feature (this session's work) | ✅ | Verified live via API: valid code (`BK`) accepts (200), read-back correct |
| Member/Family auto-numbering (this session's work) | ⏭️ | Wired correctly per code inspection; not live-tested (needs UI or a scripted multi-step flow I didn't have time to script against the in-memory store's simplified query support) |
| CORS fail-closed fix (earlier this session) | ⏭️ | Code-reviewed only; not re-verified live with a cross-origin request in this pass |
| RBAC / permission matrix | ⏭️ | Code-reviewed only (`permissionCache.ts` logic is sound: unknown collection → Admin-only, `checkPermission` denies by default); not live-tested with a non-Admin account because every seeded default account is `role: 'Admin'` (itself worth noting, see F-2) |
| Frontend UI (click-through, forms, modals, navigation) | ⏭️ | No browser available in this environment |
| Responsive/mobile layout | ⏭️ | No browser available |
| Accessibility (keyboard nav, focus, ARIA) | ⏭️ | No browser available; spot-checked JSX for obvious label/semantic issues only |
| Frontend automated tests | ⏭️ | None exist in the repo to run |

---

## 5. Test Summary

- **Features/areas reviewed:** ~20 major modules, 22 backend test files, all primary API route files, auth/permission middleware, DB layer, deploy pipeline
- **Test scenarios actually executed:** ~165 (157 automated + ~8 manual curl scenarios)
- **Passed:** 126 automated + all manual curl scenarios behaved as expected *except* the two chained into H-1/H-2
- **Failed:** 28 automated (all Finance module, all attributable to in-memory-fallback parity, not confirmed as real Postgres-mode bugs)
- **Blocked:** UI/browser-dependent testing (no browser in this environment), full RBAC cross-role testing (no non-Admin seed account)
- **Confirmed bugs found:** 6 (2 critical/high, 4 minor)

---

## 6. Critical Findings (P0/P1)

### H-1 — Default hardcoded Admin credentials, reachable via a silent DB fallback, with no server-side enforcement of forced password change
**Severity: P0 (Blocker for production release)**
**Status: CONFIRMED (reproduced via live HTTP requests)**

This is a chain of three individually-real issues that compound into a full auth bypass:

1. **`server/lib/db.ts`, `getPool()`:** if PostgreSQL is unreachable for *any* reason (wrong credentials, network blip, DB restart, misconfigured `DATABASE_URL` in Portainer), the app **silently** falls back to an in-memory store. This is unconditional — not gated by `NODE_ENV`, so it happens in production exactly the same as in dev.
2. **`seedDefaultUsersInMemory()` (same file):** the moment the fallback activates, the app auto-provisions **15 hardcoded named accounts** (`admin`/`admin123`, `pipi`/`pipi123`, `hendri`/`Hendri123`, `edo`/`Edo123`, `julian`/`Julian123`, `krisni`/`Krisni123`, `djimy`/`Djimy123`, `meyke`/`Meyke123`, `otrie`/`Otrie123`, `gita`/`Gita123`, `emmy`/`Emmy123`, `sine`/`Sine123`, `todo`/`Todo123`, `nikky`/`Nikky123`, `admin_caps`/`Admin123`) — **every one of them with `role: 'Admin'`**. These names/passwords are visible to anyone who reads the source (and this repo is on GitHub).
3. **`mustChangePassword: true`** is set on these accounts, and the field is genuinely tracked and flipped to `false` after a real password change (`PUT /api/auth/change-password`) — **but it is never checked anywhere else in the server.** I confirmed this by grepping the entire `server/` tree: the flag is only referenced in the seed function, the login response, and one test. No middleware or route guard reads it.

**Live reproduction:**
```
POST /api/auth/login {"username":"admin","password":"admin123"}
→ HTTP 200, valid JWT issued, user.mustChangePassword = true

GET /api/data/users  (using that same token)
→ HTTP 200 — full user roster returned (names, roles, all 15 accounts), no restriction whatsoever
```

**Impact:** Anyone who reads this public/semi-public repo (or guesses one of these very simple credential pairs) and can reach the API — which happens automatically on any transient Postgres outage in production — gets **immediate, full Admin API access** to congregation member data and (once Finance module data exists) financial records, with zero friction. The "must change password" UX is enforced only by the React frontend choosing to show a modal; it does nothing to stop a direct API client.

**Recommended fix (in priority order):**
- Gate `seedDefaultUsersInMemory()` behind `NODE_ENV !== 'production'` at minimum — production should never auto-provision Admin accounts.
- Enforce `mustChangePassword` server-side: add a check in the auth middleware (`server/middleware/auth.ts`) that rejects (403) any request to a non-`/api/auth/*` route when `mustChangePassword === true`, forcing the client to hit `/change-password` first — same pattern already used for the `CLIENT_ORIGIN`/`JWT_SECRET` fail-fast checks added earlier in this session.
- Independently of the above: per H-2, make sure production *never silently runs on the in-memory store at all* — this closes the door the seeded accounts walk through.

---

### H-2 — `/api/health` reports `"database": "connected"` even when running on the in-memory fallback
**Severity: P1 (Critical — defeats your CI/CD deploy safety net)**
**Status: CONFIRMED (reproduced via live HTTP request + code inspection)**

`server/app.ts`:
```js
app.get('/api/health', async (_req, res) => {
  try {
    await getPool().query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch {
    res.json({ status: 'ok', database: 'in-memory-fallback' });
  }
});
```
This *looks* correct, but `server/lib/db.ts`'s in-memory mock query runner **explicitly special-cases `SELECT 1`** (comment: `// SELECT 1 (health check)`) and returns a fake successful row instead of throwing. So the `catch` branch is dead code for this exact check — the endpoint can never actually report `in-memory-fallback`.

**Live reproduction:** started the server with Postgres unreachable (confirmed in server logs: `[DB] Could not connect to PostgreSQL database ... — falling back to in-memory store`), then:
```
GET /api/health → HTTP 200 {"status":"ok","database":"connected"}
```
— while the server logs, at the exact same moment, say the opposite.

**Impact:** Your `deploy.yml` "Wait for deployment health check" step polls exactly this endpoint to decide whether a deploy is safe. It can **never** detect a real production Postgres outage this way — a deploy where the database is completely unreachable will still be reported as healthy, and (per H-1) will silently start serving 15 default Admin accounts to the public internet.

**Recommended fix:** pick a query the in-memory mock does *not* special-case (e.g. a literal query against `gemas_store` with a sentinel collection name it doesn't intercept, or better, add an explicit `isUsingInMemory` flag check — `db.ts` already tracks `let isUsingInMemory = false;` internally; export a `isInMemoryMode()` function and use that directly in the health check instead of relying on query behavior).

---

## 7. Complete Bug List

---
**BUG ID:** H-1
*(see §6 above for full detail — repeated here for the standard format)*
**Title:** Hardcoded default Admin credentials reachable via DB fallback, password-change gate not enforced server-side
**Severity:** P0
**Status:** Confirmed
**Area:** Auth / `server/lib/db.ts`, `server/routes/auth.ts`, `server/middleware/auth.ts`
**Steps to reproduce:** See §6
**Expected result:** Either no default accounts exist in production, or accounts with `mustChangePassword: true` cannot access any API beyond `/api/auth/*`
**Actual result:** Full Admin API access granted immediately after login with a hardcoded, publicly-visible password
**Impact:** Full authentication bypass / data exposure under realistic production conditions (any transient DB outage)
**Probable root cause:** `seedDefaultUsersInMemory()` not gated by `NODE_ENV`; `mustChangePassword` never checked in middleware
**Relevant files:** `server/lib/db.ts:27-79`, `server/middleware/auth.ts`, `server/routes/auth.ts:99-131`
**Recommended fix:** See §6

---
**BUG ID:** H-2
**Title:** `/api/health` always reports `database: "connected"`, even on in-memory fallback
**Severity:** P1
**Status:** Confirmed
**Area:** `server/app.ts`, `server/lib/db.ts`, `.github/workflows/deploy.yml`
**Steps to reproduce:** See §6
**Expected result:** Reports `in-memory-fallback` when Postgres is unreachable
**Actual result:** Always reports `connected`
**Impact:** CI/CD health-gate cannot detect a real database outage; masks H-1's trigger condition
**Probable root cause:** In-memory mock query runner special-cases `SELECT 1` and never throws
**Relevant files:** `server/app.ts:108-114`, `server/lib/db.ts` (mockQuery, `isUsingInMemory`)
**Recommended fix:** See §6

---
**BUG ID:** F-1
**Title:** Finance module behaves very differently — and largely breaks — under the in-memory fallback vs. real Postgres
**Severity:** P2
**Status:** Confirmed (as a discrepancy), Suspected (as a "real Postgres-mode bug" — likely NOT one, see below)
**Area:** `server/routes/finance*.ts`, `server/lib/financeInMemory.ts`
**Steps to reproduce:** Run `npm test` against Postgres per CI config; separately run the same suite with Postgres unreachable (in-memory fallback triggers automatically)
**Expected result:** N/A for CI (real Postgres is available there and these tests are documented as passing in the deploy pipeline)
**Actual result:** In the in-memory fallback specifically, all 28 failures are Finance-module tests: transaction lifecycle (`DRAFT→SUBMITTED→VERIFIED→APPROVED→POSTED`), budget activation/versioning, reconciliation, race-condition tests (concurrent approve/reject, concurrent activation), pagination metadata, vendor/donor CRUD, budget-line realization reporting. Non-Finance modules (126 tests across members, letters, permissions, auth, attendance, etc.) all passed on the same fallback.
**Impact:** *If* the in-memory fallback ever activates in production (see H-1/H-2 for how easily that can happen undetected), the entire Finance Add-on will very likely return errors (`400`s observed) or produce silently wrong data (e.g., `vendor.is_active` came back `undefined` instead of `true` in one failure) rather than failing cleanly — a treasurer could see broken numbers with no obvious "the database is down" signal.
**Probable root cause:** `financeInMemory.ts`'s hand-rolled query interception doesn't fully replicate the relational joins, DB-level locking (the race-condition tests specifically probe for correct concurrent-transaction behavior that a `Map`-based store can't provide), and computed columns the real `finance.*` Postgres schema provides.
**Relevant files:** `server/lib/financeInMemory.ts`, `server/routes/financeTransaction.ts`, `server/routes/financeBudget.ts`, `server/routes/financeReconciliation.ts`
**Recommended fix:** Not necessarily a code fix to Finance itself — the real fix is closing H-1/H-2 so the in-memory fallback can never silently serve Finance traffic in production. If in-memory mode is meant to be a legitimate degraded-service path at all, the Finance routes should explicitly detect fallback mode and return a clear `503 Service Unavailable` ("Finance module requires database connectivity") rather than attempting to operate and returning confusing `400`s.

---
**BUG ID:** F-2
**Title:** Every hardcoded default seed account has `role: 'Admin'` — no lower-privilege account exists for testing or, plausibly, for real onboarding
**Severity:** P3
**Status:** Confirmed (by code), contextual (not necessarily wrong by design, but worth a deliberate decision)
**Area:** `server/lib/db.ts:27-79`
**Impact:** Compounds H-1 (all 15 leaked accounts are full Admin, not just one). Also means this session's RBAC testing (§Phase 6) could not exercise a genuine "lower-privileged user denied access" scenario against a live server — that check relied on code review of `checkPermission()` only.
**Recommended fix:** If these seeded accounts are meant only as an emergency/dev bootstrap, one `Admin` account is enough; the other 14 named accounts (which look like real staff names) should either not be pre-seeded at all, or seeded with appropriately scoped roles.

---
**BUG ID:** F-3
**Title:** Malformed JSON request body returns HTTP 500 instead of 400
**Severity:** P3
**Status:** Confirmed (live reproduction)
**Area:** `server/app.ts:145-147` (global error handler)
**Steps to reproduce:** `POST /api/auth/login` with body `{bad json` (invalid JSON) and `Content-Type: application/json`
**Expected result:** `400 Bad Request` — this is a client input error
**Actual result:** `500 Internal server error` (confirmed via server log: `"Unhandled error","message":"Expected property name or '}' in JSON..."`)
**Impact:** Minor — no information leaks in the response (good), but this miscategorizes a routine client mistake as a server fault, which can trigger false server-error alerting/monitoring noise, and is technically incorrect HTTP semantics.
**Probable root cause:** The global error handler in `server/app.ts` doesn't distinguish `SyntaxError` from body-parser (client fault) from genuine unhandled server exceptions.
**Relevant files:** `server/app.ts:145-147`
**Recommended fix:** `if (err instanceof SyntaxError && 'body' in err) return res.status(400).json({ error: 'Body JSON tidak valid' });` before the generic 500 fallback.

---
**BUG ID:** F-4
**Title:** `OrgLetterhead.churchCode` (Surat numbering) and the new `MemberNumberingSettings.churchCode` (No. Induk/KK numbering, added this session) are two independent settings with no cross-check
**Severity:** P3
**Status:** Confirmed by design (this was an explicit, discussed decision earlier in this session — documented here for completeness, not a new finding)
**Area:** `src/app/components/LetterSettings.tsx`, `src/app/components/MasterData.tsx`
**Impact:** An admin can end up with two different "church codes" in official documents (e.g., letters numbered with one code, member IDs with another) with no warning that they differ. This was a deliberate choice made earlier in this session at the user's explicit request over my recommendation to unify them — flagging again here since a full QA pass is exactly the moment to reconsider it.
**Recommended fix:** Optional — if the two codes are ever expected to match, add a soft warning in the UI (not a hard block) when they diverge.

---

## 8. UI/UX Findings

**Could not be click-tested (no browser available in this session).** The following are code-review-only observations, explicitly not verified visually:

- The `MemberNumberingSettingsCard` I added this session (`MasterData.tsx`) shows a placeholder string `Belum diisi (pakai fallback "TRIN")` when unconfigured — this correctly surfaces the fallback behavior to the admin, which is good practice, but I could not visually confirm layout/contrast.
- `AssetManagement.tsx` and `MemberDatabase.tsx` produce very large bundle chunks (291KB and 502KB respectively, pre-gzip) — worth checking these components aren't importing something heavy (e.g. the full `jspdf`/`xlsx` libraries) into the initial page weight rather than lazy-loading it; see Performance §9.
- No frontend accessibility audit was possible without a browser (Phase 10 in the brief) — this is a genuine coverage gap, not a clean bill of health.

## 9. Security Findings

(H-1 and H-2 above are the headline findings; additional items below)

- **No secrets committed to the repo.** `.env` is correctly gitignored and was verified to contain only local dev placeholder values, not real credentials.
- **SQL injection:** parameterized queries used throughout (`$1`, `$2` placeholders) — the injection-style login attempt (`admin' OR '1'='1`) was handled safely (401, not a crash or bypass) in live testing.
- **CSP/Helmet, rate limiting, CORS fail-closed (production):** all present and were reviewed/hardened earlier in this session; not re-verified live in this pass (see §4 "unable to test" list) but the code is sound on inspection.
- **JWT dev fallback secret** (`DEV_FALLBACK_SECRET` in `server/lib/jwt.ts`) is intentionally public/known and — confirmed by code — only used outside `NODE_ENV=production`; this is correctly designed, not a finding.
- **XSS:** no obvious `dangerouslySetInnerHTML` or raw HTML injection found in a targeted grep of the components touched this session; a full XSS sweep of all ~90 components was not performed (coverage gap, see §10).

## 10. Performance Findings

- **Vite build warning:** the `vendor` chunk is 1.51 MB (432 KB gzipped) and several feature chunks (`MemberDatabase`, `excel`, `pdf`, `AssetManagement`) are 300–500 KB each. No code-splitting/manualChunks configuration exists in `vite.config.ts`. On a slow connection (plausible for a church office VPS deployment), initial load could be sluggish. **P3, optional improvement** — not a correctness bug.
- No N+1 query patterns were identified in the routes reviewed, but a full query-level performance audit against real Postgres was not possible in this environment (coverage gap).

## 11. Test Coverage Gaps

- **No frontend automated tests exist at all** (no component tests, no E2E/Playwright/Cypress). Given the app has ~90 React components and several multi-step workflows (Finance approval chain, Attestation, Letter numbering), this is a real long-term risk independent of anything found in this pass.
- **RBAC was not live-tested with a genuinely lower-privileged account** (blocked by F-2 — no non-Admin seed exists).
- **UI/UX, responsive layout, and accessibility (Phases 9–10 of the brief) were not tested at all** — no browser was available in this environment. This is the single biggest gap in this report; a follow-up pass with actual browser access (Claude in Chrome / the built-in browser, pointed at a real running instance) is strongly recommended before release.
- **The 28 Finance test failures were only observed against the in-memory fallback**, not against real Postgres — I could not confirm these tests genuinely pass in your actual CI (I have no reason to doubt they do, since CI uses a real Postgres service container, but I did not execute that CI run myself).
- **This session's own new feature (Master Data member-numbering) was only spot-checked**, not exercised end-to-end through the real multi-sector "add family member → auto-suggest No. Induk" UI flow, because that requires the browser.

## 12. Recommended Fix Priority

**FIX IMMEDIATELY (before any further production deploy):**
- H-1 — gate default seed accounts to non-production, enforce `mustChangePassword` server-side
- H-2 — fix health check to genuinely reflect in-memory-fallback state

**FIX BEFORE RELEASE:**
- F-1 — either fix Finance-in-fallback behavior or make it fail loudly (503) instead of silently wrong
- F-3 — malformed JSON → 400 not 500

**FIX SOON:**
- F-2 — reconsider whether 14 named non-`admin` accounts need to exist at all, or need real (non-Admin) roles
- Add frontend accessibility/E2E coverage (structural gap, not a bug)

**OPTIONAL IMPROVEMENT:**
- Bundle size / code-splitting (§9 performance)
- F-4 — cross-check the two "church code" settings if you later decide they should match

## 13. Regression Tests Required After Fixes

- Re-run `npm test` against a **real** Postgres instance (matching CI) after any change to `db.ts`/`app.ts` — confirm the 28 Finance tests still pass there (they were never confirmed broken in real-Postgres mode by this pass, only in fallback mode).
- After gating `seedDefaultUsersInMemory()` to non-production: verify `npm run dev` locally (where in-memory fallback is expected/desired) still seeds accounts correctly, and that a genuine production build with no `DATABASE_URL` (or an unreachable one) now either refuses to serve authenticated routes or is clearly, loudly broken rather than silently offering Admin access.
- After the `mustChangePassword` middleware enforcement is added: verify every existing authenticated route still works for a normal user whose password has already been changed (regression risk: an overly broad check could lock out legitimate users).
- After the health-check fix: re-verify the `deploy.yml` "Wait for deployment health check" step against a deliberately-misconfigured `DATABASE_URL` in a non-production Portainer stack, to confirm it now correctly fails the deploy instead of reporting success.
- Full manual click-through regression of the Attestation and Member-add flows (this session's numbering feature) once a browser is available.

## 14. Final Release Recommendation

**NOT READY for a public-facing production deploy in its current state, specifically because of H-1/H-2.** The fix for both is small and well-scoped (a few lines in `db.ts`, `app.ts`, and `middleware/auth.ts`) and does not require architectural changes — this is a "fix before you flip the switch," not a "go back to the drawing board" situation. Everything else in this report (Finance-fallback behavior, the 500-vs-400 mismatch, bundle size) is real but lower-severity and can reasonably ship in a fast-follow once H-1/H-2 are closed, provided real Postgres is confirmed reachable and monitored at deploy time.

I'm happy to implement the H-1/H-2 fixes directly if you'd like — they're small, well-understood changes and I already know exactly which files/lines to touch.
