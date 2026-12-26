# Krikbuzz Live — Architecture

This document describes the verified implementation architecture of **Krikbuzz Live**, a real-time cricket match centre built with a separated React frontend, Node.js/Express backend, native WebSocket server (`/ws`), MongoDB Atlas persistence, and backend-only Google Gemini AI integration.

---

## 1. Project Overview

Krikbuzz Live delivers an always-live cricket match centre supporting:

- **M1 — Authentication & RBAC:** JWT-based signup/login (`fan` and `admin` roles) with bcrypt password hashing and server-side role enforcement.
- **M2 — Live Match Engine & Scoreboard:** Persistent `Match`, `Innings`, and `Ball` models, full cricket scoring rules (extras, legal balls, overs, CRR/RRR, wickets), ordered sequence-based replay (`GET /api/matches/:id/balls?since=<seq>`), and an autonomous singleton demo ball simulator.
- **M3 — Native WebSocket Real-Time Engine (`/ws`):** Authenticated native `ws` hub supporting room subscriptions, sequence replay on connect/reconnect, live ball broadcasting, heartbeat monitoring, and automatic HTTP replay fallback.
- **M4 — Match Predictions:** Read-only statistical win-probability estimator (clearly distinguishing calculated estimates from final actual results) plus persistent per-edition fan predictions and community vote aggregation.
- **M5 — Live Fan Chat:** Match-isolated real-time chat rooms sharing the single `/ws` connection, cursor-paginated history, idempotent deduplication, per-user rate limiting, basic content moderation, and admin soft-delete moderation.
- **M6 — Gemini AI Match Insights:** Backend-only `@google/genai` integration generating grounded, structured JSON insights (`summary`, `momentum`, `players`, `post_match`) from persisted match stats with caching, timeout, rate limiting, and separate live vs. generation sequence provenance.

---

## 2. High-Level Architecture

```mermaid
flowchart LR
    subgraph Client["Vercel — Frontend (React + Vite)"]
        UI["Match Centre UI<br/>(Matches, Scoreboard, Commentary,<br/>Overs, Predictions, Chat, AI Insights)"]
        API["REST Client<br/>(fetch + Bearer JWT)"]
        WSClient["useMatchSocket Hook<br/>(Single Native WebSocket)"]
    end

    subgraph Server["Render — Backend (Node.js + Express, single instance)"]
        Express["Express 5 REST API<br/>/api/health, /api/auth,<br/>/api/matches, /predictions,<br/>/chat, /ai"]
        WSHub["Native WebSocket Hub (/ws)<br/>Score Rooms & Isolated Chat Rooms"]
        Sim["BallSimulator (Singleton)<br/>1 ball / 2.5s (<= 2.9s)"]
        Cache["In-Memory State<br/>AiInsightCache + Rate Limiters"]
        GeminiSvc["Gemini Service<br/>(@google/genai)"]
    end

    subgraph External["Managed Cloud Services"]
        Atlas[("MongoDB Atlas<br/>(krikbuzz_live / krikbuzz_live_test)")]
        Gemini["Google Gemini Developer API<br/>(gemini-3.5-flash-lite)"]
    end

    UI --> API
    UI --> WSClient
    API -- "HTTPS (CORS allowlist)" --> Express
    WSClient -- "WSS /ws<br/>(Sec-WebSocket-Protocol)" --> WSHub

    Express --> Atlas
    Express --> Cache
    Express --> WSHub
    Express --> GeminiSvc

    WSHub --> Atlas
    WSHub --> Cache

    Sim -- "Persist first" --> Atlas
    Sim -- "onBallPublished" --> WSHub

    GeminiSvc -- "Grounded, PII-free JSON" --> Gemini
```

### Repository Layout

