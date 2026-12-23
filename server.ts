import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { attachErrorHandler, createApiApp, DEFAULT_PORT, redactSecrets } from './server-app.ts';

async function startServer() {
  const app = createApiApp();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) res.sendFile(indexHtml);
      else res.status(404).send('Not built');
    });
  }

  attachErrorHandler(app);

  app.listen(DEFAULT_PORT, '0.0.0.0', () => {
    console.log(`Google Maps AI preview server running on http://localhost:${DEFAULT_PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', redactSecrets(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
