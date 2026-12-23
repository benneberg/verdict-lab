# Verdict Lab 🧪

[![CI Pipeline](https://github.com/benneberg/verdict-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/benneberg/verdict-lab/actions)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue.svg?logo=typescript)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19.0-61dafb.svg?logo=react)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-4.21-000000.svg?logo=express)](https://expressjs.com/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-38bdf8.svg?logo=tailwindcss)](https://tailwindcss.com/)
[![Vite](https://img.shields.io/badge/Vite-6.2-646cff.svg?logo=vite)](https://vitejs.dev/)
[![Vitest](https://img.shields.io/badge/Tested_with-Vitest-6e9f18.svg?logo=vitest)](https://vitest.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

[Demo](https://benneberg.github.io/verdict-lab/) — Client-side interactive preview hosted on GitHub Pages (runs the deterministic mock engine without server credentials).

> **Empirical Prompt Engineering & LLM Behavioral Evaluation Workbench**

Verdict Lab is a full-stack developer workbench designed to bring scientific rigor, repeatable benchmarking, and bias-aware evaluation to prompt engineering and LLM application development.

Rather than relying on informal "eyeball checks" or subjective qualitative impressions, Verdict Lab enables AI engineers and researchers to formulate testable hypotheses, isolate prompt variables, run side-by-side pairwise comparisons, and score model completions using a configurable panel of automated LLM judges (the **JDay Consensus Engine**).

---

## Table of Contents

- [The Problem To Solve](#the-problem-to-solve)
- [Core Capabilities](#core-capabilities)
- [Architecture & Tech Stack](#architecture--tech-stack)
- [Quick Start](#quick-start)
- [Offline / Mock Evaluation Mode](#offline--mock-evaluation-mode)
- [Evaluation Cache Layer](#evaluation-cache-layer)
- [Environment Configuration](#environment-configuration)
- [Application Views & Workflow](#application-views--workflow)
- [API Gateway Reference](#api-gateway-reference)
- [Verification & Testing](#verification--testing)
- [Deploy to GitHub Pages (Demo Mode)](#deploy-to-github-pages-demo-mode)
- [Local Firebase Emulator](#local-firebase-emulator)
- [Canonical Documentation](#canonical-documentation)

---

## The Problem To Solve

Optimizing system instructions and user prompt templates for production AI applications often suffers from several recurring failure modes:

1. **Rater & Style Bias**: Individual evaluators (and individual LLM judges) frequently prefer outputs matching their own stylistic quirks or verbosity, obscuring true performance regressions.
2. **Position Bias**: Automated judges often favor whichever candidate response appears first in the evaluation prompt context.
3. **Uncontrolled Variables**: Changing multiple sentences, system instructions, and variables simultaneously prevents teams from identifying the root cause of an output improvement or regression.
4. **Lack of Repeatable Test Suites**: Without reusable test cards, teams struggle to re-run historical benchmarks when foundation models are updated or deprecated.

Verdict Lab solves these challenges through **structured test card authoring**, **independent variable tagging**, **Git-style prompt version diffing**, and **multi-judge consensus voting** with weighted multi-metric rubrics and configurable tiebreaking.

---

## Core Capabilities

### 1. Pairwise Execution Arena (`/`)
- Run candidate prompt variations (Variant A vs. Variant B) side-by-side in real time.
- Substitute `{variable}` placeholders manually or run zero-variable protocols directly.
- Select consensus panels from Gemini models (`gemini-3.1-pro-preview`, `gemini-3.5-flash`, `gemini-2.5-flash`).
- Built-in indicators for cached verdicts, offline simulation runs, and tiebreaker resolutions.

### 2. JDay Multi-Judge Consensus Engine & Configurable Tiebreakers
- Dispatch candidate responses concurrently to a configurable multi-model jury.
- Enforce structured JSON evaluation schemas (`winner`, `confidence`, `scores`, `bias_flags`, `reasoning`).
- Synthesize majority vote tallies and compute inter-rater agreement metrics.
- Active bias normalization instructs judges to avoid position bias, verbosity bias, and superficial formatting preference.
- **Configurable Tiebreaker Logic** (selected in **Settings**):
  - **Keep Tie (`keep_tie`)**: Preserves split consensus outcomes as `Tie`.
  - **Weighted Rubric Delta (`weighted_rubric`)**: Breaks split votes deterministically using normalized weighted rubric scores.
  - **Escalate to Pro Judge (`escalate_pro`)**: Invokes `gemini-3.1-pro-preview` as a tiebreaking arbiter when primary judges deadlock.

### 3. Test Lab & Protocol Studio (`/lab`)
- Design reusable test protocols ("Test Cards") with structured hypotheses, independent variable tags, and prompt templates.
- Define weighted scoring rubrics across custom dimensions with drag-and-drop ordering.
- Syntax-highlighting `PromptEditor` with real-time variable extraction, unbalanced-brace warnings, and live preview simulation.

### 4. Visual Version History & Diffing
- Every update to an owned protocol archives the previous state in `test_card_versions`.
- Inspect prompt iterations side-by-side with line-by-line additions and deletions, or restore any earlier snapshot.

### 5. High-Throughput Batch Evaluator
- Upload or paste JSON array datasets directly in the Arena.
- Executes row-by-row completions and consensus evaluations with live progress tracking and Firestore persistence.

### 6. Distributed Redis & In-Memory Evaluation Cache
- Deterministic SHA-256 payload hashing of `(variantA, variantB, hypothesis, rubric, models, tiebreakerStrategy)` tuples.
- Uses **Redis** (`ioredis`) automatically when `REDIS_URL` is configured, falling back seamlessly to an **in-memory LRU cache** (500 entries, 1-hour TTL) when offline or unconfigured.
- Telemetry endpoints (`GET /api/cache/stats`, `POST /api/cache/clear`) and cache bypass headers (`X-Bypass-Cache: true`).

### 7. Offline Demonstration & Mock Mode
- Full feature exploration without requiring a live `GEMINI_API_KEY`.
- Heuristic mock engine returns deterministic, schema-valid jury verdicts, synthetic inference responses, and tiebreaker simulations.
- Interactive toggle in the **Arena** and **Settings** views.

### 8. Model Benchmarks (`/benchmarks`), History (`/history`), & Registry (`/registry`)
- **Protocol Registry**: Browse curated starter blueprints and public user protocols, preview specifications, export JSON, or import into your Test Lab.
- **Benchmarks**: Inspect judge win/decisive rates and confidence statistics aggregated across completed evaluations.
- **History**: Filter saved evaluations by winner, judge model, protocol, and date range, inspect full judge rationales, and export experiment JSON.

### 9. Real-Time Broadcast Sync
- Optional Supabase Realtime broadcast channel (`experiment:complete`) to synchronize experiment completion notifications across open sessions.

---

## Architecture & Tech Stack

```
┌──────────────────────────────────────────────────────────────┐
│                       Browser Client                         │
│   React 19 (SPA) + Vite 6 + Tailwind CSS v4 + Zustand Store  │
└───────────────┬────────────────────────────────┬─────────────┘
                │                                │
       HTTP API Requests                 Firestore Reads /
     (/api/evaluate, /api/inference)      Realtime Sync
                │                                │
┌───────────────▼───────────────┐                │
│     Express API Gateway       │                │
│  (Node.js / tsx on Port 3000) │                │
│  - Helmet Security Headers    │                │
│  - Rate Limiting (express)    │                │
│  - Redis / LRU Eval Cache     │                │
│  - Configurable Tiebreakers   │                │
│  - Offline Mock Engine        │                │
│  - Isolated GEMINI_API_KEY    │                │
└───────┬───────────────┬───────┘                │
        │               │                        │
 Google GenAI SDK  Redis (optional)              │
 (@google/genai)   or In-Memory LRU              │
        │               │                        │
┌───────▼───────┐ ┌─────▼────────┐   ┌───────────▼─────────────┐
│ Gemini Models │ │ Cache Store  │   │    Firebase Firestore   │
│ - 3.1 Pro     │ │ SHA-256 Keys │   │  - test_cards           │
│ - 3.5 Flash   │ │ 1h TTL       │   │  - test_card_versions   │
│ - 2.5 Flash   │ │              │   │  - experiments          │
└───────────────┘ └──────────────┘   └─────────────────────────┘
```

- **Frontend**: React 19, TypeScript, Vite 6, Tailwind CSS v4, Motion, Lucide Icons, Zustand
- **Backend Gateway**: Express 4, Node.js, `@google/genai` SDK, `ioredis`, `helmet`, `express-rate-limit`
- **Persistence & Realtime**: Firebase Firestore (with schema-validated `firestore.rules`), Supabase Realtime (optional)
- **Testing & Quality**: Vitest 4, Supertest (with mocked `@google/genai` live SDK integration tests), ESLint security-rules plugin

For comprehensive architectural specifications, consult [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Create a `.env` file in the project root based on `.env.example`:
```env
GEMINI_API_KEY=your_google_gemini_api_key_here
REDIS_URL=
```
> **Security Note**: `GEMINI_API_KEY` and `REDIS_URL` are loaded exclusively by the backend Node.js process and are never exposed to the client-side bundle.

### 3. Start Development Server
```bash
npm run dev
```
The server starts at `http://localhost:3000` (binding to `0.0.0.0:3000`).

---

## Offline / Mock Evaluation Mode

Verdict Lab includes a deterministic simulation engine that lets you test and demonstrate the full application without a Gemini API key.

- **Enable via UI**: Toggle **Offline Mock Mode** in **Settings** (`/profile`) or switch directly from the banner in **Arena**.
- **Enable via Header**: Pass `X-Mock-Mode: true` on requests to `/api/evaluate` or `/api/inference`.
- **Enable via Query**: Add `?mock=true` to API requests.

---

## Evaluation Cache Layer

To avoid redundant LLM calls and reduce token spend during prompt iteration, the Express gateway computes a canonical SHA-256 hash of each evaluation request.

- **Distributed or Local**: Automatically uses Redis when `REDIS_URL` is provided and reachable, otherwise uses an in-memory LRU cache cleanly without interruption.
- **Cache Header**: Responses set `X-Cache: HIT` or `X-Cache: MISS`.
- **Bypass Cache**: Send `X-Bypass-Cache: true` to force a fresh model evaluation.
- **Cache Telemetry**: Inspect active backend (`redis` or `memory`), hit ratio, and entries via `GET /api/cache/stats` or in **Settings** (`/profile`).
- **Flush Cache**: Send `POST /api/cache/clear` or click **Flush Cache** in **Settings**.

---

## Environment Configuration

| Variable | Location | Description |
|---|---|---|
| `GEMINI_API_KEY` | Server (`.env`) | **Required for live mode**. Google Gemini API key used by backend evaluation and inference endpoints. |
| `REDIS_URL` | Server (optional) | Redis connection string (e.g. `redis://localhost:6379`) for distributed evaluation caching. Falls back to in-memory LRU when omitted. |
| `VITE_SUPABASE_URL` | Client (optional) | Supabase project URL for cross-window real-time experiment broadcast notifications. |
| `VITE_SUPABASE_ANON_KEY` | Client (optional) | Supabase public anon key for real-time pub/sub channels. |

---

## Application Views & Workflow

| Route | View Name | Description |
|---|---|---|
| `/` | **Arena** | Pairwise execution workbench. Run single prompts or JSON batch datasets with multi-judge consensus. |
| `/lab` | **Test Lab** | Author and version test protocols with hypotheses, independent variables, and weighted rubrics. |
| `/registry` | **Registry** | Browse, filter, preview, export, and import curated and shared evaluation protocols. |
| `/benchmarks` | **Benchmarks** | View aggregated model decisive rates, ties, and inter-rater confidence statistics. |
| `/history` | **History** | Filter saved experiment runs, inspect judge rationales and tiebreakers, and export JSON. |
| `/profile` | **Settings** | Configure tiebreaker strategy, offline mock mode, and Redis/in-memory cache telemetry. |
| `/about` | **Guide & FAQ** | Interactive system brief, operational manual, and frequently asked questions. |

---

## API Gateway Reference

The Express server exposes REST endpoints under `/api/` protected by `helmet`, rate limiting, and schema validation (open for streamlined local testing):

### 1. `POST /api/evaluate`
Executes multi-judge consensus evaluation across two prompt completions.
- **Rate Limit**: 30 requests/minute per IP
- **Cache Behavior**: Checks Redis / in-memory SHA-256 cache; returns `X-Cache: HIT` on identical tuples.
- **Request Body**:
  ```json
  {
    "variantA": "Output text from prompt version A...",
    "variantB": "Output text from prompt version B...",
    "hypothesis": "Structured JSON format reduces hallucination",
    "rubric": {
      "Accuracy": { "max": 10, "weight": 0.5 },
      "Conciseness": { "max": 10, "weight": 0.5 }
    },
    "models": ["gemini-3.5-flash", "gemini-3.1-pro-preview"],
    "tiebreakerStrategy": "weighted_rubric",
    "mockMode": false
  }
  ```
- **Response**:
  ```json
  {
    "winner": "A",
    "confidence": 1.0,
    "majority_vote_tally": { "A": 2, "B": 0, "Tie": 0 },
    "scores": {
      "A": { "Accuracy": 9.5, "Conciseness": 9.0 },
      "B": { "Accuracy": 7.0, "Conciseness": 6.5 }
    },
    "bias_flags": [],
    "reasoning": "[Judge gemini-3.5-flash]: Variant A strictly adhered to...",
    "inter_rater_reliability": 1.0,
    "judges": ["gemini-3.5-flash", "gemini-3.1-pro-preview"],
    "cached": false,
    "isMock": false
  }
  ```

### 2. `POST /api/inference`
Executes single-model completion with allowlisted hyperparameters (`temperature`, `topP`, `topK`, `maxOutputTokens`).

### 3. `GET /api/cache/stats`
Returns cache metrics (`hits`, `misses`, `size`, `hitRatio`, `evictions`, `backend`, `redisConnected`).

### 4. `POST /api/cache/clear`
Flushes cached evaluation entries (both Redis prefix keys when connected and local LRU store).

### 5. `GET /api/leaderboard`
Returns anonymized benchmark aggregates across models evaluated in the active gateway session.

---

## Verification & Testing

Verdict Lab includes unit tests and mocked `@google/genai` Express integration tests powered by Vitest and Supertest:

```bash
# Run all tests (unit + gateway integration)
npm run test

# Run Supertest API gateway integration tests only
npm run test:integration

# Run JDay consensus math & ReDoS unit tests only
npm run test:unit

# Lint TypeScript and Firestore security rules
npm run lint
npx eslint firestore.rules

# Compile production build (Vite + esbuild server bundle)
npm run build

# Start production server
npm run start
```

---

## Deploy to GitHub Pages (Demo Mode)

Verdict Lab builds cleanly as a static client-side demo for **GitHub Pages** via [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml):

- **Zero-Server Static Demo**: GitHub Pages serves the pre-compiled SPA from `dist/`.
- **Client-Side Simulation Engine**: Without an Express backend, Verdict Lab runs `mockEngine.ts` deterministically in the browser.
- **SPA Routing**: Uses `HashRouter` and `404.html` fallback redirection to support deep links and refreshes on subpaths.

To test the static Pages build locally:
```bash
npm run build:pages
npm run preview
```

---

## Local Firebase Emulator

For offline development and Firestore security rules verification (`firebase.json` defines Firestore on port `8080`, Auth on `9099`, and Emulator UI on `4000`):

```bash
# Start local Firestore and Auth emulators
npm run emulators:start

# Execute test suite against the local Firestore emulator
npm run emulators:exec
```

---

## Canonical Documentation

- **[ARCHITECTURE.md](./ARCHITECTURE.md)**: System design, cache & tiebreaker specifications, Firestore schemas, and architectural invariants.
- **[CONTRIBUTING.md](./CONTRIBUTING.md)**: Development workflow, coding standards, and verification commands.
- **[SECURITY.md](./SECURITY.md)**: Security boundaries, Firestore rules enforcement, secret isolation, and vulnerability reporting.
