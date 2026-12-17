
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';

dotenv.config();

async function startServer() {
  // Load application modules only after environment variables are loaded.
  const { createApp } = await import('./src/server/app.ts');
  const { setupWebSocketServer } = await import('./src/server/realtime.ts');

  const app = createApp();
  const httpServer = http.createServer(app);
  setupWebSocketServer(httpServer);

  const isProd = process.env['NODE_ENV'] === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env['PORT'] || 3000);

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`RestoForge server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start RestoForge server:', err);
  process.exit(1);
});
