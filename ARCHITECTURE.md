# Verdict Lab — Architecture Specification 🏛️

> **Authoritative Technical Architecture Document**  
> **Version**: 1.0  
> **System Target**: Verdict Lab (React 19 + Express 4 + Google GenAI + Redis / LRU Cache + Firebase Firestore)

---

## 1. System Overview

Verdict Lab is a full-stack single-page application (SPA) backed by a Node.js/Express API gateway. It provides an empirical workbench for prompt engineering, pairwise LLM behavioral testing, configurable tiebreaking, and multi-judge consensus evaluation.

### High-Level Topology

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                             Client Application                              │
│                                                                             │
│  React 19 SPA (Vite 6)                                                      │
│  ├── Persistent Shell & HashRouter (App.tsx, Layout.tsx)                    │
│  ├── Local Preferences & Mock/Tiebreaker State (Zustand: useStore)          │
│  ├── Interactive Views (Arena, TestLab, Registry, Benchmarks, History)      │
│  └── Client Services (geminiService, metricsService)                        │
└─────────────────────────┬───────────────────────────────────┬───────────────┘
                          │ HTTP API                          │ Firestore SDK
                          │ (/api/*)                          │ (User-Scoped Reads/Writes)
┌─────────────────────────▼──────────────────────────┐        │
│                Express API Gateway                 │        │
│                                                    │        │
│  Node.js Runtime (Port 3000, Host 0.0.0.0)         │        │
│  ├── Security Headers (helmet)                     │        │
│  ├── Rate Limiting (express-rate-limit)            │        │
│  ├── Eval Cache (Redis via ioredis + LRU Fallback) │        │
│  ├── JDay Consensus Engine + Tiebreaker Resolver   │        │
│  ├── Offline Mock Engine (Deterministic Sim)       │        │
│  ├── Input Schema Validation & Payload Limits      │        │
│  ├── In-Memory Anonymized Leaderboard Aggregator   │        │
│  └── Vite Dev Middleware / Static Production Serve │        │
└──────────────┬───────────────────────────┬─────────┘        │
               │ Google GenAI              │ Optional Redis   │
               │ SDK (@google/genai)       │ (REDIS_URL)      │
┌──────────────▼──────────────┐ ┌──────────▼──────────┐ ┌─────▼──────────────────────┐
│     Google Gemini Engine    │ │  Distributed Cache  │ │     Firebase Firestore     │
│                             │ │                     │ │                            │
│  - gemini-3.1-pro-preview   │ │  verdict_lab:eval:* │ │  - test_cards              │
│  - gemini-3.5-flash         │ │  SHA-256 Digest     │ │  - test_card_versions      │
│  - gemini-2.5-flash         │ │  1h TTL             │ │  - experiments             │
│  Private GEMINI_API_KEY     │ │                     │ │  Enforced: firestore.rules │
└─────────────────────────────┘ └─────────────────────┘ └────────────────────────────┘
```

---

## 2. System Components

### 2.1 Backend API Gateway (`server.ts`)
The Express 4 backend serves five core operational responsibilities:
1. **API Gateway & Credential Isolation**: Keeps `GEMINI_API_KEY` and `REDIS_URL` strictly inside the Node.js runtime process.
2. **Evaluation Cache Layer (`src/server/evalCache.ts`)**: Generates SHA-256 digests of canonicalized evaluation tuples. Uses Redis (`ioredis`) when `REDIS_URL` is configured and ready, automatically falling back to an in-memory LRU cache (`500` entries, `1h` TTL) when Redis is absent or unreachable.
3. **JDay Consensus & Tiebreaker Resolution**: Aggregates parallel judge verdicts and resolves deadlocks via `keep_tie`, `weighted_rubric`, or `escalate_pro`.
4. **Offline Mock Engine (`src/server/mockEngine.ts`)**: Evaluates candidate outputs deterministically when `mockMode` / `X-Mock-Mode: true` is active or on static builds without a backend.
5. **Vite Middleware & Production Hosting**: Mounts Vite in middleware mode during development and serves `dist/` with an SPA fallback in production, bundled into `dist/server.cjs` via `esbuild`.

**Network Invariants**:
- Express binds strictly to `0.0.0.0:3000`.
- `app.set("trust proxy", 1)` enables accurate client IP extraction behind reverse proxies (`X-Forwarded-For` / `Forwarded`) for `express-rate-limit`.
- `/api/*` endpoints intentionally remain open without mandatory Bearer token rejection to streamline local testing while enforcing input validation, rate limits, and defensive HTTP headers.

### 2.2 Frontend SPA (`src/`)
Built with React 19 and Vite 6:
- **Routing**: `HashRouter` in `src/App.tsx` ensures compatibility with both Node/Express hosting and static subpath hosting (GitHub Pages).
- **State Store**: Zustand store (`src/store/useStore.ts`) persists user session metadata, `mockMode`, and `tiebreakerStrategy` in `localStorage`.
- **Styling**: Tailwind CSS v4 (`@import "tailwindcss";`) with `Plus Jakarta Sans` + `JetBrains Mono` typography and `.tabular-metrics` for aligned numeric columns.
- **Realtime Sync (Optional)**: `src/lib/realtime.ts` integrates optional Supabase Realtime broadcast channels (`experiment:complete`) when `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are supplied.

---

## 3. The JDay Multi-Judge Consensus & Tiebreaker Pipeline

### 3.1 Request Flow (`POST /api/evaluate`)
1. **Validation**: Rejects missing/empty variants, inputs over `50,000` characters, hypotheses over `5,000` characters, rubrics exceeding `15` metrics, malformed metric specs, or unknown `tiebreakerStrategy` values (`400`).
2. **Cache Lookup**: Hashes `{ variantA, variantB, hypothesis, rubric, models, tiebreakerStrategy }` into a SHA-256 digest and checks Redis/LRU unless `X-Bypass-Cache: true` is set. Cache hits return `X-Cache: HIT` and `cached: true`.
3. **Mode Selection**: Runs `generateMockEvaluation()` if `mockMode` / `X-Mock-Mode: true` is active. Otherwise requires `GEMINI_API_KEY` (`500` if absent).
4. **Concurrent Judge Execution**: Dispatches up to `3` judge models in parallel via `@google/genai` (`ai.models.generateContent`) with structured `Type.OBJECT` response schemas. Partial judge failures are tolerated if at least one judge succeeds; total failure returns `502`.
5. **Consensus Tallying**:
   - Counts `A`, `B`, and `Tie` votes; averages per-metric scores across responding judges; collects unique `bias_flags`.
   - Majority winner requires strictly greater votes than both alternatives; otherwise initial consensus is `"Tie"`.
6. **Tiebreaker Resolution** (when initial consensus is `"Tie"`):
   - **`keep_tie`** (default): Preserves `"Tie"`.
   - **`weighted_rubric`**: Computes normalized weighted sums across rubric metrics (`sum((score / max) * weight) / sum(weight)`). Breaks deadlock in favor of the higher-scoring variant and attaches `tiebreakerApplied`.
   - **`escalate_pro`**: Dispatches a tiebreaking evaluation call to `gemini-3.1-pro-preview` with an explicit tiebreak directive, updates the tally and judge list, and attaches `tiebreakerApplied`.
7. **Caching & Telemetry**: Stores the verdict in Redis/LRU, records anonymized judge performance in the session leaderboard map, and returns `X-Cache: MISS`.

### 3.2 Bias Mitigation Directives
Judge system prompts instruct evaluators to normalize writing style, review both variants twice to counter position bias, and ignore fluff/verbosity padding.

---

## 4. Persistence & Firestore Security Schemas

All persistent user data resides in Firebase Firestore across three collections governed by `firebase-blueprint.json` and `firestore.rules`:

### 4.1 `test_cards`
Stores A/B evaluation protocols. Readable when `isPublic == true` or `ownerId == request.auth.uid`; mutable only by the authenticated owner with strict field allowlists, length caps, and immutable `ownerId` / `createdAt`.

```typescript
interface TestCard {
  name: string;
  description?: string;
  hypothesis: string;
  independent_variable: string;
  variants: Array<{ id: string; label: string; prompt_template: string }>;
  evaluation_rubric: Record<string, { max: number; weight: number }>;
  input_schema?: Record<string, any>;
  ownerId: string;
  authorName?: string;
  isPublic?: boolean;
  version?: number;
  parentCardId?: string;
  createdAt: Timestamp;
  updatedAt?: Timestamp;
}
```

### 4.2 `test_card_versions`
Immutable version snapshots created whenever an owner saves edits to an existing `test_cards` document. Updates are disabled (`allow update: if false`); creation verifies parent card ownership via `get(...)`.

```typescript
interface TestCardVersion {
  testCardId: string;
  version: number;
  ownerId: string;
  isPublic?: boolean;
  data: {
    name: string;
    description?: string;
    hypothesis: string;
    independent_variable: string;
    variants: Array<{ id: string; label: string; prompt_template: string }>;
    evaluation_rubric: Record<string, any>;
    input_schema?: Record<string, any>;
    isPublic?: boolean;
  };
  createdAt: Timestamp;
}
```

### 4.3 `experiments`
Immutable historical evaluation runs strictly scoped to `request.auth.uid == resource.data.ownerId` for reads and deletes (`allow update: if false`).

```typescript
interface Experiment {
  testCardId: string;
  input: Record<string, any>;
  results: Record<string, string>;
  verdict: Record<string, any>;
  judges?: string[];
  batchIndex?: number;
  ownerId: string;
  createdAt: Timestamp;
}
```

---

## 5. Testing & Verification Architecture

The Vitest suite in `src/tests/` covers:
- **`src/tests/JDay.test.ts`**: Consensus majority voting, agreement calculation, ReDoS-safe template interpolation (`escapeRegex`), and placeholder extraction.
- **`src/tests/api.test.ts`**: Supertest Express gateway integration suite covering:
  - Health and cache telemetry endpoints (`/api/health`, `/api/cache/stats`, `/api/cache/clear`)
  - Input validation (`400`) and missing API key errors (`500`)
  - Mocked `@google/genai` live consensus aggregation, partial judge failure tolerance, all-judge `502` failures, hyperparameter allowlisting on `/api/inference`, and all tiebreaker strategies (`keep_tie`, `weighted_rubric`, `escalate_pro`)
  - Cache hits, misses, tiebreaker cache-key separation, `X-Bypass-Cache`, and Redis fallback behavior
  - Reverse proxy header handling and anonymized leaderboard stats
- **Security Rules Linting**: `eslint.config.mjs` runs `@firebase/eslint-plugin-security-rules` against `firestore.rules`.
