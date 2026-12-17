# RestoForge — Multi-Tenant Restaurant Operations & SaaS Platform

RestoForge is a complete multi-tenant hospitality management SaaS built on React, TypeScript, Tailwind CSS, Express, WebSockets, Drizzle ORM, and PostgreSQL (Cloud SQL).

---

## 1. Software Overview
RestoForge operates two strictly separated layers:
- **Platform Layer (Super Admin Console `/admin`)**: Restaurant onboarding, subscription plans (`Starter`, `Basic`, `Professional`, `Enterprise`), manual subscription billing & invoicing, per-tenant feature/service toggles (20 modular services), platform settings, support inbox, audit logs, and safe demo resets.
- **Tenant Layer (Restaurant Workspace `/app/*` & Public Storefronts `/r/:slug`, `/qr/:token`, `/track/:trackingToken`)**: Multi-branch operations, touchscreen POS with variations/add-ons/split payments, real-time WebSocket Kitchen Display System (KDS), cash register shifts & reconciliation, dining tables + cryptographic per-table QR codes, reservations with conflict checks, delivery zones & dispatch, customer CRM, loyalty & coupons, ingredient inventory ledger, recipes & food costing, supplier POs, expenses, financial statements, WhatsApp config, and custom domain DNS setup.

## 2. Multi-Tenant Architecture
- Every tenant-owned PostgreSQL table carries a mandatory `restaurant_id` foreign key (and `branch_id` where branch-scoped).
- Every `/api/t/:restaurantId/*` endpoint passes through `requireAuth` + `requireTenantAccess()` middleware which validates:
  1. Active user status (`active` vs `suspended`).
  2. Active `restaurant_memberships` record for the requested `restaurantId`.
  3. Non-suspended/non-archived restaurant status and subscription expiry checks.
  4. Granular role permissions (`pos:use`, `orders:refund`, `staff:manage`, `reports:view`, etc.).
  5. Enabled service flags provisioned by the Super Admin.
- Every SQL query filters explicitly by `restaurantId`.

## 3. Folder Structure
- `/server.ts` — HTTP + WebSocket + Vite dev/prod entry point (port `3000`)
- `/src/db/` — Drizzle configuration (`drizzle.config.ts`), Cloud SQL pool (`index.ts`), and 53-table schema (`schema.ts`)
- `/src/server/` — Middleware (`middleware/auth.ts`), security utilities (`security.ts`), WebSocket hub (`realtime.ts`), pure calculation helpers (`constants.ts`), transactional order/inventory engine (`services/orderProcessor.ts`), seeders (`seed.ts`, `tenantProvisioner.ts`), and route modules (`routes/*.ts`)
- `/src/pages/` — Landing/Auth, Super Admin Console, Tenant Modules, Public Storefront, QR Ordering & Tracker
- `/tests/` — Unit tests (`pos-finance.test.ts`) and live PostgreSQL cross-tenant isolation & E2E API tests (`tenant-isolation-e2e.test.ts`)
- `/docs/API.md` — API endpoint reference

## 4. Key Dependencies
- **Frontend**: React 19, Vite 8, Tailwind CSS v4, React Router v7, TanStack Query v5, Lucide Icons, Firebase Web SDK
- **Backend**: Express 4, `ws` WebSockets, Zod v4, Drizzle ORM, `pg` PostgreSQL driver, `firebase-admin`, `qrcode`
- **Tooling**: TypeScript, `tsx`, `drizzle-kit`

## 5. PostgreSQL & Cloud SQL Setup
RestoForge connects to PostgreSQL using Cloud SQL environment variables via `pg.Pool`:
- `SQL_HOST` (Cloud SQL Unix socket or host)
- `SQL_USER`
- `SQL_PASSWORD`
- `SQL_DB_NAME`
- `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD` (used by Drizzle Kit schema updates)

