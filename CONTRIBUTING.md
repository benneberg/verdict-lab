# Contributing to Verdict Lab 🧪

Thank you for your interest in contributing to **Verdict Lab**! We welcome contributions to keep empirical prompt engineering and LLM behavioral testing reliable, well-tested, and clean.

---

## 1. Prerequisites

- **Node.js**: Version 22.x LTS recommended
- **npm**: Version 9.x or higher
- **Google Gemini API Key** (Optional): Obtain a key from [Google AI Studio](https://aistudio.google.com/) for live evaluations, or use **Offline Mock Mode** without an API key.
- **Redis** (Optional): Only needed if testing distributed caching (`REDIS_URL`). Without it, the server uses its built-in in-memory LRU cache automatically.

---

## 2. Getting Started

1. **Clone the repository**:
   ```bash
   git clone https://github.com/benneberg/verdict-lab.git
   cd verdict-lab
   ```

2. **Install dependencies**:
   ```bash
   npm install
   ```

3. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Optionally set `GEMINI_API_KEY` (and `REDIS_URL` if using Redis) in `.env`.

4. **Start the development server**:
   ```bash
   npm run dev
   ```
   The workbench boots at `http://localhost:3000`.

---

## 3. Codebase Structure

```
├── server.ts                    # Express API gateway & Vite dev middleware
├── firebase.json                # Firebase emulator suite configuration
├── firebase-blueprint.json        # Firestore schema blueprint
├── firestore.rules              # Firebase Firestore security rules
├── eslint.config.mjs            # ESLint configuration for Firestore rules
├── index.html                   # Browser entry point
├── package.json                 # Dependencies and scripts
├── tsconfig.json                # TypeScript compiler configuration
├── src/
│   ├── main.tsx                 # React DOM client entry point
│   ├── App.tsx                  # Root HashRouter and auth session shell
│   ├── index.css                # Global stylesheet (@import "tailwindcss";)
│   ├── components/              # Layout, PromptEditor, OnboardingTour, ErrorBoundary
│   ├── pages/                   # Arena, TestLab, Registry, Leaderboard, History, DressingRoom, About
│   ├── services/                # Client API & metric helpers (geminiService, metricsService)
│   ├── server/                  # Backend evaluation helpers
│   │   ├── evalCache.ts         # Redis (ioredis) + in-memory SHA-256 LRU evaluation cache
│   │   └── mockEngine.ts        # Deterministic offline simulation & tiebreaker engine
│   ├── store/                   # Zustand store (session, mockMode, tiebreakerStrategy)
│   ├── tests/                   # Vitest + Supertest test suites
│   │   ├── JDay.test.ts         # Unit tests for consensus math & ReDoS resilience
│   │   └── api.test.ts          # Supertest gateway & mocked @google/genai integration tests
│   └── lib/                     # Firebase initialization, Supabase broadcast, utilities
```

Review **[ARCHITECTURE.md](./ARCHITECTURE.md)** for full topology diagrams, schemas, and tiebreaker invariants.

---

## 4. Coding Conventions & Standards

### 4.1 TypeScript & Linting
- Use TypeScript with explicit types and top-level named imports.
- Verify TypeScript and Firestore security rules before submitting changes:
  ```bash
  npm run lint
  npx eslint firestore.rules
  ```

### 4.2 UI & Styling (Tailwind CSS v4)
- Use Tailwind CSS utility classes directly in JSX. Avoid inline styles or extra CSS files.
- Import all icons from `lucide-react` and animations from `motion/react`.
- Never use browser blocking dialogs (`window.alert`, `window.confirm`, `window.open`); use accessible in-app modals or inline banners.

### 4.3 Backend & Security Invariants
- **Port 3000 Invariant**: Express must always listen on `0.0.0.0:3000`.
- **Secret Isolation**: Never expose `GEMINI_API_KEY` or `REDIS_URL` to client code or prefix them with `VITE_`.
- **Validation & Caching**: Validate inputs and bounds on all API routes, and keep `evalCache.generateKey()` canonical across all evaluation parameters (including `tiebreakerStrategy`).

---

## 5. Testing & Verification

Run the full verification suite before opening a pull request:

```bash
# Run all tests (unit + mocked GenAI gateway integration)
npm run test

# Run Supertest API gateway integration tests only
npm run test:integration

# Run JDay consensus math unit tests only
npm run test:unit

# Type-check TypeScript
npm run lint

# Lint Firestore security rules
npx eslint firestore.rules

# Verify full production build (Vite + esbuild server bundle)
npm run build
```

### 5.1 Local Firebase Emulator Testing
```bash
# Start local Firestore & Auth emulators
npm run emulators:start

# Run automated tests against the local Firestore emulator
npm run emulators:exec
```

---

## 6. Pull Request Guidelines

1. Create a focused feature branch from `main`.
2. Ensure `npm run lint`, `npx eslint firestore.rules`, `npm run test`, and `npm run build` all succeed.
3. Update relevant documentation if API behavior, environment variables, or schemas change.
4. Open a pull request with a clear summary of changes and verification results.