```text
Krikbuzz-Live/
├── backend/
│   ├── package.json
│   ├── .env.example
│   ├── src/
│   │   ├── app.js                    # Express app, security headers, CORS, redacted logging, routes
│   │   ├── server.js                 # Fail-fast env/DB startup, HTTP + /ws attach, simulator, shutdown
│   │   ├── config/
│   │   │   ├── env.js                # dotenv loader, origin normalization, assertRequiredEnv()
│   │   │   └── db.js                 # Mongoose connection to MONGO_URI (no local fallback)
│   │   ├── models/                   # User, Match, Innings, Ball, Prediction, ChatMessage
│   │   ├── routes/                   # authRoutes, matchRoutes, predictionRoutes, chatRoutes, aiRoutes
│   │   ├── controllers/              # Thin HTTP handlers per domain
│   │   ├── middleware/               # authenticate, authorize, validate (Zod), errorHandler
│   │   ├── services/                 # authService, matchService, ballSimulator, predictionService, chatService, geminiService
│   │   ├── sockets/
│   │   │   └── wsHub.js              # Native ws hub at /ws (score rooms + isolated chat rooms)
│   │   ├── validators/               # Zod v4 schemas & moderation/query parsers
│   │   └── utils/                    # ApiError, cricketScoring, predictionEngine, chatRateLimiter, aiContextBuilder, aiCache
│   └── tests/                        # node:test suites (auth, matches, ws, predictions, chat, ai, testDbGuard)
├── frontend/
│   ├── package.json
│   ├── vite.config.js                # React + Tailwind v4 + /api and /ws dev proxies
│   ├── vercel.json                   # SPA rewrite fallback only
│   ├── .env.example
│   └── src/
│       ├── main.jsx / App.jsx / index.css
│       ├── context/AuthContext.jsx   # JWT persistence & /api/auth/me verification
│       ├── hooks/useMatchSocket.js   # Shared native /ws hook with exponential backoff
│       ├── services/                 # config, api, authService, matchService, predictionService, chatService, aiService
│       ├── components/
│       │   ├── common/ProtectedRoute.jsx
│       │   ├── layout/               # AuthLayout, Navbar
│       │   └── match/                # MatchCard, ScoreboardHeader, CommentaryFeed, OverSummary, PredictionPanel, ChatPanel, AiInsightsPanel
│       ├── pages/                    # LoginPage, SignupPage, MatchesPage, MatchCentrePage, DashboardPage, AdminPage
│       └── utils/matchFormatting.js
├── .env.example
├── .gitignore
├── render.yaml                       # Render Web Service Blueprint (numInstances: 1)
├── README.md
└── ARCHITECTURE.md
```

---

## 3. Technology Stack

| Layer | Technology / Package | Notes |
| --- | --- | --- |
| **Frontend Framework** | React 19 (`react`, `react-dom`), Vite 6 | SPA built to static `dist/` |
| **Routing & Icons** | `react-router-dom` 7, `lucide-react` | Client-side routing + UI icons |
| **Styling** | Tailwind CSS 4 (`@tailwindcss/vite`) | Mobile-first dark broadcast theme |
| **Backend Runtime** | Node.js (ESM, `>=20.19.0`), Express 5 | REST API + HTTP server |
| **Database & ODM** | MongoDB Atlas, Mongoose 9 | Explicit `MONGO_URI`, no local fallback |
| **Authentication** | `jsonwebtoken` (HS256), `bcrypt` (cost 12) | Bearer JWT + server-side role reload |
| **Real-Time** | `ws` 8 (native WebSockets) | Single hub mounted at `/ws` |
| **Validation** | `zod` 4 | Request payloads & AI JSON output |
| **Security & Logging** | `helmet`, `cors`, `morgan` | Security headers, origin allowlist, query-param redaction |
| **AI Provider** | `@google/genai` 1 | Default model `gemini-3.5-flash-lite` (backend-only) |
| **Testing** | Node.js built-in test runner (`node --test`) | Unit, API, WS, mocked AI, and guarded Atlas persistence tests |

---

## 4. Frontend Architecture

The frontend is a mobile-first React SPA using React Router (`BrowserRouter`) with two route guards:

- **`GuestRoute`** ([`App.jsx`](frontend/src/App.jsx)): Redirects authenticated users away from `/login` and `/signup` to `/`.
- **`ProtectedRoute`** ([`ProtectedRoute.jsx`](frontend/src/components/common/ProtectedRoute.jsx)): Verifies session state from `AuthContext`, redirects unauthenticated users to `/login`, and renders an **Access Restricted** screen when `allowedRoles` is not satisfied (e.g., `/admin`).

| Route | Component | Access |
| --- | --- | --- |
| `/login` | `LoginPage` | Guest |
| `/signup` | `SignupPage` | Guest |
| `/` | `MatchesPage` | Authenticated (`fan` / `admin`) |
| `/matches/:id` | `MatchCentrePage` | Authenticated (`fan` / `admin`) |
| `/account` | `DashboardPage` | Authenticated (`fan` / `admin`) |
| `/admin` | `AdminPage` | Admin only (`allowedRoles={['admin']}`) |

### State, Services, and Transport