## 6. Environment Variables (`.env.example`)
See `/.env.example`:
- `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`
- `APP_URL`, `SESSION_SECRET`, `SUPER_ADMIN_EMAIL`, `DEMO_MODE`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`

## 7. Creating the Database
On standalone PostgreSQL, create a database and grant privileges before pushing schema:
```sql
CREATE DATABASE restoforge;
```
On Google AI Studio, Cloud SQL provisioning creates and injects database credentials automatically.

## 8. Pushing Drizzle Schema
```bash
npx drizzle-kit push --config src/db/drizzle.config.ts
```

## 9. Demo Workspace & Accounts (`DEMO_MODE=true`)
The `/api/bootstrap` endpoint lazily initializes platform defaults (`subscription_plans`, `platform_settings`) and two independent demo restaurants (`Saffron & Hearth` and `Lahore Terrace Bistro`):
- Super Admin: `superadmin@restoforge.demo`
- Restaurant Owner (Tenant 1): `owner@saffronhearth.demo`
- Branch Manager (Tenant 1): `manager@saffronhearth.demo`
- Cashier / POS Staff (Tenant 1): `staff@saffronhearth.demo`
- Restaurant Owner (Tenant 2): `owner@lahoreterrace.demo`
- Demo Password: `DemoPass123!`

Set `DEMO_MODE="false"` in production to disable automatic demo seeding and demo quick-login buttons.

## 10. Running Development Server
```bash
npm install
npm run dev
```
Serves frontend + backend + WebSockets on `http://localhost:3000`.

## 11. Running Automated Tests
```bash
npm test
```
Runs unit tests (POS totals, tax-inclusive math, COGS/profit calculations, scrypt hashing) and full HTTP E2E + multi-tenant isolation tests against PostgreSQL.

## 12. Building for Production
```bash
npm run lint
npm run build
```

## 13. Production Startup & Deployment
```bash
NODE_ENV=production npm start
```
Behind Nginx or Cloud Run, configure reverse proxy headers (`X-Forwarded-For`, `X-Forwarded-Proto`) and ensure WebSocket `Upgrade` / `Connection` headers are forwarded on `/ws`.

## 14. Custom Domain Routing & Verification
Restaurants add custom subdomains under **Organization -> Domains & WhatsApp**. The backend generates a unique `verificationTxtToken` (`restoforge-verify=...`) and marks the domain `pending_dns`. In production, configure your reverse proxy / Ingress to inspect the `Host` header, resolve verified `domain_settings` rows, and issue wildcard or ACME certificates once DNS TXT and CNAME records propagate.

## 15. HTTPS Setup
Use Cloud Run managed TLS, Cloudflare, or Certbot + Nginx in front of port `3000` so browser sessions, Firebase Auth popups, and WebSockets (`wss://`) operate securely over HTTPS.

## 16. WhatsApp Business Cloud API Setup
In **Organization -> Domains & WhatsApp**, supply a Meta Cloud API Phone Number ID, Business Account ID, and permanent System User Access Token. Access tokens are stored server-side and never returned in API responses. Configure `WHATSAPP_WEBHOOK_VERIFY_TOKEN` when attaching Meta delivery webhooks.

## 17. Modular Payment Gateways
POS and billing payments record `method`, `reference`, `amount`, and `idempotencyKey`. To add Stripe, JazzCash, EasyPaisa, or PayFast checkout links, implement a gateway adapter under `src/server/services/` that creates an external checkout intent and reconciles webhook callbacks idempotently into `order_payments` / `subscription_payments`.

## 18. Backup & Recovery
- **PostgreSQL**: Schedule automated daily `pg_dump` snapshots or Cloud SQL point-in-time recovery (PITR) backups.
- **Tenant JSON Export**: Authorized owners/managers can download a structured JSON snapshot anytime from **Organization -> Settings -> Export JSON Backup** (`/api/t/:restaurantId/export`).
- **Uploaded Assets**: Back up the `/uploads` directory alongside database snapshots, or mount persistent storage (GCS / S3).
