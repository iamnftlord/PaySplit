# PaySplit

PaySplit is an automated salary routing and money-management web application built for Naira (₦ / kobo) workflows. When a user receives salary into their dedicated virtual collection account (or funds it via Paystack Checkout), PaySplit verifies the deposit, posts balanced double-entry ledger entries, and automatically executes prioritized **Split Rules** across internal goal **Wallets** and external **Beneficiary** bank accounts.

---

## Tech Stack

- **Backend:** Python 3.12+, FastAPI, SQLAlchemy 2, Alembic, PostgreSQL, `httpx`, PyJWT, Argon2 (`pwdlib`)
- **Frontend:** React 19, TypeScript, React Router v7, Vite 6, Tailwind CSS v4
- **Payment & Identity Integrations:** Paystack (`PaymentProvider`), Dojah BVN/NIN & ML Liveness (`KycProvider`), Termii / SMTP (`EmailSender`), plus deterministic offline mock/sandbox providers for local development

---

## Overview of Our Approach

1. **Integer-Only Double-Entry Ledger (`backend/app/services/ledger.py`)**
   - Every monetary amount is stored and processed as exact integer **kobo** (`1 NGN = 100 kobo`)—no floating-point arithmetic is used in financial calculations.
   - Wallet and salary balances are derived directly from immutable debit/credit ledger transactions, with integrity verification checks enforcing balanced postings.

2. **Deterministic, Idempotent Split Execution Engine (`backend/app/services/split_engine.py`, `backend/app/services/split_planner.py`)**
   - Active Split Rules are evaluated in priority order (`1` highest to `10` lowest), supporting both fixed-amount (`₦`) and percentage (`%`) allocations.
   - Funds are locked at the ledger level (`SELECT ... FOR UPDATE`), wallet allocations settle immediately internally, and external bank payouts place pending holds that settle or automatically reverse via reconciliation or signed Paystack webhooks (`transfer.success` / `transfer.failed` / `transfer.reversed`).
   - Duplicate incoming webhooks, checkout verifications, or execution retries are guarded by unique idempotency keys and database constraints.

3. **Swappable Provider Contracts (`backend/app/providers/`)**
   - **Payments (`PaymentProvider`):** Implemented by `MockProvider` (local simulation) and `PaystackProvider` (NUBAN resolution, bank listing, Dedicated Virtual Accounts, Checkout initialize/verify, outbound transfers, and HMAC-SHA512 webhook verification via `X-Paystack-Signature`).
   - **Identity / KYC (`KycProvider`):** Implemented by `MockKycProvider`, `MockDojahKycProvider`, and `LiveDojahKycProvider` (Nigeria BVN/NIN verification + ML biometric liveness checks with signed webhook support and reload-safe liveness reference tokens). Raw BVN/NIN numbers are hashed and masked (`*******1234`), never stored in plaintext.

4. **Strict KYC & Verification Gating (`backend/app/api/deps.py`)**
   - Access to salary collection accounts, destination creation, and automated split execution requires a verified email, completed profile setup, approved identity check, and approved biometric liveness check.

5. **Responsive Frontend SPA (`frontend/src/`)**
   - Built with React, TypeScript, and Tailwind CSS across `/dashboard`, `/destinations` (`/wallets`, `/beneficiaries`), `/split-rules`, `/transactions`, `/salary-account`, `/kyc`, `/kyc/approved`, and `/settings`.
   - Biometric KYC supports live webcam capture as well as JPG/PNG selfie upload fallback so Dojah liveness works seamlessly on devices without a camera.

---

## Prerequisites

- **Python** `>= 3.12`
- **Node.js** `>= 20` and **npm**
- **PostgreSQL** running locally (or reachable via `DATABASE_URL`)

---

## Setup Instructions

### 1. Environment Variables

Copy the example configuration at the repository root and update values for your environment:

```powershell
Copy-Item .env.example .env
```

Key settings in `.env`:

- **Database & Auth:**
  - `DATABASE_URL` — PostgreSQL connection string (e.g. `postgresql+psycopg2://postgres:postgres@localhost:5432/paysplit`)
  - `JWT_SECRET_KEY` — signing secret (must be overridden to 32+ random characters in production)
- **Payments (`mock` or `paystack`):**
  - Set `PAYMENT_PROVIDER=mock` for offline simulation, **or** set `PAYMENT_PROVIDER=paystack` with your Paystack keys (`PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, `PAYSTACK_PREFERRED_BANK`).
- **KYC (`mock` or `dojah`):**
  - Set `KYC_PROVIDER=dojah` and `DOJAH_MODE=mock` for local simulation (sandbox test BVN `22222222222`, NIN `70123456789`), **or** set `DOJAH_MODE=sandbox` / `live` with `DOJAH_APP_ID` and `DOJAH_SECRET_KEY`.
- **Email (`auto`, `console`, `smtp`, or `termii`):**
  - `EMAIL_PROVIDER=auto` uses SMTP when `SMTP_HOST` is configured, or logs verification codes to the console in development.

### 2. Backend Setup

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m alembic upgrade head
```

> On macOS/Linux, activate the virtual environment with `source .venv/bin/activate`.

### 3. Frontend Setup

```powershell
cd frontend
npm install
```

---

## How to Run

### Option A: One-Command Dev Script (Windows PowerShell)

From the repository root, run `dev.ps1` to apply pending Alembic migrations and start both FastAPI (`http://127.0.0.1:8000`) and Vite (`http://localhost:5173`):

```powershell
.\dev.ps1
```

### Option B: Run Backend and Frontend Separately

**Terminal 1 — Backend (FastAPI):**

```powershell
cd backend
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --reload-dir app --host 127.0.0.1 --port 8000
```

**Terminal 2 — Frontend (Vite):**

```powershell
cd frontend
npm run dev
```

Once both servers are running, open **`http://localhost:5173`** in your browser. Interactive API docs are available at **`http://127.0.0.1:8000/docs`**.

---

## Testing & Verification

### Backend Automated Tests (`pytest`)

From `backend/`:

```powershell
.\.venv\Scripts\pytest.exe -v
```

Run targeted provider/engine suites:

```powershell
.\.venv\Scripts\pytest.exe tests/test_paystack_provider.py tests/test_dojah_kyc.py tests/test_kyc.py tests/test_salary.py tests/test_split_engine.py tests/test_config.py -v
```

### Frontend Typecheck & Production Build

From `frontend/`:

```powershell
npm run typecheck
npm run build
```

---

## Project Structure

```text
PaySplit/
├── backend/
│   ├── alembic/                # Database migrations
│   ├── app/
│   │   ├── api/                # FastAPI routers & auth/KYC dependencies
│   │   ├── core/               # Settings validation, DB session, security, rate limits
│   │   ├── models/             # SQLAlchemy ORM models (users, kyc, wallets, ledger, splits)
│   │   ├── providers/          # PaymentProvider (Mock, Paystack) & KycProvider (Mock, Dojah)
│   │   ├── schemas/            # Pydantic request/response contracts
│   │   ├── services/           # Business services (ledger, split engine, Paystack, KYC, email)
│   │   └── main.py             # FastAPI app entrypoint
│   ├── tests/                  # Unit & PostgreSQL-backed integration tests
│   ├── pyproject.toml
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── api/                # Typed REST API clients
│   │   ├── components/         # Shared layout, modals, and UI primitives
│   │   ├── context/            # Auth context & session persistence
│   │   ├── pages/              # Dashboard, Destinations, Split Rules, KYC, Salary Account, Settings
│   │   └── utils/              # Formatting & input validation helpers
│   ├── package.json
│   └── vite.config.ts          # Dev proxy to backend API on port 8000
├── .env.example                # Sample environment variables
├── dev.ps1                     # Local Windows startup script (migrations + API + Vite)
└── README.md
```