- **`AuthContext`** stores the JWT in `localStorage` under `krikbuzz_auth_token` and validates it against `GET /api/auth/me` on mount, automatically clearing invalid/expired tokens (`401`/`403`).
- **`services/config.js`** resolves `API_BASE_URL` strictly from `VITE_API_BASE_URL` (falling back to relative `/api` in Vite dev mode only) and `WS_URL` from `VITE_WS_URL` (same-origin `/ws` in dev only). No localhost URLs are hardcoded for production.
- **`services/api.js`** wraps `fetch`, attaches `Authorization: Bearer <token>`, parses JSON safely, and throws `ApiClientError` with HTTP status and validation details.
- **`MatchCentrePage`** owns a single `useMatchSocket` instance per open match and exposes five tabs without tearing down the WebSocket: **Commentary**, **Overs**, **Predictions**, **Chat**, and **AI Insights**.

---

## 5. Backend Architecture

The backend follows a layered Express 5 design where `app.js` configures HTTP middleware/routes and `server.js` owns lifecycle bootstrap:

1. **Startup sequence ([`server.js`](backend/src/server.js)):**
   - `assertRequiredEnv()` verifies `MONGO_URI` and `JWT_SECRET` exist.
   - `await connectDB(env.mongoUri)` connects to MongoDB Atlas (exits non-zero on failure; no silent local fallback).
   - Creates Node `http.Server(app)`.
   - Attaches `wsHub.attach(server, { path: '/ws' })` and registers `ballSimulator.setBallListener((result) => wsHub.broadcastBall(result))`.
   - Starts `ballSimulator` when `SIMULATOR_ENABLED !== 'false'`.
   - Binds to `0.0.0.0:${PORT}`.
   - Handles `SIGINT` / `SIGTERM`: stops simulator → closes `wsHub` → closes HTTP server → disconnects MongoDB.
2. **Express middleware pipeline ([`app.js`](backend/src/app.js)):**
   - `x-powered-by` disabled, `helmet()` enabled.
   - `cors()` allowlist checked against comma-separated, slash-normalized `CLIENT_ORIGIN` (allows non-browser requests with no `Origin` header).
   - `express.json({ limit: '100kb' })`.
   - `morgan` access logging with a custom `safe-url` token that redacts `token`, `access_token`, `jwt`, `apiKey`, and `api_key` query parameters.
   - Exact health check: `GET /api/health` → `200 {"status":"ok"}`.
   - Domain routers mounted under `/api/auth`, `/api/matches`, `/api/matches/:id/predictions`, `/api/matches/:id/chat`, and `/api/matches/:id/ai`.
   - Centralized `notFoundHandler` and `errorHandler` handling `ApiError`, MongoDB duplicate key (`11000` → `409`), `ValidationError` (`400`), `CastError` (`400`), malformed JSON (`400`), and CORS rejections (`403`) without leaking stack traces.

---

## 6. Database Architecture

MongoDB Atlas is accessed exclusively through Mongoose 9 (`backend/src/config/db.js`). Production uses `MONGO_URI` (`krikbuzz_live`); automated live persistence tests enforce a separate explicit database via `TEST_MONGO_URI` (`krikbuzz_live_test`) guarded by `backend/tests/testDbGuard.js`.

```mermaid
erDiagram
    USER ||--o{ PREDICTION : "submits (1 per edition)"
    USER ||--o{ CHAT_MESSAGE : "sends"
    MATCH ||--o{ INNINGS : "has (1 or 2 per edition)"
    MATCH ||--o{ BALL : "records (strict seq)"
    INNINGS ||--o{ BALL : "contains"
    MATCH ||--o{ PREDICTION : "receives"
    MATCH ||--o{ CHAT_MESSAGE : "hosts"

    USER {
        ObjectId _id
        string name
        string email "unique, lowercase"
        string password "bcrypt hash, select: false"
        string role "fan | admin (default: fan)"
    }
    MATCH {
        ObjectId _id
        string title
        string format "T20 | ODI | DEMO"
        number oversLimit
        string status "upcoming | live | completed"
        number currentInnings "1 | 2"
        number edition
        number lastSeq "monotonic per match"
        string result
        boolean isDemo
    }
    INNINGS {
        ObjectId _id
        ObjectId matchId
        number edition
        number inningsNumber "1 | 2"
        number totalRuns
        number wickets "0..10"
        number legalBalls
        string overs
        number runRate
        number target
        number requiredRunRate
        string status "in_progress | completed"
    }
    BALL {
        ObjectId _id
        ObjectId matchId
        ObjectId inningsId
        number edition
        number inningsNumber
        number seq "unique per matchId"
        number over
        number ballInOver
        number runsOffBat
        object extras "type + runs"
        number totalRuns
        boolean isLegal
        boolean isWicket
        object scoreSnapshot
    }
    PREDICTION {
        ObjectId _id
        ObjectId matchId
        number edition
        ObjectId userId
        string predictedWinner
        number predictedTotalRuns "0..600 | null"
        string note
        string status "pending | correct | incorrect | void"
    }
    CHAT_MESSAGE {
        ObjectId _id
        ObjectId matchId
        ObjectId userId
        string userName
        string userRole "fan | admin"
        string content "1..300 chars"
        string clientMessageId "optional dedupe key"
        boolean isDeleted
        ObjectId deletedBy
    }
```

