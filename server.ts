/**
 * QUICK full-stack entry point (Express + Socket.IO /quick namespace + Vite).
 * Runs on port 3000.
 */
import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { SESSION_COOKIE_NAME, verifySessionToken } from './server/auth.ts';
import { startRetentionScheduler } from './server/cleanup.ts';
import { db, runMigrations } from './server/db.ts';
import { registerApiRoutes } from './server/routes.ts';

async function bootstrap() {
  runMigrations();
  startRetentionScheduler();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    cors: { origin: false },
  });

  const quickNs = io.of('/quick');

  quickNs.on('connection', (socket) => {
    socket.on('join:order', (payload: { token?: string }) => {
      const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
      if (!/^[a-f0-9]{32,64}$/.test(token)) return;
      const exists = db.prepare('SELECT 1 FROM orders WHERE secret_token = ?').get(token);
      if (exists) {
        socket.join(`order:${token}`);
      }
    });

    socket.on('join:shop', (payload: { authToken?: string }) => {
      let token = typeof payload?.authToken === 'string' ? payload.authToken : '';
      if (!token && socket.handshake.headers.cookie) {
        const cookiePart = socket.handshake.headers.cookie
          .split(';')
          .map((c) => c.trim())
          .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
        if (cookiePart) {
          token = decodeURIComponent(cookiePart.slice(`${SESSION_COOKIE_NAME}=`.length));
        }
      }
      const verified = verifySessionToken(token);
      if (verified) {
        socket.join(`shop:${verified.sid}`);
      }
    });
  });

  registerApiRoutes(app, quickNs);

  // Safe JSON error handler (no stack traces leaked)
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Unhandled server error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'An unexpected server error occurred. Please try again.' });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*all', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`QUICK server listening on http://0.0.0.0:${port}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start QUICK server:', err);
  process.exit(1);
});
