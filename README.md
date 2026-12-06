# CivicProof

Tamper-evident government scheme compliance platform combining deterministic eligibility evaluation, Gemini policy/document extraction, SD-JWT selective disclosure verification, and SHA-256 hash-chained PostgreSQL audit logs.

## Key Capabilities

- **Policy Rulebook Studio:** Compiles raw government policy circulars into structured, deterministic rulebooks and stores SHA-256 hashed `PUBLISHED` versions.
- **SD-JWT Selective Disclosure Verification:** Validates compact SD-JWT disclosures (`<jwt>~<disclosure>~...`) and optional `cnf.jwk` holder binding (`lib/sdjwt.mjs`), giving cryptographically disclosed claims precedence over OCR/text extraction.
- **Deterministic Evaluation & Contradiction Routing:** Evaluates verified claims against self-declared answers and routes applications into `FAST_TRACK`, `EXCEPTION_DESK`, or `INELIGIBLE`.
- **Tamper-Evident Audit Chain:** Records every evaluation and officer decision (`APPROVED`, `REJECTED`, `RETURNED`) in an append-only, hash-chained `audit_events` table (`prev_event_hash` -> `event_hash`) verifiable via `/api/audit/verify`.
- **Built-In Web Dashboard:** Serves `civicproof-dashboard.html` directly at `/` for citizens, officers, policy admins, and auditors.

## Project Structure

```text
civicproof/
├── server.mjs                  # HTTP API server, UI route (/), env validation, graceful shutdown
├── civicproof-dashboard.html   # Single-file 4-tab web dashboard
├── package.json                # Node ESM configuration & npm scripts
├── lib/
│   ├── audit.mjs               # PostgreSQL pool & hash-chained audit event logger
│   ├── evaluator.mjs           # Deterministic rule evaluation & contradiction engine
│   ├── gemini.mjs              # Gemini rulebook & citizen claim extraction
│   ├── pipeline.mjs            # End-to-end compile, submit, and officer decision workflows
│   └── sdjwt.mjs               # SD-JWT digest & holder key binding verifier
└── scripts/                    # Standalone test & DB inspection scripts
```

## Prerequisites

- **Node.js** v22+ (tested on Node v24)
- **PostgreSQL** (e.g., Neon) with `policy_rulebooks`, `citizens`, `applications`, and `audit_events` tables
- **Gemini API Key**

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Create a `.env` file in the project root:
   ```env
   DATABASE_URL=postgresql://user:password@your-neon-host/dbname?sslmode=verify-full
   GEMINI_API_KEY=your_gemini_api_key_here
   PORT=3000
   ```

3. **Start the server:**
   ```bash
   npm start
   ```
   Open `http://localhost:3000/` in your browser.

## API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Serves the CivicProof web dashboard |
| `GET` | `/health` | Database connectivity & service health check |
| `GET` / `POST` | `/api/rulebooks` | List rulebooks or compile & publish a new policy rulebook |
| `GET` / `POST` | `/api/citizens` | List or register citizens (with optional `holder_jwk`) |
| `GET` / `POST` | `/api/applications` | List applications or submit & evaluate a new application |
| `GET` | `/api/applications/:id` | Fetch application details and ordered audit events |
| `POST` | `/api/applications/:id/decision` | Record an officer decision (`APPROVED`, `REJECTED`, `RETURNED`) |
| `GET` | `/api/audit/verify` | Verify SHA-256 hash linkage across all `audit_events` |

## Verification Scripts

```bash
node scripts/test-sdjwt.mjs
npm run test:eval
npm run test:pipeline
```