### Verified Indexes

| Collection | Index | Purpose |
| --- | --- | --- |
| `users` | `{ email: 1 }` (unique) | Prevent duplicate accounts & fast login lookup |
| `matches` | `{ status: 1 }`, `{ isDemo: 1 }`, `{ isDemo: 1, status: 1 }`, `{ updatedAt: -1 }` | Match listing & demo match discovery |
| `innings` | `{ matchId: 1, edition: 1, inningsNumber: 1 }` (unique) | One innings document per edition/number |
| `balls` | `{ matchId: 1, seq: 1 }` (unique), `{ matchId: 1, edition: 1, inningsNumber: 1, seq: 1 }` | Duplicate prevention & ordered replay (`since=<seq>`) |
| `predictions` | `{ matchId: 1, edition: 1, userId: 1 }` (unique), `{ matchId: 1, edition: 1, predictedWinner: 1 }` | One vote per user/edition & community tally |
| `chatmessages` | `{ matchId: 1, createdAt: -1, _id: -1 }`, partial unique `{ matchId: 1, userId: 1, clientMessageId: 1 }` | Cursor pagination & idempotent deduplication |

---

## 7. Authentication and Role-Based Access Control

- **Password hashing:** `User` pre-save hook hashes modified passwords with `bcrypt` cost factor `12`; `password` has `select: false` and is stripped in `toJSON` and `toPublicJSON()`.
- **Public signup (`POST /api/auth/signup`):** Zod `signupSchema` strips unknown fields (including any client-supplied `role`), and `authService.signup()` explicitly sets `role: 'fan'`. No seed script or public endpoint creates admin accounts; admins are provisioned directly in MongoDB.
- **Login (`POST /api/auth/login`):** Returns `{ token, user: { id, name, email, role } }`. Tokens are signed with **HS256** (`sub: user.id`, `role: user.role`, `expiresIn: JWT_EXPIRES_IN`).
- **Verification middleware ([`auth.js`](backend/src/middleware/auth.js)):**
  - `authenticate` verifies the HS256 Bearer token and **reloads the user document from MongoDB** onto `req.user` on every request (rejects missing/invalid/expired/deleted accounts with `401`).
  - `authorize('admin')` enforces server-side RBAC against the reloaded `req.user.role` (`403 Forbidden` for `fan` accounts).

### Admin-Only Endpoints

- `GET /api/matches/simulator/status` (read-only; safest endpoint for RBAC verification)
- `POST /api/matches/simulator/start`
- `POST /api/matches/simulator/stop`
- `POST /api/matches`
- `POST /api/matches/:id/balls`
- `GET /api/matches/:id/predictions/all`
- `DELETE /api/matches/:id/chat/:messageId`

---

## 8. Real-Time Communication (WebSockets)

A single native WebSocket server (`ws`, `noServer: true`, `maxPayload: 16 KB`) is mounted on the Express HTTP server at `/ws` in [`wsHub.js`](backend/src/sockets/wsHub.js).

- **Upgrade handshake security:**
  1. Path must equal `/ws`.
  2. Browser `Origin` header is validated against `CLIENT_ORIGIN` (`403 Forbidden` if disallowed).
  3. JWT authentication accepts:
     - `Authorization: Bearer <jwt>` (CLI/automated tests)
     - `Sec-WebSocket-Protocol: krikbuzz-v1, bearer.<jwt>` (browser default — **keeps JWT out of URLs and proxy logs**; server negotiates back only `krikbuzz-v1`, never echoing the JWT)
     - `?token=<jwt>` query fallback for tools
  4. Invalid/missing/expired tokens or deleted users fail with `401 Unauthorized`.
