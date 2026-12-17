import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  attendanceLogs,
  branches,
  cashRegisters,
  customers,
  diningTables,
  domainSettings,
  expenses,
  inventoryItems,
  menuCategories,
  menuProducts,
  orderItems,
  orderPayments,
  orderRefunds,
  orders,
  reservations,
  restaurantMemberships,
  restaurants,
  roles,
  staffShifts,
  stockBalances,
  subscriptions,
  subscriptionPlans,
  users,
} from '../../db/schema.ts';
import { requireAuth, requireTenantAccess, type AuthRequest } from '../middleware/auth.ts';
import { calculateFinancialSummary, roundMoney } from '../constants.ts';
import { hashPassword, writeAuditLog } from '../security.ts';

const router = Router({ mergeParams: true });
router.use(requireAuth);

// Restaurant Dashboard KPIs, Charts & Quick Summary
router.get('/dashboard', requireTenantAccess(), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const branchIdParam = Number(req.query['branchId']);
  const days = Math.min(90, Math.max(1, Number(req.query['days']) || 14));

  try {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const periodStart = new Date();
    periodStart.setDate(periodStart.getDate() - days);
    periodStart.setHours(0, 0, 0, 0);

    const orderFilter = branchIdParam > 0
      ? and(eq(orders.restaurantId, restaurantId), eq(orders.branchId, branchIdParam))
      : eq(orders.restaurantId, restaurantId);

    const allOrders = await db.select().from(orders).where(orderFilter);
    const todayOrders = allOrders.filter((o) => new Date(o.createdAt) >= startOfToday && o.status !== 'cancelled');
    const periodOrders = allOrders.filter((o) => new Date(o.createdAt) >= periodStart && o.status !== 'cancelled');

    const grossSales = todayOrders.reduce((acc, o) => acc + Number(o.subtotal) + Number(o.serviceChargeAmount) + Number(o.deliveryFee), 0);
    const discounts = todayOrders.reduce((acc, o) => acc + Number(o.discountAmount), 0);
    const taxCollected = todayOrders.reduce((acc, o) => acc + Number(o.taxAmount), 0);

    const refundRows = await db
      .select()
      .from(orderRefunds)
      .where(and(eq(orderRefunds.restaurantId, restaurantId), gte(orderRefunds.createdAt, startOfToday)));
    const refunds = refundRows.reduce((acc, r) => acc + Number(r.amount), 0);

    // Monthly expenses & COGS
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const expenseRows = await db
      .select()
      .from(expenses)
      .where(and(eq(expenses.restaurantId, restaurantId), gte(expenses.expenseDate, monthStart)));
    const monthlyExpenses = expenseRows
      .filter((e) => e.approvalStatus === 'approved')
      .reduce((acc, e) => acc + Number(e.amount), 0);

    const itemsRows = await db
      .select({
        item: orderItems,
        orderCreatedAt: orders.createdAt,
        orderStatus: orders.status,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .where(eq(orders.restaurantId, restaurantId));

    const todayCogs = itemsRows
      .filter((r) => new Date(r.orderCreatedAt) >= startOfToday && r.orderStatus !== 'cancelled')
      .reduce((acc, r) => acc + Number(r.item.recipeCostSnapshot) * r.item.quantity, 0);

    const fin = calculateFinancialSummary({
      grossSales,
      discounts,
      taxCollected,
      refunds,
      cogs: todayCogs,
      operatingExpenses: monthlyExpenses,
      taxInclusive: req.tenant!.restaurant.taxInclusive,
    });

    const tableRows = await db
      .select()
      .from(diningTables)
      .where(eq(diningTables.restaurantId, restaurantId));
    const activeTables = tableRows.filter((t) => t.status === 'occupied').length;

    const [{ count: customerCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(customers)
      .where(eq(customers.restaurantId, restaurantId));

    const upcomingReservations = await db
      .select()
      .from(reservations)
      .where(and(eq(reservations.restaurantId, restaurantId), gte(reservations.reservationTime, startOfToday)));

    const stockRows = await db
      .select({
        balance: stockBalances,
        item: inventoryItems,
      })
      .from(stockBalances)
      .innerJoin(inventoryItems, eq(stockBalances.inventoryItemId, inventoryItems.id))
      .where(eq(stockBalances.restaurantId, restaurantId));
    const lowStockCount = stockRows.filter(
      (s) => Number(s.balance.quantity) <= Number(s.item.minStockLevel)
    ).length;

    // Daily sales series
    const dailyMap = new Map<string, { date: string; sales: number; orders: number }>();
    for (const o of periodOrders) {
      const key = new Date(o.createdAt).toISOString().slice(0, 10);
      const entry = dailyMap.get(key) ?? { date: key, sales: 0, orders: 0 };
      entry.sales = roundMoney(entry.sales + Number(o.totalAmount));
      entry.orders += 1;
      dailyMap.set(key, entry);
    }

    // Popular menu items
    const itemPerfMap = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const r of itemsRows) {
      if (r.orderStatus === 'cancelled') continue;
      const cur = itemPerfMap.get(r.item.productNameSnapshot) ?? {
        name: r.item.productNameSnapshot,
        qty: 0,
        revenue: 0,
      };
      cur.qty += r.item.quantity;
      cur.revenue = roundMoney(cur.revenue + Number(r.item.lineTotal));
      itemPerfMap.set(r.item.productNameSnapshot, cur);
    }

    // Payment method split
    const payRows = await db
      .select()
      .from(orderPayments)
      .where(eq(orderPayments.restaurantId, restaurantId));
    const payMap = new Map<string, number>();
    for (const p of payRows) {
      if (p.status !== 'completed') continue;
      payMap.set(p.method, roundMoney((payMap.get(p.method) ?? 0) + Number(p.amount)));
    }

    // Branch performance
    const branchList = await db.select().from(branches).where(eq(branches.restaurantId, restaurantId));
    const branchPerf = branchList.map((b) => {
      const bOrders = allOrders.filter((o) => o.branchId === b.id && o.status !== 'cancelled');
      return {
        branchId: b.id,
        branchName: b.name,
        orders: bOrders.length,
        revenue: roundMoney(bOrders.reduce((a, o) => a + Number(o.totalAmount), 0)),
      };
    });

    res.json({
      kpis: {
        todayGrossSales: fin.grossSales,
        todayDiscounts: fin.discounts,
        todayRefunds: fin.refunds,
        todayNetSales: fin.netSalesInclTax,
        todayOrders: todayOrders.length,
        pendingOrders: allOrders.filter((o) => ['pending', 'confirmed', 'preparing'].includes(o.status)).length,
        completedOrders: allOrders.filter((o) => o.status === 'completed').length,
        activeTables,
        totalTables: tableRows.length,
        upcomingReservations: upcomingReservations.filter((r) => r.status === 'confirmed' || r.status === 'pending').length,
        customersCount: customerCount,
        lowStockCount,
        monthlyExpenses: roundMoney(monthlyExpenses),
        todayCogs: fin.cogs,
        estimatedGrossProfit: fin.estimatedGrossProfit,
      },
      charts: {
        dailySales: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
        popularItems: Array.from(itemPerfMap.values()).sort((a, b) => b.qty - a.qty).slice(0, 6),
        paymentMethods: Array.from(payMap.entries()).map(([method, amount]) => ({ method, amount })),
        branchPerformance: branchPerf,
      },
    });
  } catch (err) {
    console.error('Tenant dashboard error:', err);
    res.status(500).json({ error: 'Failed to load restaurant dashboard' });
  }
});

// Guided Onboarding & Settings
router.get('/settings', requireTenantAccess({ allowSuspendedRead: true }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const subRows = await db
    .select({ sub: subscriptions, plan: subscriptionPlans })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
    .where(eq(subscriptions.restaurantId, restaurantId))
    .limit(1);
  res.json({
    restaurant: req.tenant!.restaurant,
    services: req.tenant!.services,
    subscription: subRows[0] ?? null,
  });
});

router.put(
  '/settings',
  requireTenantAccess({ permission: 'settings:manage' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        name: z.string().min(2).max(120).optional(),
        email: z.string().email().optional(),
        phone: z.string().max(40).optional(),
        address: z.string().max(300).optional(),
        logoUrl: z.string().max(500).optional(),
        coverUrl: z.string().max(500).optional(),
        aboutText: z.string().max(2000).optional(),
        currency: z.string().min(3).max(8).optional(),
        timezone: z.string().min(2).max(60).optional(),
        country: z.string().max(80).optional(),
        dateFormat: z.string().max(24).optional(),
        taxRate: z.number().min(0).max(50).optional(),
        serviceChargeRate: z.number().min(0).max(50).optional(),
        taxInclusive: z.boolean().optional(),
        receiptHeader: z.string().max(300).optional(),
        receiptFooter: z.string().max(300).optional(),
        brandPrimaryColor: z.string().max(20).optional(),
        loyaltyEnabled: z.boolean().optional(),
        onboardingStep: z.number().int().min(1).max(10).optional(),
        onboardingCompleted: z.boolean().optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings update', details: parsed.error.flatten() });
      return;
    }

    const fields: Record<string, unknown> = { ...parsed.data, updatedAt: new Date() };
    if (parsed.data.taxRate !== undefined) fields['taxRate'] = parsed.data.taxRate.toFixed(2);
    if (parsed.data.serviceChargeRate !== undefined) {
      fields['serviceChargeRate'] = parsed.data.serviceChargeRate.toFixed(2);
    }

    const [updated] = await db
      .update(restaurants)
      .set(fields)
      .where(eq(restaurants.id, restaurantId))
      .returning();

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      restaurantId,
      action: 'restaurant.settings.updated',
      entityType: 'restaurant',
      entityId: restaurantId,
    });

    res.json({ restaurant: updated });
  }
);

