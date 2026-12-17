# RestoForge API Reference

All authenticated routes require `Authorization: Bearer <token>` (either a database session token `rf_sess_...` or a Firebase ID token).

## Public & Health Endpoints
- `GET /api/health` — Service liveness check
- `GET /api/bootstrap` — Lazy schema defaults & demo persona metadata
- `GET /api/public/restaurants/:slug` — Public storefront data, branches, menu categories/products, delivery zones
- `GET /api/public/qr/:token` — Resolve table QR context & increment scan counter
- `POST /api/public/orders` — Submit customer QR, pickup, or delivery order (returns `trackingToken`)
- `GET /api/public/orders/track/:trackingToken` — Read-only order progress for a single tracking token
- `POST /api/public/reservations` — Submit public table reservation request

## Authentication (`/api/auth`)
- `POST /api/auth/register` — Register new owner + optional restaurant workspace
- `POST /api/auth/login` — Email/password login returning opaque bearer session
- `POST /api/auth/firebase-sync` — Sync Firebase Google Sign-In identity to local PostgreSQL user
- `POST /api/auth/demo-login` — Quick demo sign-in (`DEMO_MODE !== 'false'`)
- `GET /api/auth/me` — Current user profile + active restaurant memberships/services
- `POST /api/auth/logout` — Revoke active session
- `GET /api/auth/sessions` & `POST /api/auth/sessions/:sessionId/revoke` — Session inspection & revocation
- `POST /api/auth/forgot-password` & `POST /api/auth/reset-password` — Hashed password reset tokens

## Super Admin (`/api/admin`) — Requires `platformRole === 'super_admin'`
- `GET /api/admin/overview` — Platform KPIs & recent audit activity
- `GET /api/admin/restaurants` & `POST /api/admin/restaurants` — List/search/onboard restaurants
- `GET /api/admin/restaurants/:id` — Restaurant profile details
- `PATCH /api/admin/restaurants/:id/status` — Activate, suspend, trial, or archive restaurant
- `POST /api/admin/restaurants/:id/subscription` — Assign/upgrade subscription plan & generate invoice
- `PUT /api/admin/restaurants/:id/services` — Toggle any of the 20 modular tenant services
- `GET /api/admin/plans` & `PUT /api/admin/plans/:id` — Subscription tiers management
- `GET /api/admin/billing` & `POST /api/admin/billing/invoices/:invoiceId/pay` — Invoices & manual payments/refunds
- `GET /api/admin/settings` & `PUT /api/admin/settings` — Platform configuration
- `GET /api/admin/support`, `GET /api/admin/support/:ticketId`, `POST /api/admin/support/:ticketId/reply`
- `GET /api/admin/audit-logs`
- `POST /api/admin/demo/reset` — Safe reset affecting `isDemo = true` records only

## Tenant Workspace (`/api/t/:restaurantId`) — Strictly Tenant-Isolated
- `GET /dashboard` — Restaurant KPIs, daily revenue, top items, payment split, branch totals
- `GET /settings`, `PUT /settings`, `GET /export`
- `GET /branches`, `POST /branches`, `PATCH /branches/:branchId`
- `GET /roles`, `POST /roles`, `GET /staff`, `POST /staff`, `PATCH /staff/:membershipId`
- `GET /shifts`, `POST /shifts`, `POST /attendance/action`
- `GET /domains`, `POST /domains`
- `GET /menu`, `POST /categories`, `PATCH /categories/:categoryId`, `POST /products`, `PATCH /products/:productId`
- `GET /tables`, `POST /tables`, `PATCH /tables/:tableId`, `DELETE /tables/:tableId`, `POST /tables/:tableId/transfer`
- `POST /tables/:tableId/qr/regenerate`, `POST /tables/:tableId/qr/revoke`
- `POST /pos/checkout`, `GET /orders`, `GET /orders/:orderId`, `PATCH /orders/:orderId/status`, `POST /orders/:orderId/payments`, `POST /orders/:orderId/refund`
- `GET /kds`
- `GET /registers`, `POST /registers/open`, `POST /registers/sessions/:sessionId/close`
- `GET /customers`, `POST /customers`, `GET /customers/:customerId/orders`
- `GET /reservations`, `POST /reservations`, `PATCH /reservations/:resId/status`
- `GET /delivery-zones`, `POST /delivery-zones`, `GET /deliveries`, `PATCH /deliveries/:deliveryId`
- `GET /loyalty`, `POST /coupons`, `PATCH /coupons/:couponId`
- `GET /inventory`, `POST /inventory/items`, `POST /inventory/adjust`, `POST /inventory/transfer`
- `GET /recipes`, `POST /recipes`
- `GET /suppliers`, `POST /suppliers`, `POST /purchase-orders`, `POST /purchase-orders/:poId/receive`, `POST /suppliers/:supplierId/pay`
- `GET /expenses`, `POST /expenses`, `GET /reports/financial`
- `GET /whatsapp`, `PUT /whatsapp`, `PUT /whatsapp/templates/:templateId`
- `GET /notifications`, `POST /notifications/read-all`
- `GET /support`, `POST /support`, `GET /support/:ticketId/messages`, `POST /support/:ticketId/reply`
- `GET /audit-logs`, `POST /uploads`

## Real-Time WebSockets (`/ws`)
- Client sends `{ "type": "subscribe_tenant", "token": "...", "restaurantId": 1 }` (verified against DB membership)
  - Receives `order:created`, `order:updated`, `kds:status_changed`, `table:updated`
- Client sends `{ "type": "subscribe_tracking", "trackingToken": "..." }`
  - Receives `tracking:updated` for that specific customer order only.