- **Isolated rooms:** Score subscriptions (`this.rooms` / `this.clientRooms`) and fan chat subscriptions (`this.chatRooms` / `this.clientChatRooms`) are stored in separate `Map`s so chat traffic never blocks or leaks into score broadcasts.
- **Heartbeat & cleanup:** Server sends protocol-level WebSocket `ping` frames every `30s`, terminating unresponsive clients and removing them from all rooms on `close`/`error`.
- **Protocol messages:**
  - Server → Client on connect: `connected`
  - Client ↔ Server (scores): `subscribe` (`{ matchId, since? }`) → `subscribed` + `replay`; `unsubscribe` → `unsubscribed`; live push: `ball` (`{ matchId, seq, ball, innings, match, transition }`)
  - Client ↔ Server (chat): `chat_subscribe` → `chat_subscribed`; `chat_unsubscribe` → `chat_unsubscribed`; `chat_send` → `chat_ack` (sender) + `chat_message` (chat room) or `chat_error`; admin moderation push: `chat_deleted`
  - Keepalive / validation: `ping` → `pong`; malformed JSON/unknown type → `error`
- **Client reconnection & HTTP fallback ([`useMatchSocket.js`](frontend/src/hooks/useMatchSocket.js), [`MatchCentrePage.jsx`](frontend/src/pages/MatchCentrePage.jsx)):**
  - Exponential backoff reconnect (`1s → 2s → 4s → 8s → 15s` cap).
  - On reconnect, sends `subscribe` with `since: lastSeqRef.current` to replay missed balls.
  - Only when `wsStatus` is `reconnecting` or `fallback` does `MatchCentrePage` activate a 5-second HTTP fallback calling `GET /api/matches/:id/balls?since=<lastSeq>`. While `Live WS` is active, polling is disabled.

---

## 9. Match Engine and Scoring

- **Scoring rules ([`cricketScoring.js`](backend/src/utils/cricketScoring.js)):** Pure functions (`evaluateDelivery`, `applyDeliveryToInningsState`, `formatOvers`, `calculateRunRate`, `calculateRequiredRunRate`, `getBallBadge`) handle:
  - Dot balls, singles, doubles, triples, boundaries (`4`, `6`), and wickets (`bowled`, `caught`, `lbw`, `run_out`, `stumped`, `hit_wicket`).
  - Wides (`>= 1` penalty run, no bat runs, **not** legal).
  - No-balls (`>= 1` penalty run + bat runs, **not** legal).
  - Byes & leg-byes (extras only, **legal**).
  - Overs formatted as `<completed>.<ballsInOver>`, run rate rounded to 2 decimal places.
- **Persistence-first sequence ordering ([`matchService.js`](backend/src/services/matchService.js)):**
  - `recordDelivery()` computes `nextSeq = Math.max(match.lastSeq, latestBall.seq) + 1`, writes the `Ball` document **first**, then updates `Innings` and `Match`, and only then broadcasts over `/ws`.
  - When Innings 1 finishes (`allOut` or `oversCompleted`), `target = totalRuns + 1` and Innings 2 is created.
  - When Innings 2 finishes, `match.result` is computed. For `autoLoop: true` (demo match), `match.edition` increments, `currentInnings` resets to `1`, **`match.result` is cleared to `''`**, `lastSeq` continues increasing monotonically (never resets), and a fresh Innings 1 begins.
  - On startup/resume, `ensureDemoMatch()` reconciles `lastSeq` against persisted balls and defensively clears any stale `match.result` while `status === 'live' && currentInnings === 1`.
- **Singleton simulator ([`ballSimulator.js`](backend/src/services/ballSimulator.js)):**
  - Runs independently of HTTP requests inside the backend process with singleton (`isRunning`) and single-flight (`isTicking`) guards.
  - Interval defaults to `2500ms` (clamped `500–2900ms`, guaranteeing at least one delivery every 3 seconds).
  - Gracefully ignores `11000` duplicate-key race errors without crashing.

---

## 10. Match Predictions

- **Read-only estimation engine ([`predictionEngine.js`](backend/src/utils/predictionEngine.js)):** Never mutates `Match`, `Innings`, or `Ball`.
  - Clearly labels live forecasts with `isEstimate: true` (`"Calculated Estimate"`) and finished matches with `isEstimate: false` (`"Actual Match Result"`).
  - Pre-match / 0 legal balls: balanced `50% / 50%` baseline with format-based par score.
  - Innings 1: blends current run rate with format par rate adjusted by wickets in hand, mapped via a logistic curve clamped to `[3, 97]`.
  - Innings 2: combines required vs. current run rate, wickets in hand, and remaining legal balls, clamped to `[3, 97]`.
  - Completed match: returns `100 / 0` (or `50 / 50` on tie) and grades existing fan predictions as `correct`, `incorrect`, or `void`.
- **Fan predictions & community poll ([`predictionService.js`](backend/src/services/predictionService.js)):**
  - Scoped per `{ matchId, edition, userId }` so each looped demo edition starts with a fresh poll while preserving historical predictions.
  - Rejects invalid team names (`400`), out-of-range totals (`400`), and edits/withdrawals on completed matches (`409`).
