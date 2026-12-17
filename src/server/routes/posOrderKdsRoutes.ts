import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  branches,
  cashRegisters,
  customers,
  diningTables,
  kitchenStatusHistory,
  orderItems,
  orderPayments,
  orderRefunds,
  orders,
  registerSessions,
  users,
} from '../../db/schema.ts';
import { requireAuth, requireTenantAccess, type AuthRequest } from '../middleware/auth.ts';
import { roundMoney } from '../constants.ts';
import { writeAuditLog } from '../security.ts';
import { broadcastOrderTracking, broadcastToRestaurant } from '../realtime.ts';
import { createTransactionalOrder, deductRecipeInventoryForOrder } from '../services/orderProcessor.ts';

const router = Router({ mergeParams: true });
router.use(requireAuth);

// ============================================================================
// POS CHECKOUT
// ============================================================================

const posCheckoutSchema = z.object({
  branchId: z.number().int().positive(),
  tableId: z.number().int().positive().nullable().optional(),
  customerId: z.number().int().positive().nullable().optional(),
  orderType: z.enum(['dine_in', 'takeaway', 'delivery']).default('dine_in'),
  lines: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        quantity: z.number().int().min(1).max(100),
        variationId: z.number().int().positive().nullable().optional(),
        addonIds: z.array(z.number().int().positive()).optional(),
        notes: z.string().max(240).optional(),
      })
    )
    .min(1),
  couponCode: z.string().max(40).nullable().optional(),
  manualDiscount: z.number().min(0).optional(),
  deliveryZoneId: z.number().int().positive().nullable().optional(),
  deliveryAddress: z.string().max(300).optional(),
  deliveryInstructions: z.string().max(240).optional(),
  notes: z.string().max(300).optional(),
  registerSessionId: z.number().int().positive().nullable().optional(),
  payment: z
    .object({
      amount: z.number().positive(),
      method: z.enum(['cash', 'card', 'bank_transfer', 'digital', 'split']),
      reference: z.string().max(100).optional(),
      idempotencyKey: z.string().max(100).optional(),
    })
    .nullable()
    .optional(),
});

router.post(
  '/pos/checkout',
  requireTenantAccess({ permission: 'pos:use', service: 'pos' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = posCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid POS checkout payload', details: parsed.error.flatten() });
      return;
    }

    // Prevent duplicate payment via idempotencyKey check
    if (parsed.data.payment?.idempotencyKey) {
      const dup = await db
        .select()
        .from(orderPayments)
        .where(eq(orderPayments.idempotencyKey, parsed.data.payment.idempotencyKey))
        .limit(1);
      if (dup[0]) {
        res.status(409).json({ error: 'Duplicate payment request detected', existingOrderId: dup[0].orderId });
        return;
      }
    }

    try {
      const result = await createTransactionalOrder({
        restaurantId,
        ...parsed.data,
        createdByUserId: req.authUser!.id,
        initialStatus: 'confirmed',
      });

      await writeAuditLog({
        actorUserId: req.authUser!.id,
        restaurantId,
        branchId: parsed.data.branchId,
        action: 'pos.order.created',
        entityType: 'order',
        entityId: result.order.id,
        reference: result.order.orderNumber,
      });

      res.status(201).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'POS checkout failed';
      res.status(400).json({ error: msg });
    }
  }
);

// ============================================================================
// ORDERS LIST, DETAILS, PAYMENTS, REFUNDS, RECEIPTS
// ============================================================================

