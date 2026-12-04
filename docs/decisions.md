# PaySplit — Open Decisions (PRD Section 14)

This document tracks the open decisions from [PRD Section 14](./PRD.md#14-open-decisions-before-production-release), our working assumptions for sandbox/v1 development, and when each must be finalized before production release.

---

## Working Assumptions (Phase 0)

Until real provider contracts and compliance reviews are finalized, local and sandbox development assumes:

- **Salary account provider:** **Mocked** via `MockProvider` implementing the `PaymentProvider` interface.
- **Salary confirmation:** Triggered by a mocked **"payment confirmed"** event (`incoming_payment` confirmed/available state).
- **Equal priority tie-breaker:** **Earlier-created rule wins** (`created_at` ascending, then deterministic ID fallback).
- **Wallet → salary account movement:** **Built**, but gated behind a feature flag (`FEATURE_WALLET_TO_SALARY_TRANSFER`).

---

## Decision Register

| # | Decision | Open Question (PRD Section 14) | Current Working Assumption | Needed By | Status |
|---|---|---|---|---|---|
| 1 | **Salary account provider** | Which provider will provision dedicated virtual salary accounts for users? | Mocked via `MockProvider` (`PAYMENT_PROVIDER=mock`). All provider calls go through `PaymentProvider`. | Phase 5 (real integration) / Phase 15 | Assumed (Mocked) |
| 2 | **Salary confirmation** | What exact provider state confirms that salary is available for allocation? | A mocked `"payment.confirmed"` incoming-payment event transitions funds from received/pending to confirmed/available. | Phase 5 | Assumed (Mocked) |
| 3 | **Salary identification** | How will PaySplit distinguish the user's salary payment from other credits if other credits reach the collection account? | Treated as a qualifying incoming credit to the dedicated salary collection account in sandbox; production rules (narration/sender/channel metadata) to be confirmed with provider. | Phase 5 | Open |
| 4 | **Wallet-to-salary movement** | Does the provider support an internal transfer from a Wallet balance back to the user's dedicated salary account? What fees, limits and settlement times apply? | Built as an internal ledger movement behind `FEATURE_WALLET_TO_SALARY_TRANSFER` (zero fee in mock mode; UI hidden when flag is off). | Phase 12 | Assumed (Feature Flag) |
| 5 | **Equal priority tie-breaker** | Confirm whether earlier-created rules remain the tie-breaker when two rules have equal priority. | **Earlier-created rule executes first** (`priority ASC, created_at ASC`). | Phase 9 | Assumed |
| 6 | **KYC provider configuration** | Confirm the exact Nigeria BVN/NIN verification and code-delivery process, and the supported liveness integration. | Mock Nigeria BVN-or-NIN choice + optional verification code + mock liveness stage; status mapping layer isolates provider specifics. | Phase 3 (real integration) / Phase 15 | Open (Mocked in Phase 3) |
| 7 | **International launch markets** | Confirm which countries and identity documents are supported at launch. | Launch market is **Nigeria** only for v1; international KYC lives behind a jurisdiction configuration placeholder. | After v1 Nigeria | Deferred (Post-v1) |
| 8 | **Transaction limits and fees** | Confirm applicable limits, fees and additional authentication requirements for each payment rail. | Zero fees and sandbox limits in `MockProvider`; fee and limit fields modeled on transactions/transfers so real rail rules plug in cleanly. | Phase 9 / Phase 15 | Open |
| 9 | **Statements** | Confirm the statement periods, CSV/PDF format and required transaction fields. | User-selectable date range exported in CSV and PDF containing reference, timestamp, type, source, destination, amount (NGN/kobo), fees, and status, reconciled to the ledger. | Phase 11 | Open |