- **Frontend (`PredictionPanel.jsx`):** Renders win-probability bar, confidence pill, methodology disclaimer, reasoning factors, interactive poll, and silently refreshes as `liveSeq` advances.

---

## 11. Live Fan Chat

- **Shared transport, isolated rooms:** Reuses `/ws` via `chat_subscribe`, `chat_unsubscribe`, and `chat_send`; REST fallback uses `POST /api/matches/:id/chat`.
- **Validation & moderation ([`chatValidators.js`](backend/src/validators/chatValidators.js)):** Strips control characters, enforces `1–300` character length, blocks profanity/spam patterns, repeated character floods (`10+` identical chars), and multiple URLs.
- **Idempotency & deduplication:** Optional `clientMessageId` is checked **before** charging the rate limit; retries return `200 { duplicate: true }` without creating duplicate rows or re-broadcasting.
- **Rate limiting ([`chatRateLimiter.js`](backend/src/utils/chatRateLimiter.js)):** In-memory sliding window per `userId` — **`5` messages per `10` seconds** — shared across REST and WebSocket. Exceeding returns `429` with `Retry-After` header (REST) or `{ type: 'chat_error', status: 429, retryAfterMs }` (WS).
- **History pagination:** `GET /api/matches/:id/chat?limit=50&before=<iso>` (`limit` clamped `1–100`) returns `{ matchId, messages, hasMore, nextBefore }` ordered oldest-to-newest for display.
- **Admin moderation:** `DELETE /api/matches/:id/chat/:messageId` (`authorize('admin')`) soft-deletes by replacing `content` with `"[Message removed by moderator]"` and broadcasts `chat_deleted` to the room.

---

## 12. Gemini AI Match Insights

- **Backend-only SDK:** Uses `@google/genai` (`GoogleGenAI`) with default model **`gemini-3.5-flash-lite`**. `GEMINI_API_KEY` is trimmed/unquoted and never exposed to the frontend.
- **Grounded, PII-free context ([`aiContextBuilder.js`](backend/src/utils/aiContextBuilder.js)):**
  - Computes verified batting stats (excluding wides from balls faced) and bowling stats (excluding byes/leg-byes from runs conceded and run-outs from wickets), over summaries, chase state, and last-12-ball momentum strictly from persisted `Match`, `Innings`, and `Ball` data.
  - Never includes emails, passwords, JWTs, or chat messages; suppresses stale `match.result` during a live first innings.
  - Requires at least `2` recorded deliveries (`hasSufficientData: false` skips Gemini without error).
- **Structured JSON & request config ([`geminiService.js`](backend/src/services/geminiService.js)):**
  - Requests `responseMimeType: 'application/json'` with `maxOutputTokens: 1500`.
  - Omits deprecated `temperature` for compatibility with `gemini-3.5-flash-lite`.
  - Validates model JSON output strictly with Zod `aiOutputSchema` (`headline`, `summary`, `sections[1..5]`, `keyTakeaways[1..6]`).
  - `post_match` mode is locked (`409`) until `match.status === 'completed'`.
- **Caching, timeout, and rate limiting:**
  - `AiInsightCache` ([`aiCache.js`](backend/src/utils/aiCache.js)): bounded to `100` entries; `30s` TTL for live matches (invalidated when `currentSeq - entry.lastSeq >= 3`); `10 min` TTL for completed matches.
  - Per-user rate limit: `3` Gemini calls per `60s` (`ChatRateLimiter` instance).
  - Timeout: `15s` `Promise.race` guard returning `504`.
  - Safe error mapping: `429` (quota/rate limit), `503` (unconfigured, `401`/`403` auth, `404` model unavailable, outage), `502` (`400` config rejection, invalid JSON, fallback), `504` (timeout). Server logs redact API keys (`AIza...`), `Bearer` tokens, and key/token query parameters.
- **Snapshot separation:** Responses always return the latest live `sourceSnapshot` matching live `stats`, plus a separate `insightSnapshot` recording the exact `edition`/`seq`/`score` from which the cached insight was generated. `AiInsightsPanel.jsx` refreshes `GET /ai` (free, no Gemini call) when `liveSeq` or `edition` advances without interrupting active generation.

---

## 13. API Communication Flow

