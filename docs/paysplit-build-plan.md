# PaySplit — Build Plan (from PRD v1.2)

PaySplit automatically splits a confirmed salary payment into **Wallets** (internal goals) and **Beneficiaries** (external recipients) using user-defined rules. Launch market: Nigeria.

This plan turns the PRD into small, testable phases. Each phase ends with something you can run and check, and a Git commit message.

---

## How to use this plan

- Work **one step at a time**. Finish and test a step before starting the next.
- Each phase has: **Goal → Steps → Done when → Commit message**.
- `FR-xx` tags point back to the requirement in the PRD.
- Use **mock/sandbox providers** (KYC, virtual accounts, transfers) first. Swap in real ones last.
- Suggested stack (change if you prefer): FastAPI + PostgreSQL + Alembic for the backend, React + Vite for the frontend.

---

## Key rules to remember (these drive most bugs)

1. **Ledger is the source of truth.** Balances are derived from double-entry ledger records, never edited directly.
2. **Expected salary date never triggers a split.** Only a *confirmed, available* salary payment does.
3. **One rule per destination** (Wallet or Beneficiary).
4. **Priority 1 runs first.** Ties → earlier-created rule first.
5. **Percentages use the original salary amount** (the base never shrinks).
6. **Insufficient funds → skip the rule** (no partial payment), record "Skipped — Insufficient Funds", continue to the next rule.
7. **Remainder stays in the salary account.**
8. **Idempotency everywhere.** Same salary payment or transfer must never be processed twice.
9. **Backend enforces KYC restrictions.** UI checks alone are not enough.
10. **Wallet targets are informational only** (they don't lock funds).

---

## Build order at a glance

| Phase | Name | Main FRs |
|---|---|---|
| 0 | Project setup & decisions | — |
| 1 | Registration & email verification | FR-01 |
| 2 | Dashboard shell & profile setup | FR-02, FR-03 |
| 3 | KYC & eligibility gate | FR-04, FR-05, FR-06 |
| 4 | Ledger foundation | FR-27 |
| 5 | Salary account & expected date | FR-07, FR-08 |
| 6 | Wallets | FR-09, FR-10 |
| 7 | Beneficiaries | FR-12, FR-13 |
| 8 | Split rules (config only) | FR-14–FR-17 |
| 9 | Split engine | FR-18, FR-19, FR-28 |
| 10 | Split history | FR-20 |
| 11 | Dashboard, transactions, receipts, statements | FR-21–FR-23 |
| 12 | Wallet → salary account movement | FR-11 |
| 13 | Settings & notifications | FR-24, FR-25 |
| 14 | Admin | FR-29–FR-33 |
| 15 | Hardening & release | FR-26, NFRs, Definition of Done |

### Suggested milestones

- **Milestone A — "Users can sign up and be verified":** Phases 0–3
- **Milestone B — "Salary can be received and split (sandbox)":** Phases 4–10 + admin pay-in from Phase 14 (Steps 14.5–14.6) for testing
- **Milestone C — "Complete v1":** Everything else

> Tip: build the admin pay-in test tool (Phase 14.5) as soon as Phase 9 starts, so you can test splits without waiting for real salary.

---

## Phase 0 — Project setup & decisions

**Goal:** A running empty project and the open questions parked or answered.

- [ ] **0.1** Create the repo, folder structure (`backend/`, `frontend/`, `docs/`), `.gitignore`, `.env.example`.
- [ ] **0.2** Save this plan and the PRD in `docs/`.
- [ ] **0.3** Backend "hello world" endpoint (`GET /health`) returning `{"status": "ok"}`.
- [ ] **0.4** Connect to the database and run the first (empty) migration.
- [ ] **0.5** Frontend "hello world" page that calls `/health`.
- [ ] **0.6** Create `docs/decisions.md` listing the PRD's open decisions (Section 14). For now, assume:
  - Salary account provider: **mocked**
  - Salary confirmation: a mocked "payment confirmed" event
  - Equal priority tie-breaker: earlier-created wins
  - Wallet→salary movement: built, but behind a feature flag
- [ ] **0.7** Add a `PaymentProvider` interface with a `MockProvider` implementation (virtual account creation, incoming-payment event, transfer, account lookup). All provider calls go through it.

**Done when:** Frontend shows "ok" from the backend; DB migrates; mock provider interface exists.

**Commit:** `chore: initial project setup with health check, database and mock provider interface`

---

## Phase 1 — Registration & email verification (FR-01)

**Goal:** A user can register and verify their email.

- [ ] **1.1** `users` table: id, first_name, last_name, email (unique), password_hash, email_verified, created_at.
- [ ] **1.2** `POST /auth/register` with validation (required fields, email format, password rules, passwords match). Hash passwords. Handle duplicate emails safely (don't reveal whether the email exists).
- [ ] **1.3** `email_verifications` table (token/code hash, expiry, used_at).
- [ ] **1.4** Send verification email (log to console in dev).
- [ ] **1.5** `POST /auth/verify-email`: valid + unexpired works; invalid/expired fails.
- [ ] **1.6** `POST /auth/resend-verification` with rate limiting.
- [ ] **1.7** `POST /auth/login` returning a token/session; block financial/profile-setup routes until email is verified.
- [ ] **1.8** Frontend: Register page, Verify page, Login page.
- [ ] **1.9** Tests: duplicate email, weak password, expired code, resend limit.

**Done when:** You can register → get email → verify → log in.

**Commit:** `feat(auth): add registration, email verification and login`

---

## Phase 2 — Dashboard shell & profile setup (FR-02, FR-03)

**Goal:** Verified users land on a dashboard that guides onboarding.

- [ ] **2.1** Protected route + empty dashboard page.
- [ ] **2.2** Add `country` and `phone_number` to user profile (migration).
- [ ] **2.3** `PUT /profile/setup` with country-based phone validation (start with Nigeria).
- [ ] **2.4** Frontend profile setup form.
- [ ] **2.5** `onboarding_status` response (email verified? profile done? KYC status?) used by the dashboard to show "Complete your setup" prompts.
- [ ] **2.6** Make onboarding resumable (don't repeat finished steps).

**Done when:** After login, the dashboard shows what's left to do and the user can finish profile setup.

**Commit:** `feat(onboarding): add dashboard shell and profile setup with country and phone`

---

## Phase 3 — KYC & eligibility gate (FR-04, FR-05, FR-06)

**Goal:** KYC status exists and the backend blocks restricted actions until approved.

- [ ] **3.1** `kyc_records` table with status: Not started, In progress, Pending review, Action required, Approved, Rejected, Re-verification required.
- [ ] **3.2** Mock KYC provider: BVN or NIN submission (user picks one), optional verification code step.
- [ ] **3.3** `POST /kyc/identity` (BVN **or** NIN). Mask stored/displayed identifiers.
- [ ] **3.4** `POST /kyc/liveness` (mock) — status stays Pending until the provider result arrives.
- [ ] **3.5** Rule: overall status = **Approved** only when all mandatory checks pass.
- [ ] **3.6** Status mapping layer (provider status → PaySplit status).
- [ ] **3.7** **Eligibility dependency/guard** — a reusable backend check `require_kyc_approved`. Add a test that proves a direct API call is blocked for an unapproved user.
- [ ] **3.8** Frontend: KYC flow (BVN/NIN choice, liveness instructions, status page with next steps).
- [ ] **3.9** International KYC: leave as a configuration placeholder (jurisdiction config file), don't build now.

**Done when:** Unapproved users get a clear "403 + reason" on restricted endpoints; approved users pass.

**Commit:** `feat(kyc): add Nigeria BVN/NIN flow, liveness status and backend eligibility guard`

---

## Phase 4 — Ledger foundation (FR-27)

**Goal:** All money movement is recorded in a double-entry ledger *before* any feature moves money.

- [ ] **4.1** Tables: `ledger_accounts` (type: salary_account, wallet, external, system), `transactions` (unique reference, type, status, idempotency_key), `ledger_entries` (debit/credit, amount, account_id, transaction_id).
- [ ] **4.2** Store amounts as **integers in kobo** (never floats).
- [ ] **4.3** Function `post_transaction(entries)` that rejects unbalanced entries (debits must equal credits).
- [ ] **4.4** Balance function derived from entries (available vs pending).
- [ ] **4.5** Statuses: Pending, Successful, Failed, Reversed. Reversals create **new opposite entries**, never edits.
- [ ] **4.6** Unique constraint on `idempotency_key`.
- [ ] **4.7** Tests: balanced entry passes, unbalanced fails, duplicate key doesn't double-post, reversal restores balance.

**Done when:** You can post and reverse test transactions and balances come out right.

**Commit:** `feat(ledger): add double-entry ledger with idempotent transaction posting`

---

## Phase 5 — Salary account & expected date (FR-07, FR-08)

**Goal:** Eligible users get a virtual account and can receive (mock) salary.

- [ ] **5.1** `salary_accounts` table (user_id, account_name, account_number, bank_name, status, provider_ref) + matching ledger account.
- [ ] **5.2** Provision account via provider **only after KYC Approved**. Handle Pending/Failed with a clear status and retry.
- [ ] **5.3** `GET /salary-account` and frontend page with copy/share buttons.
- [ ] **5.4** `incoming_payments` table with a unique provider reference.
- [ ] **5.5** Webhook endpoint for "payment received": verify signature (mock), find user by account number, record payment, post ledger entry. Duplicate webhooks must be ignored.
- [ ] **5.6** Payment becomes **available** only after confirmation (status flow: received → confirmed/available).
- [ ] **5.7** `expected_salary_day` (1–31) with get/update endpoints; last-day-of-month fallback for short months.
- [ ] **5.8** Compute "next expected salary date." Show as *expected*, never as confirmed.
- [ ] **5.9** Tests: duplicate webhook, short-month date, expected date doesn't trigger anything.

**Done when:** A mock webhook credits the salary account once, and the balance shows correctly.

**Commit:** `feat(salary): add virtual salary account, incoming payment webhook and expected salary date`

---

## Phase 6 — Wallets (FR-09, FR-10)

**Goal:** Users can create and view Wallets.

- [ ] **6.1** `wallets` table: name, category, target_amount (nullable), description, user_id + ledger account.
- [ ] **6.2** Categories: Savings, Emergency, Rent, Bills, Education, Travel, Investment, Other.
- [ ] **6.3** `POST /wallets` — name and category required; target must be positive if provided; starts at zero balance.
- [ ] **6.4** `GET /wallets` and `GET /wallets/{id}` (balance, target progress %, totals, linked rule, recent activity). Only the owner can access.
- [ ] **6.5** `PUT /wallets/{id}` (including editing/removing the target).
- [ ] **6.6** Delete rule: block deletion if the balance is non-zero or transactions are pending.
- [ ] **6.7** Frontend: wallet list, create form with **Save Wallet** and **Save Wallet and Create Split Rule** buttons, detail page, empty state.
- [ ] **6.8** Tests: progress calculation, ownership check, delete blocking.

**Commit:** `feat(wallets): add wallet creation, details, target progress and management`

---

## Phase 7 — Beneficiaries (FR-12, FR-13)

**Goal:** Users can save external recipients.

- [ ] **7.1** `beneficiaries` table: name, category, bank_name/code, account_number, account_name, narration, user_id, soft-delete flag.
- [ ] **7.2** `GET /banks` (static list or mock).
- [ ] **7.3** `POST /beneficiaries/lookup` — account name lookup via provider; user confirms the name before saving.
- [ ] **7.4** `POST /beneficiaries` (**no transfer happens on create**).
- [ ] **7.5** `GET`, `PUT`, `DELETE` — re-validate when bank/account changes; soft-delete so history stays.
- [ ] **7.6** Mask account numbers by default in responses.
- [ ] **7.7** Frontend: list, create form with **Save Beneficiary** / **Save Beneficiary and Create Split Rule**, detail page (no wallet balance shown).
- [ ] **7.8** Tests: invalid account, masking, soft delete keeps history.

**Commit:** `feat(beneficiaries): add beneficiary creation with account lookup and management`

---

## Phase 8 — Split rules, configuration only (FR-14 → FR-17)

**Goal:** Users can define rules. **Nothing executes yet.**

- [ ] **8.1** `split_rules` table: name, destination_type, wallet_id/beneficiary_id, method (fixed/percentage), value, priority (1–10), status (draft/active/paused), created_at.
- [ ] **8.2** DB + API constraint: **one rule per destination.**
- [ ] **8.3** Validation: fixed amount > 0; percentage between 0 and 100 (exclusive of 0); priority 1–10.
- [ ] **8.4** `POST /split-rules` (saved as draft) and `PUT /split-rules/{id}`.
- [ ] **8.5** Review + explicit **activate** step (`POST /split-rules/{id}/activate`). Activation requires KYC Approved; drafts are allowed before that.
- [ ] **8.6** Pause, resume, delete (history preserved).
- [ ] **8.7** Rules list with filter (All / Active / Paused / Draft), sorted by priority.
- [ ] **8.8** If the destination already has a rule, redirect to edit that rule. Preselect destination when started from a wallet/beneficiary page.
- [ ] **8.9** Frontend: rule form, review screen, list, and "reconfigure rule" link on wallet/beneficiary detail pages.
- [ ] **8.10** Tests: duplicate rule blocked, activation blocked without KYC, invalid values.

**Commit:** `feat(split-rules): add rule creation, priority, activation and management`

---

## Phase 9 — Split engine (FR-18, FR-19, FR-28)

**Goal:** Confirmed salary is split correctly, exactly once. Build this in small slices.

- [ ] **9.1** `split_executions` and `split_execution_items` tables (execution ref unique, source payment id, trigger: automatic/manual, status, per-rule requested/actual/status/reason).
- [ ] **9.2** **Pure function first:** `plan_split(salary_amount, available, rules) -> items`. No database. Write many unit tests:
  - priority order and tie-breaking
  - percentage uses the original amount
  - fixed rule skipped when the full amount isn't available
  - later rules still evaluated after a skip
  - rounding never exceeds available funds
  - overall status: Successful / Partially Completed / Failed / Pending
- [ ] **9.3** Execute **Wallet allocations** (internal ledger moves) using the plan.
- [ ] **9.4** Trigger automatic execution when a salary payment becomes confirmed/available. Use a unique constraint on (salary payment → execution) to block duplicates.
- [ ] **9.5** Execute **Beneficiary transfers** via the provider with unique idempotency references.
- [ ] **9.6** Handle provider outcomes: success, failure (reverse the ledger hold), and **pending/uncertain** (reconcile before any retry; don't free the funds).
- [ ] **9.7** Record retry attempts and outcomes.
- [ ] **9.8** Manual **Run Now**: preview endpoint (what would happen) + confirm endpoint. Only uses salary funds not yet allocated or committed. Recorded as a manual execution.
- [ ] **9.9** Tests: double webhook, Run Now right after an automatic run, timeout then reconcile, partial completion.

**Done when:** A mock salary produces the right allocations, once, even if you fire the webhook or press Run Now repeatedly.

**Commit:** `feat(split-engine): add automatic and manual split execution with idempotency and insufficient-funds handling`

---

## Phase 10 — Split history (FR-20)

- [ ] **10.1** `GET /split-executions` (date, salary amount, to wallets, to beneficiaries, remaining, status).
- [ ] **10.2** `GET /split-executions/{id}` (each rule, destination, priority, requested vs actual, status, skip reason, links to transactions/receipts).
- [ ] **10.3** Store a snapshot of rule and destination names on each item so history survives later edits/deletes.
- [ ] **10.4** Frontend: Split page with rules, next expected split date, Run Now button (only when eligible funds exist), history list, execution detail.

**Commit:** `feat(split-history): add split execution history and breakdown views`

---

## Phase 11 — Dashboard, transactions, receipts, statements (FR-21 → FR-23)

- [ ] **11.1** Dashboard API: salary account + balance, salary received (labelled period), total allocated, total wallet balance, remaining salary, next expected salary/split date, recent splits, wallets, recent transactions, setup prompts.
- [ ] **11.2** Make sure internal allocations are **not** counted as new income, and pending/failed items are not counted as increases.
- [ ] **11.3** `GET /transactions` with filters (type, status, wallet/beneficiary, date range) and search (reference, description).
- [ ] **11.4** `GET /transactions/{id}` (reference, type, amount, status, source/destination, linked rule/execution, provider reference, fees).
- [ ] **11.5** Receipt generation (PDF) for successful transactions.
- [ ] **11.6** Statements: CSV first, then PDF; totals must reconcile with the ledger. Add a reconciliation test.
- [ ] **11.7** Frontend: dashboard, transactions table (compact list on mobile), detail page, receipt/statement downloads.

**Commit:** `feat(dashboard): add dashboard summary, transaction history, receipts and statements`

---

## Phase 12 — Wallet → salary account movement (FR-11) *(behind feature flag)*

- [ ] **12.1** `POST /wallets/{id}/move-to-salary` with amount, confirmation screen data (source, destination, amount, fees).
- [ ] **12.2** Validate available balance, pending items, KYC, provider support flag.
- [ ] **12.3** Record as an **internal movement** (not a Beneficiary transfer) with an idempotency key.
- [ ] **12.4** Hide the feature in the UI when the flag is off.
- [ ] **12.5** Tests: over-balance rejected, duplicate request ignored.

**Commit:** `feat(wallets): add move-to-salary-account internal transfer behind feature flag`

---

## Phase 13 — Settings & notifications (FR-24, FR-25)

- [ ] **13.1** Profile view/update; re-authentication for sensitive changes.
- [ ] **13.2** Notification preferences table (optional vs mandatory notices).
- [ ] **13.3** Email templates: welcome/verify, verification result, salary received, receipt per successful disbursement, failed-transfer alert, monthly split summary.
- [ ] **13.4** Deduplicate notifications per event; avoid sensitive data in emails.
- [ ] **13.5** Frontend settings pages.

**Commit:** `feat(settings): add profile settings and transactional email notifications`

---

## Phase 14 — Admin (FR-29 → FR-33)

- [ ] **14.1** Separate admin user/role model; admin login + forgot/reset password; customers can't reach admin routes.
- [ ] **14.2** Audit log table (admin id, action, target, timestamp). Log sign-ins and sensitive actions.
- [ ] **14.3** Admin overview: total users, verified, unverified, total confirmed salary paid.
- [ ] **14.4** Searchable user list + user detail (profile, KYC status, salary account, transactions, wallets, beneficiaries masked, rules, execution history).
- [ ] **14.5** **Pay-in test tool:** only verified users with a provisioned account are selectable (show reason otherwise); preview the user's active rules; enter amount; trigger the **same provider-event flow** as real salary.
- [ ] **14.6** Show the run result (submitted vs confirmed amount, each rule's requested/allocated/status/skip reason, remaining, overall status). Record admin, user, amount, timestamp, provider ref, result. Don't show "success" until confirmed.
- [ ] **14.7** Platform-wide salary transaction list with search/filter.
- [ ] **14.8** Admin profile/settings (name, phone, password).

**Commit:** `feat(admin): add admin auth, user inspection, salary pay-in testing and audit logging`

---

## Phase 15 — Hardening & release (FR-26 + NFRs + Definition of Done)

- [ ] **15.1** Authorization audit: every endpoint checks ownership/role. Try accessing another user's wallet/rule/transaction.
- [ ] **15.2** Secrets check: no keys in frontend or logs; mask sensitive data in logs.
- [ ] **15.3** Out-of-order and duplicate provider events: test state never regresses after finalisation.
- [ ] **15.4** Nightly reconciliation job comparing ledger vs provider records; alert on mismatch.
- [ ] **15.5** End-to-end test of the full journey: register → verify → KYC → salary account → wallet + beneficiary → rules → salary in → split → receipt → statement.
- [ ] **15.6** Add instrumentation for the PRD success metrics.
- [ ] **15.7** Swap `MockProvider` for real providers one at a time (KYC → virtual accounts → transfers) and re-run tests after each.
- [ ] **15.8** Resolve the remaining open decisions in `docs/decisions.md`; complete compliance review.
- [ ] **15.9** Walk through the PRD's Definition of Done (Section 15) and tick every item.

**Commit:** `chore(release): security hardening, reconciliation and end-to-end verification`

---

## Out of scope for v1 (don't build)

- Linking existing bank accounts as a salary source
- Splitting other incoming payment types
- Manual Wallet funding from external banks
- Direct external withdrawals from Wallets
- Sender-specific or minimum-amount conditions
- Weekly/fortnightly/custom schedules
- Auto-moving the remainder to a Wallet/Beneficiary
- Investments, lending, credit
- Unapproved cross-border transfers

---

## Open decisions to confirm before production

| Decision | Needed by |
|---|---|
| Virtual salary account provider | Phase 5 (real integration) |
| Exact provider state that means "salary is available" | Phase 5 |
| How to identify salary vs other credits to the account | Phase 5 |
| Wallet→salary movement support, fees, limits | Phase 12 |
| Equal-priority tie-break (assumed: earlier-created) | Phase 9 |
| Nigeria BVN/NIN code flow & liveness provider | Phase 3 (real integration) |
| International launch markets | After v1 Nigeria |
| Transaction limits and fees per rail | Phase 9 |
| Statement periods and formats | Phase 11 |