router.get('/orders', requireTenantAccess({ permission: 'orders:read' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const page = Math.max(1, Number(req.query['page']) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(req.query['pageSize']) || 20));
  const status = String(req.query['status'] || '').trim();
  const orderType = String(req.query['orderType'] || '').trim();
  const branchId = Number(req.query['branchId']);
  const search = String(req.query['search'] || '').trim();

  const conds = [eq(orders.restaurantId, restaurantId)];
  if (status && status !== 'all') conds.push(eq(orders.status, status));
  if (orderType && orderType !== 'all') conds.push(eq(orders.orderType, orderType));
  if (branchId > 0) conds.push(eq(orders.branchId, branchId));
  if (search) {
    conds.push(or(ilike(orders.orderNumber, `%${search}%`), ilike(orders.notes, `%${search}%`))!);
  }

  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(orders)
    .where(and(...conds));

  const rows = await db
    .select({
      order: orders,
      branchName: branches.name,
      tableNumber: diningTables.tableNumber,
      customerName: customers.name,
    })
    .from(orders)
    .innerJoin(branches, eq(orders.branchId, branches.id))
    .leftJoin(diningTables, eq(orders.tableId, diningTables.id))
    .leftJoin(customers, eq(orders.customerId, customers.id))
    .where(and(...conds))
    .orderBy(desc(orders.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  res.json({ orders: rows, total, page, pageSize });
});

router.get('/orders/:orderId', requireTenantAccess({ permission: 'orders:read' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const orderId = Number(req.params['orderId']);
  if (!Number.isInteger(orderId)) {
    res.status(400).json({ error: 'Invalid order ID' });
    return;
  }

  const orderRows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)))
    .limit(1);
  const order = orderRows[0];
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  const [items, payments, refunds, history, branchRows, tableRows, customerRows] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
    db.select().from(orderPayments).where(eq(orderPayments.orderId, order.id)),
    db.select().from(orderRefunds).where(eq(orderRefunds.orderId, order.id)),
    db
      .select({
        entry: kitchenStatusHistory,
        actorName: users.fullName,
      })
      .from(kitchenStatusHistory)
      .leftJoin(users, eq(kitchenStatusHistory.changedByUserId, users.id))
      .where(eq(kitchenStatusHistory.orderId, order.id))
      .orderBy(kitchenStatusHistory.createdAt),
    db.select().from(branches).where(eq(branches.id, order.branchId)).limit(1),
    order.tableId ? db.select().from(diningTables).where(eq(diningTables.id, order.tableId)).limit(1) : Promise.resolve([]),
    order.customerId ? db.select().from(customers).where(eq(customers.id, order.customerId)).limit(1) : Promise.resolve([]),
  ]);

  res.json({
    order,
    items,
    payments,
    refunds,
    history,
    branch: branchRows[0] ?? null,
    table: tableRows[0] ?? null,
    customer: customerRows[0] ?? null,
    restaurant: req.tenant!.restaurant,
  });
});