```mermaid
sequenceDiagram
    participant U as Browser (React)
    participant API as Express API (/api)
    participant WS as wsHub (/ws)
    participant DB as MongoDB Atlas
    participant Sim as BallSimulator
    participant AI as Gemini API

    U->>API: POST /api/auth/login
    API->>DB: Verify user & bcrypt hash
    API-->>U: 200 { token, user }

    U->>API: GET /api/matches/:id
    API->>DB: Load Match, Innings, Balls
    API-->>U: 200 { match, innings, balls }

    U->>WS: Upgrade /ws (Sec-WebSocket-Protocol: krikbuzz-v1, bearer.JWT)
    WS->>DB: Reload user & validate origin
    WS-->>U: 101 Switching Protocols + { type: "connected" }

    U->>WS: { type: "subscribe", matchId, since }
    WS-->>U: { type: "subscribed" } + { type: "replay", balls }
    U->>WS: { type: "chat_subscribe", matchId }
    WS-->>U: { type: "chat_subscribed" }

    loop Every 2.5s
        Sim->>DB: Persist Ball (seq+1), update Innings & Match
        Sim->>WS: onBallPublished(result)
        WS-->>U: { type: "ball", seq, ball, innings, match, transition }
    end

    U->>WS: { type: "chat_send", matchId, content, clientMessageId }
    WS->>DB: Validate, dedupe, rate-limit, moderate, persist
    WS-->>U: { type: "chat_ack" } + broadcast { type: "chat_message" }

    U->>API: POST /api/matches/:id/ai/generate { type, forceRefresh }
    API->>DB: Load verified Match/Innings/Balls
    API->>AI: generateContent (grounded JSON, 15s timeout)
    AI-->>API: Structured JSON insight
    API-->>U: 200 { insight, sourceSnapshot, insightSnapshot, stats }
```

### Complete REST Endpoint Inventory

| Prefix | Method & Path | Auth | Purpose |
| --- | --- | --- | --- |
| Health | `GET /api/health` | Public | Exact contract `{"status":"ok"}` |
| Auth | `POST /api/auth/signup` | Public | Register `fan` account |
| Auth | `POST /api/auth/login` | Public | Authenticate & issue JWT |
| Auth | `GET /api/auth/me` | Authenticated | Verify token & return current user |
| Matches | `GET /api/matches` | Public | List matches |
| Matches | `GET /api/matches/:id` | Public | Match, innings, and edition balls |
| Matches | `GET /api/matches/:id/balls?since=<seq>` | Public | Exact contract `{ balls: [...] }` replay |
| Matches | `POST /api/matches` | Admin | Create match |
| Matches | `POST /api/matches/:id/balls` | Admin | Record delivery & broadcast |
| Simulator | `GET /api/matches/simulator/status` | Admin | Read-only simulator status |
| Simulator | `POST /api/matches/simulator/start` | Admin | Start simulator |
| Simulator | `POST /api/matches/simulator/stop` | Admin | Stop simulator |
| Predictions | `GET /api/matches/:id/predictions` | Authenticated | Estimate/result + poll + own pick |
| Predictions | `POST /api/matches/:id/predictions` | Authenticated | Create/update prediction |
| Predictions | `DELETE /api/matches/:id/predictions/me` | Authenticated | Withdraw prediction |
| Predictions | `GET /api/matches/:id/predictions/all` | Admin | List all edition predictions |
| Chat | `GET /api/matches/:id/chat?limit&before` | Authenticated | Cursor-paginated history |
| Chat | `POST /api/matches/:id/chat` | Authenticated | HTTP send / fallback + broadcast |
| Chat | `DELETE /api/matches/:id/chat/:messageId` | Admin | Soft-delete & broadcast |
| AI | `GET /api/matches/:id/ai/status` | Authenticated | `{ configured, model }` |
| AI | `GET /api/matches/:id/ai?type=<mode>` | Authenticated | Live stats + cached insight (no Gemini call) |
| AI | `POST /api/matches/:id/ai/generate` | Authenticated | Generate/refresh grounded AI insight |

---

## 14. Environment Configuration

All secrets are stored in environment variables and excluded via `.gitignore` (`.env`, `.env.local`, `.env.*.local`, `backend/.env`, `frontend/.env`). Templates exist in `.env.example`, `backend/.env.example`, and `frontend/.env.example`.

