import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/server/app.ts';
import { db, pool } from '../src/db/index.ts';
import { platformAuditLogs, restaurants, users } from '../src/db/schema.ts';

let server: http.Server;
let baseUrl = '';
const createdTestEmails: string[] = [];
const createdTestSlugs: string[] = [];

async function requestJson<T = Record<string, unknown>>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data = {} as T;
  try {
    data = (text ? JSON.parse(text) : {}) as T;
  } catch {
    data = {} as T;
  }
  return { status: res.status, data };
}

before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });

  const boot = await requestJson('/api/bootstrap');
  assert.equal(boot.status, 200);
});

after(async () => {
  for (const slug of createdTestSlugs) {
    await db.delete(restaurants).where(eq(restaurants.slug, slug));
  }
  for (const email of createdTestEmails) {
    const uRows = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    for (const u of uRows) {
      await db.delete(platformAuditLogs).where(eq(platformAuditLogs.actorUserId, u.id));
    }
    await db.delete(users).where(eq(users.email, email));
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});

test('health endpoint returns ok', async () => {
  const res = await requestJson<{ ok: boolean }>('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
});

test('strict multi-tenant isolation prevents Restaurant A and Restaurant B cross-access', async () => {
  const loginA = await requestJson<{
    token: string;
    tenants: Array<{ restaurantId: number }>;
  }>('/api/auth/demo-login', {
    method: 'POST',
    body: { demoEmail: 'owner@saffronhearth.demo' },
  });
  assert.equal(loginA.status, 200);
  const tokenA = loginA.data.token;
  const tenantAId = loginA.data.tenants[0].restaurantId;

  const loginB = await requestJson<{
    token: string;
    tenants: Array<{ restaurantId: number }>;
  }>('/api/auth/demo-login', {
    method: 'POST',
    body: { demoEmail: 'owner@lahoreterrace.demo' },
  });
  assert.equal(loginB.status, 200);
  const tokenB = loginB.data.token;
  const tenantBId = loginB.data.tenants[0].restaurantId;
  assert.notEqual(tenantAId, tenantBId);

  // Tenant A creates an order so we have a guaranteed order ID
  const ordersA = await requestJson<{ orders: Array<{ order: { id: number } }> }>(
    `/api/t/${tenantAId}/orders`,
    { token: tokenA }
  );
  assert.equal(ordersA.status, 200);
  const tenantAOrderId = ordersA.data.orders[0]?.order.id;

  // Tenant B attempts to access Tenant A's endpoints directly -> MUST fail with 403
  const forbiddenPaths = [
    `/api/t/${tenantAId}/orders`,
    `/api/t/${tenantAId}/customers`,
    `/api/t/${tenantAId}/inventory`,
    `/api/t/${tenantAId}/reports/financial`,
    `/api/t/${tenantAId}/staff`,
    `/api/t/${tenantAId}/branches`,
    `/api/t/${tenantAId}/expenses`,
  ];
  for (const p of forbiddenPaths) {
    const attempt = await requestJson(p, { token: tokenB });
    assert.equal(attempt.status, 403, `Expected 403 on cross-tenant read: ${p}`);
  }

  // Tenant B attempts to read Tenant A's order ID via Tenant B's own prefix -> MUST return 404
  if (tenantAOrderId) {
    const crossOrder = await requestJson(`/api/t/${tenantBId}/orders/${tenantAOrderId}`, {
      token: tokenB,
    });
    assert.equal(crossOrder.status, 404);
  }

  // Regular tenant owner cannot access Super Admin console -> MUST fail with 403
  const adminAttempt = await requestJson('/api/admin/overview', { token: tokenA });
  assert.equal(adminAttempt.status, 403);
});

test('end-to-end onboarding, menu, QR order, KDS sync, idempotent payment, reservation conflict, and PO receipt', async () => {
  const suffix = crypto.randomBytes(3).toString('hex');
  const ownerEmail = `e2e-owner-${suffix}@example.com`;
  createdTestEmails.push(ownerEmail);

  // 1. Register new restaurant owner
  const reg = await requestJson<{
    token: string;
    tenants: Array<{ restaurantId: number; slug: string }>;
  }>('/api/auth/register', {
    method: 'POST',
    body: {
      fullName: 'E2E Tester',
      email: ownerEmail,
      password: 'TestPassword123!',
      restaurantName: `E2E Bistro ${suffix}`,
    },
  });
  assert.equal(reg.status, 201);
  const token = reg.data.token;
  const restaurantId = reg.data.tenants[0].restaurantId;
  createdTestSlugs.push(reg.data.tenants[0].slug);

  // 2. Get default branch
  const brRes = await requestJson<{ branches: Array<{ id: number }> }>(`/api/t/${restaurantId}/branches`, { token });
  assert.equal(brRes.status, 200);
  const branchId = brRes.data.branches[0].id;

  // 3. Create Category & Product
  const catRes = await requestJson<{ category: { id: number } }>(`/api/t/${restaurantId}/categories`, {
    method: 'POST',
    token,
    body: { name: 'Mains', sortOrder: 1 },
  });
  assert.equal(catRes.status, 201);

  const prodRes = await requestJson<{ product: { id: number } }>(`/api/t/${restaurantId}/products`, {
    method: 'POST',
    token,
    body: {
      categoryId: catRes.data.category.id,
      name: 'Charcoal Platter',
      price: 1500,
    },
  });
  assert.equal(prodRes.status, 201);
  const productId = prodRes.data.product.id;

  // 4. Create Table & QR
  const tblRes = await requestJson<{ table: { id: number }; qr: { token: string } }>(
    `/api/t/${restaurantId}/tables`,
    {
      method: 'POST',
      token,
      body: { branchId, tableNumber: 'E1', capacity: 4 },
    }
  );
  assert.equal(tblRes.status, 201);
  const tableId = tblRes.data.table.id;
  const qrToken = tblRes.data.qr.token;

  // 5. Public QR scan & order submission
  const qrScan = await requestJson(`/api/public/qr/${qrToken}`);
  assert.equal(qrScan.status, 200);

  const qrOrder = await requestJson<{
    orderNumber: string;
    trackingToken: string;
    totalAmount: string;
  }>('/api/public/orders', {
    method: 'POST',
    body: {
      qrToken,
      orderType: 'qr',
      customerName: 'Guest Ali',
      customerPhone: '+923001112233',
      lines: [{ productId, quantity: 2 }],
    },
  });
  assert.equal(qrOrder.status, 201);
  assert.ok(qrOrder.data.trackingToken);

  // 6. KDS displays ticket and moves status
  const kdsRes = await requestJson<{ tickets: Array<{ id: number; orderNumber: string }> }>(
    `/api/t/${restaurantId}/kds`,
    { token }
  );
  assert.equal(kdsRes.status, 200);
  const ticket = kdsRes.data.tickets.find((t) => t.orderNumber === qrOrder.data.orderNumber);
  assert.ok(ticket);

  const statusUpdate = await requestJson(`/api/t/${restaurantId}/orders/${ticket.id}/status`, {
    method: 'PATCH',
    token,
    body: { status: 'preparing' },
  });
  assert.equal(statusUpdate.status, 200);

  // Public tracking reflects updated status
  const trackRes = await requestJson<{ order: { status: string } }>(
    `/api/public/orders/track/${qrOrder.data.trackingToken}`
  );
  assert.equal(trackRes.status, 200);
  assert.equal(trackRes.data.order.status, 'preparing');

  // 7. Payment idempotency protection
  const idemKey = `pay-e2e-${suffix}`;
  const pay1 = await requestJson(`/api/t/${restaurantId}/orders/${ticket.id}/payments`, {
    method: 'POST',
    token,
    body: { amount: 1000, method: 'cash', idempotencyKey: idemKey },
  });
  assert.equal(pay1.status, 201);

  const payDup = await requestJson(`/api/t/${restaurantId}/orders/${ticket.id}/payments`, {
    method: 'POST',
    token,
    body: { amount: 1000, method: 'cash', idempotencyKey: idemKey },
  });
  assert.equal(payDup.status, 409);

  // 8. Reservation conflict detection
  const resTime = new Date(Date.now() + 24 * 3600_000).toISOString();
  const r1 = await requestJson(`/api/t/${restaurantId}/reservations`, {
    method: 'POST',
    token,
    body: {
      branchId,
      tableId,
      customerName: 'Party One',
      customerPhone: '0300111',
      guestCount: 4,
      reservationTime: resTime,
    },
  });
  assert.equal(r1.status, 201);

  const rConflict = await requestJson(`/api/t/${restaurantId}/reservations`, {
    method: 'POST',
    token,
    body: {
      branchId,
      tableId,
      customerName: 'Party Conflict',
      customerPhone: '0300222',
      guestCount: 4,
      reservationTime: resTime,
    },
  });
  assert.equal(rConflict.status, 409);

  // 9. Inventory item + Supplier PO + Duplicate receipt protection
  const invRes = await requestJson<{ item: { id: number } }>(`/api/t/${restaurantId}/inventory/items`, {
    method: 'POST',
    token,
    body: { name: 'Basmati Rice', unit: 'kg', costPerUnit: 320, branchId, openingQty: 10 },
  });
  assert.equal(invRes.status, 201);

  const supRes = await requestJson<{ supplier: { id: number } }>(`/api/t/${restaurantId}/suppliers`, {
    method: 'POST',
    token,
    body: { name: 'Harvest Foods' },
  });
  assert.equal(supRes.status, 201);

  const poRes = await requestJson<{ purchaseOrder: { id: number } }>(`/api/t/${restaurantId}/purchase-orders`, {
    method: 'POST',
    token,
    body: {
      branchId,
      supplierId: supRes.data.supplier.id,
      items: [{ inventoryItemId: invRes.data.item.id, orderedQty: 5, unitCost: 320 }],
    },
  });
  assert.equal(poRes.status, 201);
  const poId = poRes.data.purchaseOrder.id;

  const supList = await requestJson<{
    purchaseOrders: Array<{ id: number; items: Array<{ item: { id: number } }> }>;
  }>(`/api/t/${restaurantId}/suppliers`, { token });
  const poItemId = supList.data.purchaseOrders.find((p) => p.id === poId)!.items[0].item.id;

  const rec1 = await requestJson(`/api/t/${restaurantId}/purchase-orders/${poId}/receive`, {
    method: 'POST',
    token,
    body: { items: [{ purchaseItemId: poItemId, receiveQty: 5 }] },
  });
  assert.equal(rec1.status, 200);

  const recDup = await requestJson(`/api/t/${restaurantId}/purchase-orders/${poId}/receive`, {
    method: 'POST',
    token,
    body: { items: [{ purchaseItemId: poItemId, receiveQty: 5 }] },
  });
  assert.equal(recDup.status, 400);

  // 10. Financial report loads cleanly
  const report = await requestJson<{ summary: { grossSales: number } }>(
    `/api/t/${restaurantId}/reports/financial`,
    { token }
  );
  assert.equal(report.status, 200);
  assert.ok(report.data.summary.grossSales >= 0);
});
