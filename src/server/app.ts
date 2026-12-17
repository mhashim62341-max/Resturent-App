import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import authRoutes from './routes/authRoutes.ts';
import adminRoutes from './routes/adminRoutes.ts';
import tenantOrgRoutes from './routes/tenantOrgRoutes.ts';
import menuTableRoutes from './routes/menuTableRoutes.ts';
import posOrderKdsRoutes from './routes/posOrderKdsRoutes.ts';
import crmOpsRoutes from './routes/crmOpsRoutes.ts';
import inventoryFinanceRoutes from './routes/inventoryFinanceRoutes.ts';
import integrationsSupportRoutes from './routes/integrationsSupportRoutes.ts';
import publicRoutes from './routes/publicRoutes.ts';
import { resolveSafeUploadPath } from './security.ts';
import { ensurePlatformDefaults, seedDemoWorkspace } from './seed.ts';

let bootstrapPromise: Promise<void> | null = null;
export function ensureBootstrapped() {
  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      await ensurePlatformDefaults();
      if (process.env['DEMO_MODE'] !== 'false') {
        await seedDemoWorkspace();
      }
    })().catch((err) => {
      bootstrapPromise = null;
      throw err;
    });
  }
  return bootstrapPromise;
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Baseline security headers (avoid X-Frame-Options so AI Studio preview iframe works)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  // Health endpoint (does not probe DB at startup)
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'restoforge', ts: new Date().toISOString() });
  });

  // Lazy DB bootstrap endpoint called by frontend on initial mount
  app.get('/api/bootstrap', async (_req, res) => {
    try {
      await ensureBootstrapped();
      res.json({
        ok: true,
        demoMode: process.env['DEMO_MODE'] !== 'false',
        demoAccounts:
          process.env['DEMO_MODE'] !== 'false'
            ? [
                { label: 'Super Admin', email: 'superadmin@restoforge.demo', role: 'Platform Owner' },
                { label: 'Restaurant Owner', email: 'owner@saffronhearth.demo', role: 'Saffron & Hearth' },
                { label: 'Branch Manager', email: 'manager@saffronhearth.demo', role: 'Saffron & Hearth' },
                { label: 'Cashier / POS Staff', email: 'staff@saffronhearth.demo', role: 'Saffron & Hearth' },
                { label: 'Tenant 2 Owner', email: 'owner@lahoreterrace.demo', role: 'Lahore Terrace Bistro' },
              ]
            : [],
      });
    } catch (err) {
      console.error('Bootstrap error:', err);
      res.status(500).json({ error: 'Database initialization failed. Check Cloud SQL environment variables.' });
    }
  });

  // Serve uploaded assets with strict path confinement
  const UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads');
  app.get('/api/uploads/:restaurantId/:filename', (req, res) => {
    const restaurantId = Number(req.params['restaurantId']);
    const filename = String(req.params['filename'] || '');
    if (!Number.isInteger(restaurantId) || !filename) {
      res.status(400).json({ error: 'Invalid file request' });
      return;
    }
    try {
      const tenantDir = path.resolve(UPLOAD_ROOT, `t_${restaurantId}`);
      const safePath = resolveSafeUploadPath(tenantDir, filename);
      if (!fs.existsSync(safePath)) {
        res.status(404).json({ error: 'File not found' });
        return;
      }
      res.sendFile(safePath);
    } catch {
      res.status(400).json({ error: 'Invalid file path' });
    }
  });

  // Mount API routes
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/public', publicRoutes);

  // Strict tenant-scoped /api/t/:restaurantId/* endpoints
  app.use('/api/t/:restaurantId', tenantOrgRoutes);
  app.use('/api/t/:restaurantId', menuTableRoutes);
  app.use('/api/t/:restaurantId', posOrderKdsRoutes);
  app.use('/api/t/:restaurantId', crmOpsRoutes);
  app.use('/api/t/:restaurantId', inventoryFinanceRoutes);
  app.use('/api/t/:restaurantId', integrationsSupportRoutes);

  // API 404 fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  return app;
}
