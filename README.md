# Krikbuzz Live

Real-time cricket match centre built for the **India AI Open Round 2** final challenge.

## Tech Stack

- **Frontend:** React + Vite + Tailwind CSS (mobile-first, responsive)
- **Backend:** Node.js + Express
- **Database:** MongoDB Atlas (Mongoose)
- **Authentication:** JWT + bcrypt
- **Real-time:** Native WebSockets (`ws`) at `/ws`
- **AI:** Gemini API (`@google/genai`)

## Project Structure

```text
Krikbuzz-Live/
├── backend/                  # Express REST API, WebSocket server (/ws), MongoDB models, AI services
│   └── src/
│       ├── config/           # Environment loading, DB connection, Gemini client configuration
│       ├── routes/           # API route definitions matching competition contracts
│       ├── controllers/      # HTTP request/response handlers
│       ├── models/           # Mongoose schemas and models
│       ├── middleware/       # JWT auth, validation, error handling, request logging
│       ├── services/         # Business logic, Gemini AI integration, live match services
│       ├── sockets/          # Native WebSocket (ws) server & channel broadcasting at /ws
│       ├── validators/       # Request input validation schemas (Zod)
│       └── utils/            # Shared helpers (errors, responses, logger)
├── frontend/                 # React + Vite + Tailwind CSS client
│   └── src/
│       ├── assets/           # Static images, logos, icons
│       ├── components/       # Reusable UI components (common, layout, match)
│       ├── pages/            # Route-level pages
│       ├── hooks/            # Custom React hooks (WebSocket, data fetching, etc.)
│       ├── context/          # Global React contexts (Auth, WebSocket)
│       ├── services/         # REST API & WebSocket client modules
│       └── utils/            # Formatting & helper utilities
├── .env.example              # Combined reference template for env variables
├── .gitignore
└── README.md
```

## Setup

### 1. Configure Environment Variables

Copy the templates and fill in your credentials (never commit `.env` files):

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

### 2. Install Dependencies

```bash
cd backend && npm install
cd ../frontend && npm install
```

### 3. Run in Development

```bash
# Terminal 1 — Backend
cd backend && npm run dev

# Terminal 2 — Frontend
cd frontend && npm run dev
```

- Frontend dev server: `http://localhost:5173`
- Backend API server: `http://localhost:5000`
- Native WebSocket endpoint: `ws://localhost:5000/ws`

## Development Workflow

This repository is built incrementally in verified phases following the competition API contracts.