// Branches CRUD
router.get('/branches', requireTenantAccess(), async (req: AuthRequest, res) => {
  const rows = await db
    .select()
    .from(branches)
    .where(eq(branches.restaurantId, req.tenant!.restaurant.id))
    .orderBy(branches.id);
  res.json({ branches: rows });
});

router.post(
  '/branches',
  requireTenantAccess({ permission: 'settings:manage', service: 'branches' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        name: z.string().min(2).max(120),
        code: z.string().min(1).max(16).default('BR'),
        address: z.string().max(300).optional().default(''),
        phone: z.string().max(40).optional().default(''),
        email: z.string().max(120).optional().default(''),
        openingHours: z.string().max(120).optional().default('11:00 AM - 11:30 PM'),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid branch data' });
      return;
    }

    // Enforce plan branch limit
    const subRows = await db
      .select({ plan: subscriptionPlans })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
      .where(eq(subscriptions.restaurantId, restaurantId))
      .limit(1);
    const maxBranches = subRows[0]?.plan.maxBranches ?? 50;
    const existingBranches = await db.select().from(branches).where(eq(branches.restaurantId, restaurantId));
    if (existingBranches.length >= maxBranches) {
      res.status(403).json({
        error: `Branch limit (${maxBranches}) reached on your current subscription plan. Upgrade to add more branches.`,
      });
      return;
    }

    const [created] = await db
      .insert(branches)
      .values({ restaurantId, ...parsed.data })
      .returning();

    // Auto-create a default cash register for the new branch
    await db.insert(cashRegisters).values({
      restaurantId,
      branchId: created.id,
      name: `${created.name} Register`,
      isActive: true,
    });

    res.status(201).json({ branch: created });
  }
);

