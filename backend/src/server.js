import http from 'http';
import app from './app.js';
import { assertRequiredEnv, env } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { ballSimulator } from './services/ballSimulator.js';
import { wsHub } from './sockets/wsHub.js';

const HOST = '0.0.0.0';

async function startServer() {
  assertRequiredEnv();
  await connectDB(env.mongoUri);

  const server = http.createServer(app);

  // Attach native WebSocket server at /ws
  wsHub.attach(server, { path: '/ws' });
  ballSimulator.setBallListener((result) => {
    wsHub.broadcastBall(result);
  });

  if (env.simulatorEnabled) {
    await ballSimulator.start({ intervalMs: env.simulatorIntervalMs });
  }

  server.listen(env.port, HOST, () => {
    console.log(
      `Krikbuzz Live backend listening on http://${HOST}:${env.port} (${env.nodeEnv}) [WS: /ws]`
    );
  });

  const shutdown = async (signal) => {
    console.log(`${signal} received. Shutting down gracefully...`);
    ballSimulator.stop();
    await wsHub.close();
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error(`Failed to start server: ${err.message}`);
  process.exit(1);
});
