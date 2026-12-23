# Security Policy: Verdict Lab 🛡️

Verdict Lab maintains strict boundaries around credentials, user experiment data, and input handling across its client SPA, Express API gateway, and Firebase Firestore persistence layer.

---

## 1. Supported Versions

| Version | Supported |
|---|---|
| `1.0.x` / `main` branch | ✅ Yes |
| Earlier snapshots | ❌ No |

---

## 2. Core Security Architecture & Invariants

### 2.1 Server-Side Secret Isolation
- **Credential Containment**: `GEMINI_API_KEY` and `REDIS_URL` are read exclusively by the backend Node.js server (`server.ts`, `src/server/evalCache.ts`). Neither variable is prefixed with `VITE_` or included in the Vite client bundle.
- **API Proxy Design**: Browser clients submit inference and evaluation payloads to `/api/evaluate` and `/api/inference`. In v1.0, `/api/*` routes remain open without mandatory Bearer auth to simplify local testing and evaluation workflows, while protecting private server credentials, enforcing schema caps, and applying IP rate limits.

### 2.2 Firestore Authorization & Schema Enforcement
- **Cryptographic UID Ownership**: `firestore.rules` uses `request.auth.uid` to restrict all private reads, writes, and deletes (`experiments`, private `test_cards`, and `test_card_versions`) strictly to the authenticated owner (`ownerId`).
- **Field & Type Allowlists**: `isValidTestCard`, `isValidTestCardVersion`, and `isValidExperiment` validate required keys, `hasOnly(...)` key allowlists, string length ceilings, timestamp equality (`request.time`), immutable `ownerId`/`createdAt`, and document ID regex constraints (`^[a-zA-Z0-9_-]+$`).
- **Update & Immutability Controls**: `test_card_versions` and `experiments` disallow updates (`allow update: if false`), and `test_cards` restricts updates via `affectedKeys().hasOnly(...)` while verifying version provenance.
- **Automated Rules Linting**: Rules are continuously checked with `@firebase/eslint-plugin-security-rules` via `npx eslint firestore.rules`.

### 2.3 Rate Limiting & Resource Exhaustion Defense
- **Global API Limiter**: Routes under `/api/` apply `express-rate-limit` (120 requests/minute per IP) with reverse-proxy-aware IP extraction (`trust proxy = 1` + `ipKeyGenerator`).
- **AI Evaluation Limiter**: `/api/evaluate` and `/api/inference` enforce a 30 requests/minute per IP cap.
- **Query Bounds**: Client Firestore listeners enforce explicit `limit(50)` / `limit(100)` caps, and server benchmarks aggregate anonymized in-session statistics via `/api/leaderboard`.

### 2.4 Input Schema Validation & Hyperparameter Allowlisting
- **Payload Caps**: Express caps JSON payloads at `1mb` (`express.json({ limit: "1mb" })`).
- **Input Limits**: Prompts and variants are capped at `50,000` characters, hypotheses at `5,000` characters, system instructions at `15,000` characters, rubric metrics at `15`, and concurrent judges at `3`.
- **Allowlisted Inference Config**: `/api/inference` explicitly copies only `temperature`, `topP`, `topK`, and `maxOutputTokens` from client `config` payloads.
- **Validated Tiebreakers**: `tiebreakerStrategy` must match `keep_tie`, `weighted_rubric`, or `escalate_pro`.

### 2.5 ReDoS Resilience & Defensive HTTP Headers
- Template variable substitution escapes all regex metacharacters (`escapeRegex`) before constructing dynamic `RegExp` instances, verified by unit tests in `src/tests/JDay.test.ts`.
- `helmet` registers `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, and cross-origin resource isolation while preserving iframe compatibility.
- Upstream SDK errors are logged server-side and returned as sanitized error responses without stack traces.

---

## 3. Reporting a Vulnerability

If you discover a security vulnerability in Verdict Lab:

1. **Do NOT open a public GitHub issue** with exploit details.
2. Report the finding privately to the repository maintainers via GitHub Security Advisories or direct maintainer contact.
3. Include a description of the impact, minimal reproduction steps, and affected file references.
4. Maintainers will review and coordinate remediation prior to public disclosure.