// Update Order / Kitchen Status
router.patch('/orders/:orderId/status', requireTenantAccess({ permission: 'orders:manage' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const orderId = Number(req.params['orderId']);
  const parsed = z
    .object({
      status: z.enum(['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'completed', 'cancelled']),
      cancellationReason: z.string().max(240).optional(),
    })
    .safeParse(req.body);

  if (!Number.isInteger(orderId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid status update' });
    return;
  }

  const updated = await db.transaction(async (tx) => {
    const existingRows = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) return null;

    const [ord] = await tx
      .update(orders)
      .set({
        status: parsed.data.status,
        cancellationReason: parsed.data.cancellationReason ?? existing.cancellationReason,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, orderId))
      .returning();

    await tx.insert(kitchenStatusHistory).values({
      restaurantId,
      orderId,
      fromStatus: existing.status,
      toStatus: parsed.data.status,
      changedByUserId: req.authUser!.id,
      note: parsed.data.cancellationReason ?? '',
    });

    if (parsed.data.status === 'confirmed' || parsed.data.status === 'completed') {
      await deductRecipeInventoryForOrder(tx as unknown as typeof db, {
        restaurantId,
        branchId: existing.branchId,
        orderId,
        actorUserId: req.authUser!.id,
        triggerEvent: parsed.data.status,
      });
    }

    if ((parsed.data.status === 'completed' || parsed.data.status === 'cancelled') && existing.tableId) {
      await tx
        .update(diningTables)
        .set({ status: parsed.data.status === 'completed' ? 'cleaning' : 'available' })
        .where(eq(diningTables.id, existing.tableId));
    }

    return ord;
  });

  if (!updated) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  broadcastToRestaurant(restaurantId, 'kds:status_changed', updated);
  broadcastOrderTracking(updated.publicTrackingToken, {
    status: updated.status,
    orderNumber: updated.orderNumber,
  });

  res.json({ order: updated });
});

// Record Payment (Supports Split / Partial Payments & Idempotency)
router.post('/orders/:orderId/payments', requireTenantAccess({ permission: 'pos:use' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const orderId = Number(req.params['orderId']);
  const parsed = z
    .object({
      amount: z.number().positive(),
      method: z.enum(['cash', 'card', 'bank_transfer', 'digital', 'split']),
      reference: z.string().max(100).optional().default(''),
      idempotencyKey: z.string().max(100).optional(),
      registerSessionId: z.number().int().positive().nullable().optional(),
    })
    .safeParse(req.body);

  if (!Number.isInteger(orderId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid payment data' });
    return;
  }

  if (parsed.data.idempotencyKey) {
    const dup = await db
      .select()
      .from(orderPayments)
      .where(eq(orderPayments.idempotencyKey, parsed.data.idempotencyKey))
      .limit(1);
    if (dup[0]) {
      res.status(409).json({ error: 'Duplicate payment prevented', payment: dup[0] });
      return;
    }
  }

  const result = await db.transaction(async (tx) => {
    const ordRows = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)))
      .limit(1);
    const ord = ordRows[0];
    if (!ord) return null;

    const remaining = roundMoney(Number(ord.totalAmount) - Number(ord.paidAmount));
    if (remaining <= 0) {
      throw new Error('Order is already paid in full.');
    }

    const applied = roundMoney(Math.min(remaining, parsed.data.amount));
    const [payment] = await tx
      .insert(orderPayments)
      .values({
        restaurantId,
        branchId: ord.branchId,
        orderId,
        registerSessionId: parsed.data.registerSessionId ?? ord.registerSessionId ?? null,
        amount: applied.toFixed(2),
        method: parsed.data.method,
        reference: parsed.data.reference,
        idempotencyKey: parsed.data.idempotencyKey ?? null,
        status: 'completed',
        recordedByUserId: req.authUser!.id,
      })
      .returning();

    const nextPaid = roundMoney(Number(ord.paidAmount) + applied);
    const nextPayStatus = nextPaid >= Number(ord.totalAmount) ? 'paid' : 'partial';

    const [updatedOrder] = await tx
      .update(orders)
      .set({ paidAmount: nextPaid.toFixed(2), paymentStatus: nextPayStatus, updatedAt: new Date() })
      .where(eq(orders.id, orderId))
      .returning();

    if (parsed.data.method === 'cash' && (parsed.data.registerSessionId || ord.registerSessionId)) {
      const regId = parsed.data.registerSessionId ?? ord.registerSessionId!;
      const regRows = await tx.select().from(registerSessions).where(eq(registerSessions.id, regId)).limit(1);
      if (regRows[0] && regRows[0].status === 'open') {
        const nextCashSales = roundMoney(Number(regRows[0].cashSalesTotal) + applied);
        const nextExpected = roundMoney(
          Number(regRows[0].openingCash) +
            nextCashSales -
            Number(regRows[0].cashExpensesTotal) -
            Number(regRows[0].cashRefundsTotal)
        );
        await tx
          .update(registerSessions)
          .set({ cashSalesTotal: nextCashSales.toFixed(2), expectedBalance: nextExpected.toFixed(2) })
          .where(eq(registerSessions.id, regId));
      }
    }

    return { payment, order: updatedOrder };
  });

  if (!result) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  await writeAuditLog({
    actorUserId: req.authUser!.id,
    restaurantId,
    branchId: result.order.branchId,
    action: 'order.payment.recorded',
    entityType: 'order_payment',
    entityId: result.payment.id,
    reference: result.order.orderNumber,
    metadata: { amount: result.payment.amount, method: result.payment.method },
  });

  broadcastToRestaurant(restaurantId, 'order:updated', result.order);
  res.status(201).json(result);
});

// Process Refund
router.post('/orders/:orderId/refund', requireTenantAccess({ permission: 'orders:refund' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const orderId = Number(req.params['orderId']);
  const parsed = z
    .object({
      amount: z.number().positive(),
      method: z.enum(['cash', 'card', 'bank_transfer', 'digital']).default('cash'),
      reason: z.string().min(3).max(240),
      registerSessionId: z.number().int().positive().nullable().optional(),
    })
    .safeParse(req.body);

  if (!Number.isInteger(orderId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid refund payload' });
    return;
  }

  try {
    const result = await db.transaction(async (tx) => {
      const ordRows = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)))
        .limit(1);
      const ord = ordRows[0];
      if (!ord) throw new Error('Order not found');
      if (parsed.data.amount > Number(ord.paidAmount)) {
        throw new Error('Refund amount cannot exceed paid amount.');
      }

      const [refund] = await tx
        .insert(orderRefunds)
        .values({
          restaurantId,
          branchId: ord.branchId,
          orderId,
          amount: parsed.data.amount.toFixed(2),
          method: parsed.data.method,
          reason: parsed.data.reason,
          recordedByUserId: req.authUser!.id,
          registerSessionId: parsed.data.registerSessionId ?? ord.registerSessionId ?? null,
        })
        .returning();

      const remainingPaid = roundMoney(Number(ord.paidAmount) - parsed.data.amount);
      const [updatedOrder] = await tx
        .update(orders)
        .set({
          paidAmount: remainingPaid.toFixed(2),
          paymentStatus: remainingPaid <= 0 ? 'refunded' : 'partial',
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderId))
        .returning();

      if (parsed.data.method === 'cash' && (parsed.data.registerSessionId || ord.registerSessionId)) {
        const regId = parsed.data.registerSessionId ?? ord.registerSessionId!;
        const regRows = await tx.select().from(registerSessions).where(eq(registerSessions.id, regId)).limit(1);
        if (regRows[0] && regRows[0].status === 'open') {
          const nextRefunds = roundMoney(Number(regRows[0].cashRefundsTotal) + parsed.data.amount);
          const nextExpected = roundMoney(
            Number(regRows[0].openingCash) +
              Number(regRows[0].cashSalesTotal) -
              Number(regRows[0].cashExpensesTotal) -
              nextRefunds
          );
          await tx
            .update(registerSessions)
            .set({ cashRefundsTotal: nextRefunds.toFixed(2), expectedBalance: nextExpected.toFixed(2) })
            .where(eq(registerSessions.id, regId));
        }
      }

      return { refund, order: updatedOrder };
    });

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      restaurantId,
      branchId: result.order.branchId,
      action: 'order.refund.issued',
      entityType: 'order_refund',
      entityId: result.refund.id,
      reference: result.order.orderNumber,
      metadata: { amount: parsed.data.amount, reason: parsed.data.reason },
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Refund failed' });
  }
});

// ============================================================================
// KITCHEN DISPLAY SYSTEM (KDS)
// ============================================================================

router.get('/kds', requireTenantAccess({ permission: 'kds:view', service: 'kds' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const branchId = Number(req.query['branchId']);

  const conds = [
    eq(orders.restaurantId, restaurantId),
    inArray(orders.status, ['pending', 'confirmed', 'preparing', 'ready']),
  ];
  if (branchId > 0) conds.push(eq(orders.branchId, branchId));

  const queue = await db
    .select({
      order: orders,
      tableNumber: diningTables.tableNumber,
      branchName: branches.name,
    })
    .from(orders)
    .innerJoin(branches, eq(orders.branchId, branches.id))
    .leftJoin(diningTables, eq(orders.tableId, diningTables.id))
    .where(and(...conds))
    .orderBy(orders.createdAt);

  const orderIds = queue.map((q) => q.order.id);
  const items = orderIds.length
    ? await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds))
    : [];

  res.json({
    tickets: queue.map((q) => ({
      ...q.order,
      tableNumber: q.tableNumber,
      branchName: q.branchName,
      items: items.filter((i) => i.orderId === q.order.id),
    })),
  });
});

