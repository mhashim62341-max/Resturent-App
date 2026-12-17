import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, ilike, or } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  coupons,
  customers,
  deliveries,
  deliveryZones,
  diningTables,
  loyaltyAccounts,
  loyaltyTransactions,
  orders,
  reservations,
} from '../../db/schema.ts';
import { requireAuth, requireTenantAccess, type AuthRequest } from '../middleware/auth.ts';
import { broadcastToRestaurant } from '../realtime.ts';

const router = Router({ mergeParams: true });
router.use(requireAuth);

// ============================================================================
// CUSTOMERS CRM
// ============================================================================

router.get('/customers', requireTenantAccess({ service: 'customers' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const search = String(req.query['search'] || '').trim();
  const conds = [eq(customers.restaurantId, restaurantId)];
  if (search) {
    conds.push(
      or(ilike(customers.name, `%${search}%`), ilike(customers.phone, `%${search}%`), ilike(customers.email, `%${search}%`))!
    );
  }
  const rows = await db.select().from(customers).where(and(...conds)).orderBy(desc(customers.totalSpent)).limit(100);
  res.json({ customers: rows });
});

router.post(
  '/customers',
  requireTenantAccess({ permission: 'customers:manage', service: 'customers' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        name: z.string().min(2).max(120),
        phone: z.string().max(40).optional().default(''),
        email: z.string().max(120).optional().default(''),
        address: z.string().max(300).optional().default(''),
        notes: z.string().max(400).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid customer data' });
      return;
    }
    const [created] = await db.insert(customers).values({ restaurantId, ...parsed.data }).returning();
    res.status(201).json({ customer: created });
  }
);

router.get('/customers/:customerId/orders', requireTenantAccess({ service: 'customers' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const customerId = Number(req.params['customerId']);
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.restaurantId, restaurantId), eq(orders.customerId, customerId)))
    .orderBy(desc(orders.createdAt))
    .limit(50);
  res.json({ orders: rows });
});

// ============================================================================
// RESERVATIONS (WITH CONFLICT DETECTION)
// ============================================================================