| Variable | Scope | Purpose |
| --- | --- | --- |
| `NODE_ENV` | Backend | `development`, `production`, or `test` |
| `PORT` | Backend | HTTP/WS bind port (defaults to `5000`; `10000` on Render) |
| `MONGO_URI` | Backend (required) | MongoDB Atlas production database connection URI |
| `TEST_MONGO_URI` | Backend (tests only) | Separate Atlas test database URI enforced by `testDbGuard.js` |
| `JWT_SECRET` | Backend (required) | HS256 signing secret (kept exclusively on backend) |
| `JWT_EXPIRES_IN` | Backend | Token lifetime (default `7d`) |
| `CLIENT_ORIGIN` | Backend | Comma-separated allowed CORS & WS origins |
| `SIMULATOR_ENABLED` | Backend | Auto-starts demo simulator when not `'false'` |
| `SIMULATOR_INTERVAL_MS` | Backend | Simulator tick interval (default `2500`, clamped `500–2900`) |
| `GEMINI_API_KEY` | Backend only | Google Gemini API key (never prefixed with `VITE_`) |
| `GEMINI_MODEL` | Backend | Gemini model identifier (default `gemini-3.5-flash-lite`) |
| `VITE_API_BASE_URL` | Frontend | Base URL for REST API calls (e.g., `https://<render-host>/api`) |
| `VITE_WS_URL` | Frontend | Native WebSocket URL (e.g., `wss://<render-host>/ws`) |

---

## 15. Deployment Architecture

```mermaid
flowchart TB
    Users["End Users (Desktop & Mobile Browsers)"]
    Vercel["Vercel<br/>Root: frontend/<br/>Static SPA (vercel.json rewrite)<br/>No serverless WebSockets"]
    Render["Render Web Service<br/>Root: backend/<br/>numInstances: 1<br/>npm start -> 0.0.0.0:$PORT<br/>Health check: /api/health"]
    Atlas["MongoDB Atlas<br/>Database: krikbuzz_live<br/>(Separate krikbuzz_live_test for tests)"]
    Gemini["Google Gemini API<br/>(Backend-only HTTPS)"]

    Users -- "HTTPS" --> Vercel
    Users -- "HTTPS /api/* & WSS /ws" --> Render
    Render -- "TLS (MONGO_URI)" --> Atlas
    Render -- "HTTPS (GEMINI_API_KEY)" --> Gemini
```

- **Vercel ([`frontend/vercel.json`](frontend/vercel.json)):** Serves the built static SPA with a catch-all rewrite to `/index.html`. Configured with `VITE_API_BASE_URL` and `VITE_WS_URL`. No serverless WebSocket endpoints are used.
- **Render ([`render.yaml`](render.yaml)):** Runs `rootDir: backend`, `buildCommand: npm install`, `startCommand: npm start`, `healthCheckPath: /api/health`, and `numInstances: 1` (required while rate limiters and `AiInsightCache` are stored in process memory). Secret keys (`MONGO_URI`, `JWT_SECRET`, `CLIENT_ORIGIN`, `GEMINI_API_KEY`) use `sync: false`.
- **MongoDB Atlas:** Production traffic connects strictly to `krikbuzz_live`; automated persistence tests require `TEST_MONGO_URI` pointing to a distinct database (`krikbuzz_live_test`).

---

## 16. Security Considerations

- **Secrets isolation:** `.env*` files are git-ignored; `GEMINI_API_KEY`, `MONGO_URI`, and `JWT_SECRET` exist exclusively on the backend and never enter the Vite bundle.
- **Password & token safety:** `bcrypt` (cost 12) hashes passwords; `select: false` and `toJSON` transforms omit password hashes. HS256 JWTs are explicitly restricted during verification, sent via `Sec-WebSocket-Protocol` on browser `/ws` connections (keeping tokens out of URLs and proxy logs), and `morgan` redacts sensitive query parameters.
- **Server-side authorization:** `authenticate` reloads the user from MongoDB on every request; `authorize('admin')` enforces admin-only operations on the server. Public signup always forces `role: 'fan'`.
- **Origin & transport hardening:** `helmet()`, `express.json({ limit: '100kb' })`, `x-powered-by` disabled, `16 KB` WS frame cap, and strict comma-separated `CLIENT_ORIGIN` matching for both HTTP CORS and WebSocket upgrades.
- **Input & output validation:** All REST payloads and Gemini structured JSON outputs are validated with Zod v4; unknown fields are stripped.
- **Abuse & cost controls:** Chat rate limit (`5 / 10s`), basic moderation filter, admin soft-delete, `clientMessageId` deduplication, AI rate limit (`3 / 60s`), `AiInsightCache`, `15s` timeout, and sanitized diagnostic logging that redacts API keys and bearer tokens.
- **Operational constraints:**
  - Rate limiters, `AiInsightCache`, and the singleton ball simulator are in-memory per process — keep Render at `numInstances: 1`.
  - JWTs are currently stored in `localStorage` to support cross-origin Bearer auth between Vercel and Render.
  - AI calls use a `Promise.race` timeout rather than aborting the underlying SDK HTTP request; frontend `fetch` relies on the backend `15s` timeout.