// ============================================================================
// CASH REGISTERS & SHIFT MANAGEMENT
// ============================================================================

router.get('/registers', requireTenantAccess({ permission: 'cash_register:manage' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const regs = await db
    .select({
      register: cashRegisters,
      branchName: branches.name,
    })
    .from(cashRegisters)
    .innerJoin(branches, eq(cashRegisters.branchId, branches.id))
    .where(eq(cashRegisters.restaurantId, restaurantId));

  const sessRows = await db
    .select({
      session: registerSessions,
      registerName: cashRegisters.name,
      openedByName: users.fullName,
    })
    .from(registerSessions)
    .innerJoin(cashRegisters, eq(registerSessions.registerId, cashRegisters.id))
    .innerJoin(users, eq(registerSessions.openedByUserId, users.id))
    .where(eq(registerSessions.restaurantId, restaurantId))
    .orderBy(desc(registerSessions.openedAt))
    .limit(40);

  res.json({ registers: regs, sessions: sessRows });
});

router.post('/registers/open', requireTenantAccess({ permission: 'cash_register:manage' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const parsed = z
    .object({
      registerId: z.number().int().positive(),
      openingCash: z.number().min(0),
      notes: z.string().max(240).optional().default(''),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid opening balance' });
    return;
  }

  const regRows = await db
    .select()
    .from(cashRegisters)
    .where(and(eq(cashRegisters.id, parsed.data.registerId), eq(cashRegisters.restaurantId, restaurantId)))
    .limit(1);
  const reg = regRows[0];
  if (!reg) {
    res.status(404).json({ error: 'Cash register not found' });
    return;
  }

  const alreadyOpen = await db
    .select()
    .from(registerSessions)
    .where(and(eq(registerSessions.registerId, reg.id), eq(registerSessions.status, 'open')))
    .limit(1);
  if (alreadyOpen[0]) {
    res.status(409).json({ error: 'This register already has an open shift.' });
    return;
  }

  const [created] = await db
    .insert(registerSessions)
    .values({
      restaurantId,
      branchId: reg.branchId,
      registerId: reg.id,
      openedByUserId: req.authUser!.id,
      openingCash: parsed.data.openingCash.toFixed(2),
      expectedBalance: parsed.data.openingCash.toFixed(2),
      status: 'open',
      notes: parsed.data.notes,
    })
    .returning();

  await writeAuditLog({
    actorUserId: req.authUser!.id,
    restaurantId,
    branchId: reg.branchId,
    action: 'register.opened',
    entityType: 'register_session',
    entityId: created.id,
  });

  res.status(201).json({ session: created });
});

router.post('/registers/sessions/:sessionId/close', requireTenantAccess({ permission: 'cash_register:manage' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const sessionId = Number(req.params['sessionId']);
  const parsed = z
    .object({
      actualClosingBalance: z.number().min(0),
      notes: z.string().max(240).optional().default(''),
    })
    .safeParse(req.body);

  if (!Number.isInteger(sessionId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid closing balance' });
    return;
  }

  const sessRows = await db
    .select()
    .from(registerSessions)
    .where(and(eq(registerSessions.id, sessionId), eq(registerSessions.restaurantId, restaurantId)))
    .limit(1);
  const sess = sessRows[0];
  if (!sess || sess.status !== 'open') {
    res.status(404).json({ error: 'Open register session not found' });
    return;
  }

  const expected = Number(sess.expectedBalance);
  const diff = roundMoney(parsed.data.actualClosingBalance - expected);

  const [closed] = await db
    .update(registerSessions)
    .set({
      closedByUserId: req.authUser!.id,
      actualClosingBalance: parsed.data.actualClosingBalance.toFixed(2),
      cashDifference: diff.toFixed(2),
      status: 'closed',
      notes: parsed.data.notes || sess.notes,
      closedAt: new Date(),
    })
    .where(eq(registerSessions.id, sessionId))
    .returning();

  await writeAuditLog({
    actorUserId: req.authUser!.id,
    restaurantId,
    branchId: sess.branchId,
    action: 'register.closed',
    entityType: 'register_session',
    entityId: sessionId,
    metadata: { expectedBalance: expected, actualClosingBalance: parsed.data.actualClosingBalance, diff },
  });

  res.json({ session: closed });
});

export default router;
