import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import authRoutes from './routes/authRoutes.js';
import matchRoutes from './routes/matchRoutes.js';
import predictionRoutes from './routes/predictionRoutes.js';
import chatRoutes from './routes/chatRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

const app = express();

app.disable('x-powered-by');
app.use(helmet());

const corsOptions = {
  origin(origin, callback) {
    // Allow non-browser clients (curl, server-to-server health checks)
    if (!origin) return callback(null, true);

    if (env.clientOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error('Origin not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};

app.use(cors(corsOptions));
app.use(express.json({ limit: '100kb' }));

// Redact sensitive query params (e.g. token) before writing HTTP access logs
morgan.token('safe-url', (req) => {
  const rawUrl = req.originalUrl || req.url || '/';
  const qIndex = rawUrl.indexOf('?');
  if (qIndex === -1) return rawUrl;
  const pathname = rawUrl.slice(0, qIndex);
  const params = new URLSearchParams(rawUrl.slice(qIndex + 1));
  for (const key of ['token', 'access_token', 'jwt', 'apiKey', 'api_key']) {
    if (params.has(key)) params.set(key, '[REDACTED]');
  }
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
});

if (env.nodeEnv !== 'test') {
  const logFormat =
    env.nodeEnv === 'production'
      ? ':remote-addr - :remote-user [:date[clf]] ":method :safe-url HTTP/:http-version" :status :res[content-length] ":referrer" ":user-agent"'
      : ':method :safe-url :status :response-time ms - :res[content-length]';
  app.use(morgan(logFormat));
}

// Health check endpoint (exact competition contract)
app.get('/api/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Authentication routes
app.use('/api/auth', authRoutes);

// Match & live scoreboard routes
app.use('/api/matches', matchRoutes);

// Match predictions routes (read-only over live scoring state)
app.use('/api/matches/:id/predictions', predictionRoutes);

// Match fan chat routes (shares /ws hub, isolated rooms from scoring)
app.use('/api/matches/:id/chat', chatRoutes);

// Gemini AI match insights routes (read-only over persisted match data)
app.use('/api/matches/:id/ai', aiRoutes);

// 404 & centralized error handling
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