router.get('/reservations', requireTenantAccess({ service: 'reservations' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const branchId = Number(req.query['branchId']);
  const cond = branchId > 0
    ? and(eq(reservations.restaurantId, restaurantId), eq(reservations.branchId, branchId))
    : eq(reservations.restaurantId, restaurantId);

  const rows = await db
    .select({
      reservation: reservations,
      tableNumber: diningTables.tableNumber,
    })
    .from(reservations)
    .leftJoin(diningTables, eq(reservations.tableId, diningTables.id))
    .where(cond)
    .orderBy(desc(reservations.reservationTime));

  res.json({ reservations: rows });
});

router.post(
  '/reservations',
  requireTenantAccess({ permission: 'reservations:manage', service: 'reservations' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        branchId: z.number().int().positive(),
        tableId: z.number().int().positive().nullable().optional(),
        customerName: z.string().min(2).max(120),
        customerPhone: z.string().min(4).max(40),
        customerEmail: z.string().max(120).optional().default(''),
        guestCount: z.number().int().min(1).max(40),
        reservationTime: z.string(),
        durationMinutes: z.number().int().min(30).max(360).default(90),
        isWalkIn: z.boolean().optional().default(false),
        specialRequests: z.string().max(300).optional().default(''),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reservation payload' });
      return;
    }

    const start = new Date(parsed.data.reservationTime);
    if (Number.isNaN(start.getTime())) {
      res.status(400).json({ error: 'Invalid reservation date/time' });
      return;
    }
    const end = new Date(start.getTime() + parsed.data.durationMinutes * 60000);

    // Conflict check if tableId is specified
    if (parsed.data.tableId) {
      const existing = await db
        .select()
        .from(reservations)
        .where(
          and(
            eq(reservations.restaurantId, restaurantId),
            eq(reservations.tableId, parsed.data.tableId)
          )
        );
      const conflict = existing.find((r) => {
        if (['cancelled', 'rejected', 'completed'].includes(r.status)) return false;
        const rStart = new Date(r.reservationTime);
        const rEnd = new Date(rStart.getTime() + r.durationMinutes * 60000);
        return start < rEnd && end > rStart;
      });
      if (conflict) {
        res.status(409).json({
          error: `Table already reserved around ${new Date(conflict.reservationTime).toLocaleTimeString()}`,
        });
        return;
      }
    }

    const [created] = await db
      .insert(reservations)
      .values({
        restaurantId,
        branchId: parsed.data.branchId,
        tableId: parsed.data.tableId ?? null,
        customerName: parsed.data.customerName,
        customerPhone: parsed.data.customerPhone,
        customerEmail: parsed.data.customerEmail,
        guestCount: parsed.data.guestCount,
        reservationTime: start,
        durationMinutes: parsed.data.durationMinutes,
        status: parsed.data.isWalkIn ? 'seated' : 'confirmed',
        isWalkIn: parsed.data.isWalkIn,
        specialRequests: parsed.data.specialRequests,
      })
      .returning();

    if (parsed.data.tableId && parsed.data.isWalkIn) {
      await db
        .update(diningTables)
        .set({ status: 'occupied' })
        .where(and(eq(diningTables.id, parsed.data.tableId), eq(diningTables.restaurantId, restaurantId)));
    }

    res.status(201).json({ reservation: created });
  }
);

router.patch(
  '/reservations/:resId/status',
  requireTenantAccess({ permission: 'reservations:manage', service: 'reservations' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const resId = Number(req.params['resId']);
    const parsed = z
      .object({
        status: z.enum(['pending', 'confirmed', 'seated', 'rejected', 'cancelled', 'completed']),
        tableId: z.number().int().positive().nullable().optional(),
      })
      .safeParse(req.body);
    if (!Number.isInteger(resId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid reservation update' });
      return;
    }

    const [updated] = await db
      .update(reservations)
      .set({
        status: parsed.data.status,
        ...(parsed.data.tableId !== undefined ? { tableId: parsed.data.tableId } : {}),
      })
      .where(and(eq(reservations.id, resId), eq(reservations.restaurantId, restaurantId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Reservation not found' });
      return;
    }

    if (updated.tableId) {
      if (parsed.data.status === 'seated') {
        await db.update(diningTables).set({ status: 'occupied' }).where(eq(diningTables.id, updated.tableId));
      } else if (parsed.data.status === 'confirmed') {
        await db.update(diningTables).set({ status: 'reserved' }).where(eq(diningTables.id, updated.tableId));
      } else if (parsed.data.status === 'completed' || parsed.data.status === 'cancelled') {
        await db.update(diningTables).set({ status: 'available' }).where(eq(diningTables.id, updated.tableId));
      }
    }

    res.json({ reservation: updated });
  }
);

// ============================================================================
// DELIVERY ZONES & DISPATCH
// ============================================================================

router.get('/delivery-zones', requireTenantAccess({ service: 'delivery' }), async (req: AuthRequest, res) => {
  const rows = await db
    .select()
    .from(deliveryZones)
    .where(eq(deliveryZones.restaurantId, req.tenant!.restaurant.id));
  res.json({ zones: rows });
});

router.post(
  '/delivery-zones',
  requireTenantAccess({ permission: 'delivery:manage', service: 'delivery' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        branchId: z.number().int().positive(),
        name: z.string().min(2).max(100),
        fee: z.number().min(0),
        minOrderAmount: z.number().min(0).default(0),
        estimatedMinutes: z.number().int().min(5).max(180).default(40),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid delivery zone' });
      return;
    }
    const [created] = await db
      .insert(deliveryZones)
      .values({
        restaurantId,
        branchId: parsed.data.branchId,
        name: parsed.data.name,
        fee: parsed.data.fee.toFixed(2),
        minOrderAmount: parsed.data.minOrderAmount.toFixed(2),
        estimatedMinutes: parsed.data.estimatedMinutes,
      })
      .returning();
    res.status(201).json({ zone: created });
  }
);

router.get('/deliveries', requireTenantAccess({ service: 'delivery' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const rows = await db
    .select({
      delivery: deliveries,
      orderNumber: orders.orderNumber,
      totalAmount: orders.totalAmount,
      paymentStatus: orders.paymentStatus,
      zoneName: deliveryZones.name,
    })
    .from(deliveries)
    .innerJoin(orders, eq(deliveries.orderId, orders.id))
    .leftJoin(deliveryZones, eq(deliveries.zoneId, deliveryZones.id))
    .where(eq(deliveries.restaurantId, restaurantId))
    .orderBy(desc(deliveries.createdAt));

  res.json({ deliveries: rows });
});

router.patch(
  '/deliveries/:deliveryId',
  requireTenantAccess({ permission: 'delivery:manage', service: 'delivery' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const deliveryId = Number(req.params['deliveryId']);
    const parsed = z
      .object({
        status: z
          .enum([
            'pending',
            'accepted',
            'preparing',
            'ready',
            'assigned',
            'out_for_delivery',
            'delivered',
            'failed',
            'cancelled',
          ])
          .optional(),
        driverName: z.string().max(100).optional(),
        driverPhone: z.string().max(40).optional(),
        estimatedMinutes: z.number().int().min(5).max(180).optional(),
      })
      .safeParse(req.body);
    if (!Number.isInteger(deliveryId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid delivery update' });
      return;
    }

    const [updated] = await db
      .update(deliveries)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(deliveries.id, deliveryId), eq(deliveries.restaurantId, restaurantId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Delivery record not found' });
      return;
    }

    if (parsed.data.status === 'out_for_delivery') {
      await db.update(orders).set({ status: 'out_for_delivery' }).where(eq(orders.id, updated.orderId));
    } else if (parsed.data.status === 'delivered') {
      await db.update(orders).set({ status: 'completed' }).where(eq(orders.id, updated.orderId));
    }

    broadcastToRestaurant(restaurantId, 'order:updated', { orderId: updated.orderId, deliveryStatus: updated.status });
    res.json({ delivery: updated });
  }
);

// ============================================================================
// LOYALTY & COUPONS
// ============================================================================

router.get('/loyalty', requireTenantAccess({ service: 'loyalty' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const accounts = await db
    .select({
      account: loyaltyAccounts,
      customerName: customers.name,
      customerPhone: customers.phone,
    })
    .from(loyaltyAccounts)
    .innerJoin(customers, eq(loyaltyAccounts.customerId, customers.id))
    .where(eq(loyaltyAccounts.restaurantId, restaurantId))
    .orderBy(desc(loyaltyAccounts.pointsBalance));

  const txRows = await db
    .select()
    .from(loyaltyTransactions)
    .where(eq(loyaltyTransactions.restaurantId, restaurantId))
    .orderBy(desc(loyaltyTransactions.createdAt))
    .limit(50);

  const couponRows = await db
    .select()
    .from(coupons)
    .where(eq(coupons.restaurantId, restaurantId))
    .orderBy(desc(coupons.createdAt));

  res.json({ accounts, transactions: txRows, coupons: couponRows });
});

router.post(
  '/coupons',
  requireTenantAccess({ permission: 'loyalty:manage', service: 'loyalty' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        code: z.string().min(3).max(30),
        discountType: z.enum(['percentage', 'fixed']),
        discountValue: z.number().positive(),
        minOrderAmount: z.number().min(0).default(0),
        maxUses: z.number().int().positive().nullable().optional(),
        validUntil: z.string().nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid coupon payload' });
      return;
    }

    const [created] = await db
      .insert(coupons)
      .values({
        restaurantId,
        code: parsed.data.code.trim().toUpperCase(),
        discountType: parsed.data.discountType,
        discountValue: parsed.data.discountValue.toFixed(2),
        minOrderAmount: parsed.data.minOrderAmount.toFixed(2),
        maxUses: parsed.data.maxUses ?? null,
        validUntil: parsed.data.validUntil ? new Date(parsed.data.validUntil) : null,
        isActive: true,
      })
      .returning();

    res.status(201).json({ coupon: created });
  }
);

router.patch(
  '/coupons/:couponId',
  requireTenantAccess({ permission: 'loyalty:manage', service: 'loyalty' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const couponId = Number(req.params['couponId']);
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!Number.isInteger(couponId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid coupon toggle' });
      return;
    }
    const [updated] = await db
      .update(coupons)
      .set({ isActive: parsed.data.isActive })
      .where(and(eq(coupons.id, couponId), eq(coupons.restaurantId, restaurantId)))
      .returning();
    res.json({ coupon: updated });
  }
);

export default router;