router.patch(
  '/branches/:branchId',
  requireTenantAccess({ permission: 'settings:manage' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const branchId = Number(req.params['branchId']);
    const parsed = z
      .object({
        name: z.string().min(2).max(120).optional(),
        code: z.string().max(16).optional(),
        address: z.string().max(300).optional(),
        phone: z.string().max(40).optional(),
        openingHours: z.string().max(120).optional(),
        status: z.enum(['active', 'suspended']).optional(),
      })
      .safeParse(req.body);

    if (!Number.isInteger(branchId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid branch update' });
      return;
    }

    const [updated] = await db
      .update(branches)
      .set(parsed.data)
      .where(and(eq(branches.id, branchId), eq(branches.restaurantId, restaurantId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Branch not found' });
      return;
    }
    res.json({ branch: updated });
  }
);

// Roles & Granular Permissions
router.get('/roles', requireTenantAccess(), async (req: AuthRequest, res) => {
  const rows = await db
    .select()
    .from(roles)
    .where(eq(roles.restaurantId, req.tenant!.restaurant.id))
    .orderBy(roles.id);
  res.json({ roles: rows });
});

router.post(
  '/roles',
  requireTenantAccess({ permission: 'staff:manage' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        name: z.string().min(2).max(60),
        description: z.string().max(200).optional().default(''),
        permissionsJson: z.array(z.string()).min(1),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role definition' });
      return;
    }
    const [created] = await db
      .insert(roles)
      .values({ restaurantId, ...parsed.data, isSystem: false })
      .returning();
    res.status(201).json({ role: created });
  }
);

// Staff Accounts
router.get(
  '/staff',
  requireTenantAccess({ permission: 'staff:manage', service: 'staff' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const rows = await db
      .select({
        membership: restaurantMemberships,
        user: {
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          phone: users.phone,
          status: users.status,
          lastLoginAt: users.lastLoginAt,
        },
        roleName: roles.name,
        branchName: branches.name,
      })
      .from(restaurantMemberships)
      .innerJoin(users, eq(restaurantMemberships.userId, users.id))
      .leftJoin(roles, eq(restaurantMemberships.roleId, roles.id))
      .leftJoin(branches, eq(restaurantMemberships.defaultBranchId, branches.id))
      .where(eq(restaurantMemberships.restaurantId, restaurantId));

    res.json({ staff: rows });
  }
);

router.post(
  '/staff',
  requireTenantAccess({ permission: 'staff:manage', service: 'staff' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        fullName: z.string().min(2).max(100),
        email: z.string().email(),
        phone: z.string().max(30).optional().default(''),
        password: z.string().min(8).max(128).optional(),
        baseRole: z.enum(['manager', 'staff']).default('staff'),
        roleId: z.number().int().positive(),
        defaultBranchId: z.number().int().positive().nullable().optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid staff payload', details: parsed.error.flatten() });
      return;
    }

    // Enforce plan staff limit
    const subRows = await db
      .select({ plan: subscriptionPlans })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
      .where(eq(subscriptions.restaurantId, restaurantId))
      .limit(1);
    const maxStaff = subRows[0]?.plan.maxStaff ?? 50;
    const existingStaff = await db
      .select()
      .from(restaurantMemberships)
      .where(eq(restaurantMemberships.restaurantId, restaurantId));
    if (existingStaff.length >= maxStaff) {
      res.status(403).json({
        error: `Staff limit (${maxStaff}) reached on your plan. Upgrade to add more staff.`,
      });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    let userRow = (await db.select().from(users).where(eq(users.email, email)).limit(1))[0];
    if (!userRow) {
      const [createdUser] = await db
        .insert(users)
        .values({
          email,
          fullName: parsed.data.fullName.trim(),
          phone: parsed.data.phone,
          passwordHash: parsed.data.password ? hashPassword(parsed.data.password) : null,
          platformRole: 'user',
          status: 'active',
        })
        .returning();
      userRow = createdUser;
    }

    const [membership] = await db
      .insert(restaurantMemberships)
      .values({
        restaurantId,
        userId: userRow.id,
        roleId: parsed.data.roleId,
        baseRole: parsed.data.baseRole,
        defaultBranchId: parsed.data.defaultBranchId ?? null,
        status: 'active',
      })
      .onConflictDoUpdate({
        target: [restaurantMemberships.restaurantId, restaurantMemberships.userId],
        set: {
          roleId: parsed.data.roleId,
          baseRole: parsed.data.baseRole,
          defaultBranchId: parsed.data.defaultBranchId ?? null,
          status: 'active',
        },
      })
      .returning();

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      restaurantId,
      action: 'staff.member.added',
      entityType: 'membership',
      entityId: membership.id,
      metadata: { staffEmail: email, baseRole: parsed.data.baseRole },
    });

    res.status(201).json({ membership });
  }
);

router.patch(
  '/staff/:membershipId',
  requireTenantAccess({ permission: 'staff:manage', service: 'staff' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const membershipId = Number(req.params['membershipId']);
    const parsed = z
      .object({
        status: z.enum(['active', 'suspended']).optional(),
        roleId: z.number().int().positive().optional(),
        defaultBranchId: z.number().int().positive().nullable().optional(),
      })
      .safeParse(req.body);

    if (!Number.isInteger(membershipId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid staff update' });
      return;
    }

    const [updated] = await db
      .update(restaurantMemberships)
      .set(parsed.data)
      .where(
        and(
          eq(restaurantMemberships.id, membershipId),
          eq(restaurantMemberships.restaurantId, restaurantId)
        )
      )
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Staff membership not found' });
      return;
    }
    res.json({ membership: updated });
  }
);

// Shifts & Attendance (Clock-in / Break / Clock-out)
router.get('/shifts', requireTenantAccess({ service: 'staff' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const shiftRows = await db
    .select({
      shift: staffShifts,
      userName: users.fullName,
      branchName: branches.name,
    })
    .from(staffShifts)
    .innerJoin(users, eq(staffShifts.userId, users.id))
    .innerJoin(branches, eq(staffShifts.branchId, branches.id))
    .where(eq(staffShifts.restaurantId, restaurantId))
    .orderBy(desc(staffShifts.shiftDate));

  const attRows = await db
    .select({
      log: attendanceLogs,
      userName: users.fullName,
      branchName: branches.name,
    })
    .from(attendanceLogs)
    .innerJoin(users, eq(attendanceLogs.userId, users.id))
    .innerJoin(branches, eq(attendanceLogs.branchId, branches.id))
    .where(eq(attendanceLogs.restaurantId, restaurantId))
    .orderBy(desc(attendanceLogs.clockInAt))
    .limit(50);

  res.json({ shifts: shiftRows, attendance: attRows });
});

router.post('/shifts', requireTenantAccess({ permission: 'staff:manage', service: 'staff' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const parsed = z
    .object({
      branchId: z.number().int().positive(),
      userId: z.number().int().positive(),
      shiftDate: z.string().min(8).max(16),
      startTime: z.string().min(4).max(10),
      endTime: z.string().min(4).max(10),
      roleLabel: z.string().max(60).optional().default('Staff'),
      notes: z.string().max(200).optional().default(''),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid shift data' });
    return;
  }

  const [created] = await db
    .insert(staffShifts)
    .values({ restaurantId, ...parsed.data })
    .returning();
  res.status(201).json({ shift: created });
});

router.post('/attendance/action', requireTenantAccess({ service: 'staff' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const userId = req.authUser!.id;
  const parsed = z
    .object({
      action: z.enum(['clock_in', 'start_break', 'end_break', 'clock_out']),
      branchId: z.number().int().positive(),
      notes: z.string().max(200).optional().default(''),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid attendance action' });
    return;
  }

  const activeRows = await db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.restaurantId, restaurantId),
        eq(attendanceLogs.userId, userId),
        sql`${attendanceLogs.clockOutAt} IS NULL`
      )
    )
    .orderBy(desc(attendanceLogs.clockInAt))
    .limit(1);

  const openLog = activeRows[0];

  if (parsed.data.action === 'clock_in') {
    if (openLog) {
      res.status(409).json({ error: 'You are already clocked in.' });
      return;
    }
    const [created] = await db
      .insert(attendanceLogs)
      .values({
        restaurantId,
        branchId: parsed.data.branchId,
        userId,
        status: 'clocked_in',
        notes: parsed.data.notes,
      })
      .returning();
    res.status(201).json({ log: created });
    return;
  }

  if (!openLog) {
    res.status(400).json({ error: 'No active clock-in session found.' });
    return;
  }

  if (parsed.data.action === 'start_break') {
    const [updated] = await db
      .update(attendanceLogs)
      .set({ status: 'on_break', breakStartAt: new Date() })
      .where(eq(attendanceLogs.id, openLog.id))
      .returning();
    res.json({ log: updated });
    return;
  }

  if (parsed.data.action === 'end_break') {
    const breakMins = openLog.breakStartAt
      ? Math.max(1, Math.round((Date.now() - new Date(openLog.breakStartAt).getTime()) / 60000))
      : 0;
    const [updated] = await db
      .update(attendanceLogs)
      .set({
        status: 'clocked_in',
        breakEndAt: new Date(),
        totalBreakMinutes: openLog.totalBreakMinutes + breakMins,
      })
      .where(eq(attendanceLogs.id, openLog.id))
      .returning();
    res.json({ log: updated });
    return;
  }

  const [closed] = await db
    .update(attendanceLogs)
    .set({ status: 'clocked_out', clockOutAt: new Date() })
    .where(eq(attendanceLogs.id, openLog.id))
    .returning();
  res.json({ log: closed });
});

// Custom Domains (Architectural + Honest DNS verification state)
router.get('/domains', requireTenantAccess({ service: 'public_website' }), async (req: AuthRequest, res) => {
  const rows = await db
    .select()
    .from(domainSettings)
    .where(eq(domainSettings.restaurantId, req.tenant!.restaurant.id));
  res.json({ domains: rows });
});

router.post(
  '/domains',
  requireTenantAccess({ permission: 'settings:manage', service: 'public_website' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({ customDomain: z.string().min(4).max(180).regex(/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/) })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid domain such as order.myrestaurant.com' });
      return;
    }

    const token = `restoforge-verify=${crypto.randomBytes(12).toString('hex')}`;
    const [created] = await db
      .insert(domainSettings)
      .values({
        restaurantId,
        customDomain: parsed.data.customDomain.toLowerCase(),
        verificationTxtToken: token,
        status: 'pending_dns',
        httpsReady: false,
      })
      .returning();
    res.status(201).json({ domain: created });
  }
);

// Safe Restaurant Data Export
router.get('/export', requireTenantAccess({ permission: 'reports:view' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const [cats, prods, custs, ords, exps] = await Promise.all([
    db.select().from(menuCategories).where(eq(menuCategories.restaurantId, restaurantId)),
    db.select().from(menuProducts).where(eq(menuProducts.restaurantId, restaurantId)),
    db.select().from(customers).where(eq(customers.restaurantId, restaurantId)),
    db.select().from(orders).where(eq(orders.restaurantId, restaurantId)).limit(500),
    db.select().from(expenses).where(eq(expenses.restaurantId, restaurantId)).limit(500),
  ]);

  res.json({
    exportedAt: new Date().toISOString(),
    restaurant: req.tenant!.restaurant,
    categories: cats,
    products: prods,
    customers: custs,
    orders: ords,
    expenses: exps,
  });
});

export default router;
