import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  branches,
  invoices,
  platformAuditLogs,
  platformSettings,
  restaurantMemberships,
  restaurants,
  restaurantServices,
  subscriptionPayments,
  subscriptionPlans,
  subscriptions,
  supportMessages,
  supportTickets,
  users,
} from '../../db/schema.ts';
import { requireAuth, requireSuperAdmin, type AuthRequest } from '../middleware/auth.ts';
import { ALL_SERVICES } from '../constants.ts';
import { hashPassword, writeAuditLog } from '../security.ts';
import { provisionRestaurantDefaults } from '../tenantProvisioner.ts';
import { seedDemoWorkspace } from '../seed.ts';

const router = Router();
router.use(requireAuth, requireSuperAdmin);

// Platform Overview
router.get('/overview', async (_req, res) => {
  try {
    const allRestaurants = await db
      .select()
      .from(restaurants)
      .where(isNull(restaurants.deletedAt));

    const totalRestaurants = allRestaurants.length;
    const activeRestaurants = allRestaurants.filter((r) => r.status === 'active').length;
    const suspendedRestaurants = allRestaurants.filter((r) => r.status === 'suspended').length;
    const trialRestaurants = allRestaurants.filter((r) => r.status === 'trial').length;

    const [{ count: branchCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(branches);
    const [{ count: userCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users);

    const allSubs = await db
      .select({
        sub: subscriptions,
        plan: subscriptionPlans,
      })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id));

    const activeSubscriptions = allSubs.filter((s) => s.sub.status === 'active' || s.sub.status === 'trial').length;
    const expiredSubscriptions = allSubs.filter((s) => s.sub.status === 'expired' || s.sub.status === 'past_due').length;

    const mrr = allSubs
      .filter((s) => s.sub.status === 'active')
      .reduce((acc, s) => {
        const price = s.sub.billingCycle === 'annual' ? Number(s.plan.annualPrice) / 12 : Number(s.plan.monthlyPrice);
        return acc + price;
      }, 0);

    const paidInvoices = await db.select().from(invoices);
    const subscriptionRevenue = paidInvoices
      .filter((i) => i.status === 'paid')
      .reduce((acc, i) => acc + Number(i.amount), 0);
    const outstandingPayments = paidInvoices
      .filter((i) => i.status === 'unpaid' || i.status === 'failed')
      .reduce((acc, i) => acc + Number(i.amount), 0);

    const recentActivity = await db
      .select({
        id: platformAuditLogs.id,
        action: platformAuditLogs.action,
        entityType: platformAuditLogs.entityType,
        entityId: platformAuditLogs.entityId,
        reference: platformAuditLogs.reference,
        restaurantId: platformAuditLogs.restaurantId,
        createdAt: platformAuditLogs.createdAt,
        actorName: users.fullName,
      })
      .from(platformAuditLogs)
      .leftJoin(users, eq(platformAuditLogs.actorUserId, users.id))
      .orderBy(desc(platformAuditLogs.createdAt))
      .limit(20);

    res.json({
      metrics: {
        totalRestaurants,
        activeRestaurants,
        suspendedRestaurants,
        trialRestaurants,
        totalBranches: branchCount,
        totalUsers: userCount,
        activeSubscriptions,
        expiredSubscriptions,
        subscriptionRevenue: Math.round(subscriptionRevenue * 100) / 100,
        mrr: Math.round(mrr * 100) / 100,
        outstandingPayments: Math.round(outstandingPayments * 100) / 100,
      },
      recentActivity,
    });
  } catch (err) {
    console.error('Admin overview failed:', err);
    res.status(500).json({ error: 'Failed to load platform overview' });
  }
});

// List & Search Restaurants
router.get('/restaurants', async (req, res) => {
  const search = String(req.query['search'] || '').trim();
  const statusFilter = String(req.query['status'] || '').trim();

  try {
    const conditions = [isNull(restaurants.deletedAt)];
    if (statusFilter && statusFilter !== 'all') {
      conditions.push(eq(restaurants.status, statusFilter));
    }
    if (search) {
      conditions.push(
        or(ilike(restaurants.name, `%${search}%`), ilike(restaurants.email, `%${search}%`), ilike(restaurants.slug, `%${search}%`))!
      );
    }

    const rows = await db
      .select()
      .from(restaurants)
      .where(and(...conditions))
      .orderBy(desc(restaurants.createdAt));

    const enriched = [];
    for (const r of rows) {
      const subRows = await db
        .select({ sub: subscriptions, plan: subscriptionPlans })
        .from(subscriptions)
        .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
        .where(eq(subscriptions.restaurantId, r.id))
        .limit(1);
      const [{ count: branchCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(branches)
        .where(eq(branches.restaurantId, r.id));
      const [{ count: staffCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(restaurantMemberships)
        .where(eq(restaurantMemberships.restaurantId, r.id));
      const svcs = await db
        .select()
        .from(restaurantServices)
        .where(eq(restaurantServices.restaurantId, r.id));

      enriched.push({
        ...r,
        subscription: subRows[0]?.sub ?? null,
        plan: subRows[0]?.plan ?? null,
        branchCount,
        staffCount,
        services: svcs,
      });
    }

    res.json({ restaurants: enriched });
  } catch (err) {
    console.error('Admin list restaurants error:', err);
    res.status(500).json({ error: 'Failed to load restaurants' });
  }
});

// Super Admin Restaurant Onboarding & Creation
const createRestaurantSchema = z.object({
  name: z.string().min(2).max(120),
  slug: z.string().min(2).max(80).optional(),
  ownerName: z.string().min(2).max(100),
  ownerEmail: z.string().email(),
  ownerPassword: z.string().min(8).max(128).optional(),
  phone: z.string().max(30).optional().default(''),
  address: z.string().max(300).optional().default(''),
  logoUrl: z.string().max(500).optional().default(''),
  coverUrl: z.string().max(500).optional().default(''),
  firstBranchName: z.string().min(2).max(120).optional().default('Main Branch'),
  currency: z.string().min(3).max(8).optional().default('PKR'),
  timezone: z.string().min(2).max(60).optional().default('Asia/Karachi'),
  taxRate: z.number().min(0).max(50).optional().default(16),
  planId: z.number().int().positive().optional(),
  trialDays: z.number().int().min(0).max(90).optional().default(14),
  enabledServices: z.array(z.string()).optional(),
});

router.post('/restaurants', async (req: AuthRequest, res) => {
  const parsed = createRestaurantSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid restaurant payload', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const ownerEmail = d.ownerEmail.trim().toLowerCase();

  try {
    const created = await db.transaction(async (tx) => {
      let owner = (await tx.select().from(users).where(eq(users.email, ownerEmail)).limit(1))[0];
      if (!owner) {
        const [newUser] = await tx
          .insert(users)
          .values({
            email: ownerEmail,
            fullName: d.ownerName.trim(),
            phone: d.phone,
            passwordHash: d.ownerPassword ? hashPassword(d.ownerPassword) : null,
            platformRole: 'user',
            status: 'active',
          })
          .returning();
        owner = newUser;
      }

      const rawSlug = (d.slug || d.name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 50);
      const existingSlug = await tx.select({ id: restaurants.id }).from(restaurants).where(eq(restaurants.slug, rawSlug)).limit(1);
      const finalSlug = existingSlug.length > 0 ? `${rawSlug}-${crypto.randomBytes(2).toString('hex')}` : rawSlug;

      const [rest] = await tx
        .insert(restaurants)
        .values({
          name: d.name.trim(),
          slug: finalSlug,
          ownerUserId: owner.id,
          email: ownerEmail,
          phone: d.phone,
          address: d.address,
          logoUrl: d.logoUrl,
          coverUrl: d.coverUrl,
          currency: d.currency,
          timezone: d.timezone,
          taxRate: d.taxRate.toFixed(2),
          status: d.trialDays > 0 ? 'trial' : 'active',
          onboardingStep: 10,
          onboardingCompleted: true,
        })
        .returning();

      await provisionRestaurantDefaults(tx as unknown as typeof db, {
        restaurantId: rest.id,
        ownerUserId: owner.id,
        planId: d.planId,
        trialDays: d.trialDays,
        firstBranchName: d.firstBranchName,
        firstBranchAddress: d.address,
        firstBranchPhone: d.phone,
        enabledServices: d.enabledServices,
      });

      return rest;
    });

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      restaurantId: created.id,
      action: 'admin.restaurant.created',
      entityType: 'restaurant',
      entityId: created.id,
      reference: created.slug,
    });

    res.status(201).json({ restaurant: created });
  } catch (err) {
    console.error('Create restaurant error:', err);
    res.status(500).json({ error: 'Failed to create restaurant' });
  }
});

// Get single restaurant profile (branches, users, activity)
router.get('/restaurants/:id', async (req, res) => {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  const restRows = await db.select().from(restaurants).where(eq(restaurants.id, id)).limit(1);
  if (!restRows[0]) {
    res.status(404).json({ error: 'Restaurant not found' });
    return;
  }
  const branchRows = await db.select().from(branches).where(eq(branches.restaurantId, id));
  const memberRows = await db
    .select({
      id: restaurantMemberships.id,
      baseRole: restaurantMemberships.baseRole,
      status: restaurantMemberships.status,
      userName: users.fullName,
      userEmail: users.email,
    })
    .from(restaurantMemberships)
    .innerJoin(users, eq(restaurantMemberships.userId, users.id))
    .where(eq(restaurantMemberships.restaurantId, id));
  const svcRows = await db.select().from(restaurantServices).where(eq(restaurantServices.restaurantId, id));
  const subRows = await db
    .select({ sub: subscriptions, plan: subscriptionPlans })
    .from(subscriptions)
    .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
    .where(eq(subscriptions.restaurantId, id));
  const logs = await db
    .select()
    .from(platformAuditLogs)
    .where(eq(platformAuditLogs.restaurantId, id))
    .orderBy(desc(platformAuditLogs.createdAt))
    .limit(30);

  res.json({
    restaurant: restRows[0],
    branches: branchRows,
    members: memberRows,
    services: svcRows,
    subscription: subRows[0] ?? null,
    activity: logs,
  });
});

// Activate / Suspend / Restore / Safe Delete restaurant
router.patch('/restaurants/:id/status', async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  const parsed = z.object({ status: z.enum(['active', 'suspended', 'trial', 'archived']) }).safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: 'Invalid status payload' });
    return;
  }

  const [updated] = await db
    .update(restaurants)
    .set({
      status: parsed.data.status,
      deletedAt: parsed.data.status === 'archived' ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(restaurants.id, id))
    .returning();

  if (!updated) {
    res.status(404).json({ error: 'Restaurant not found' });
    return;
  }

  await writeAuditLog({
    actorUserId: req.authUser!.id,
    restaurantId: id,
    action: `admin.restaurant.status_${parsed.data.status}`,
    entityType: 'restaurant',
    entityId: id,
  });

  res.json({ restaurant: updated });
});

// Assign / Upgrade / Downgrade Subscription Plan & Expiry
router.post('/restaurants/:id/subscription', async (req: AuthRequest, res) => {
  const restaurantId = Number(req.params['id']);
  const parsed = z
    .object({
      planId: z.number().int().positive(),
      billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
      status: z.enum(['trial', 'active', 'past_due', 'grace', 'expired', 'cancelled']).default('active'),
      trialDays: z.number().int().min(0).max(90).optional(),
      periodEnd: z.string().optional(),
      createInvoice: z.boolean().optional().default(true),
    })
    .safeParse(req.body);

  if (!Number.isInteger(restaurantId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid subscription update' });
    return;
  }

  const planRows = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, parsed.data.planId)).limit(1);
  const plan = planRows[0];
  if (!plan) {
    res.status(404).json({ error: 'Plan not found' });
    return;
  }

  const now = new Date();
  const periodEnd = parsed.data.periodEnd
    ? new Date(parsed.data.periodEnd)
    : new Date(now.getTime() + (parsed.data.billingCycle === 'annual' ? 365 : 30) * 86400_000);
  const trialEndsAt =
    parsed.data.trialDays && parsed.data.trialDays > 0
      ? new Date(now.getTime() + parsed.data.trialDays * 86400_000)
      : null;

  const existing = await db.select().from(subscriptions).where(eq(subscriptions.restaurantId, restaurantId)).limit(1);
  let sub;
  if (existing[0]) {
    const [updated] = await db
      .update(subscriptions)
      .set({
        planId: plan.id,
        billingCycle: parsed.data.billingCycle,
        status: parsed.data.status,
        trialEndsAt,
        currentPeriodEnd: periodEnd,
        updatedAt: now,
      })
      .where(eq(subscriptions.id, existing[0].id))
      .returning();
    sub = updated;
  } else {
    const [inserted] = await db
      .insert(subscriptions)
      .values({
        restaurantId,
        planId: plan.id,
        billingCycle: parsed.data.billingCycle,
        status: parsed.data.status,
        trialEndsAt,
        currentPeriodEnd: periodEnd,
      })
      .returning();
    sub = inserted;
  }

  if (parsed.data.createInvoice) {
    const amount = parsed.data.billingCycle === 'annual' ? plan.annualPrice : plan.monthlyPrice;
    await db.insert(invoices).values({
      restaurantId,
      subscriptionId: sub.id,
      invoiceNumber: `INV-RF-${Date.now().toString().slice(-6)}`,
      amount,
      currency: 'PKR',
      status: parsed.data.status === 'trial' ? 'void' : 'unpaid',
      dueDate: new Date(now.getTime() + 7 * 86400_000),
      notes: `${plan.name} (${parsed.data.billingCycle})`,
    });
  }

  await writeAuditLog({
    actorUserId: req.authUser!.id,
    restaurantId,
    action: 'admin.subscription.assigned',
    entityType: 'subscription',
    entityId: sub.id,
    metadata: { planCode: plan.code, billingCycle: parsed.data.billingCycle, status: parsed.data.status },
  });

  res.json({ subscription: sub, plan });
});

// Toggle Individual Services for a Restaurant
router.put('/restaurants/:id/services', async (req: AuthRequest, res) => {
  const restaurantId = Number(req.params['id']);
  const parsed = z
    .object({
      services: z.array(
        z.object({
          serviceKey: z.string(),
          enabled: z.boolean(),
        })
      ),
    })
    .safeParse(req.body);

  if (!Number.isInteger(restaurantId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid service configuration' });
    return;
  }

  const validKeys = new Set<string>(ALL_SERVICES.map((s) => s.key));
  for (const item of parsed.data.services) {
    if (!validKeys.has(item.serviceKey)) continue;
    await db
      .insert(restaurantServices)
      .values({ restaurantId, serviceKey: item.serviceKey, enabled: item.enabled, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: [restaurantServices.restaurantId, restaurantServices.serviceKey],
        set: { enabled: item.enabled, updatedAt: new Date() },
      });
  }

  await writeAuditLog({
    actorUserId: req.authUser!.id,
    restaurantId,
    action: 'admin.restaurant.services_updated',
    entityType: 'restaurant_services',
    entityId: restaurantId,
  });

  const updated = await db.select().from(restaurantServices).where(eq(restaurantServices.restaurantId, restaurantId));
  res.json({ services: updated });
});

// Subscription Plans CRUD
router.get('/plans', async (_req, res) => {
  const plans = await db.select().from(subscriptionPlans).orderBy(subscriptionPlans.id);
  res.json({ plans });
});

router.put('/plans/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  const parsed = z
    .object({
      name: z.string().min(2).max(80).optional(),
      description: z.string().max(300).optional(),
      monthlyPrice: z.number().min(0).optional(),
      annualPrice: z.number().min(0).optional(),
      trialDays: z.number().int().min(0).max(90).optional(),
      maxBranches: z.number().int().min(1).optional(),
      maxStaff: z.number().int().min(1).optional(),
      storageLimitMb: z.number().int().min(50).optional(),
      enabledServicesJson: z.array(z.string()).optional(),
      isActive: z.boolean().optional(),
    })
    .safeParse(req.body);

  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: 'Invalid plan update' });
    return;
  }

  const updateFields: Record<string, unknown> = { ...parsed.data };
  if (parsed.data.monthlyPrice !== undefined) updateFields['monthlyPrice'] = parsed.data.monthlyPrice.toFixed(2);
  if (parsed.data.annualPrice !== undefined) updateFields['annualPrice'] = parsed.data.annualPrice.toFixed(2);

  const [updated] = await db
    .update(subscriptionPlans)
    .set(updateFields)
    .where(eq(subscriptionPlans.id, id))
    .returning();

  res.json({ plan: updated });
});

// Billing: Invoices & Manual Payment Recording
router.get('/billing', async (_req, res) => {
  const invRows = await db
    .select({
      invoice: invoices,
      restaurantName: restaurants.name,
      restaurantSlug: restaurants.slug,
    })
    .from(invoices)
    .innerJoin(restaurants, eq(invoices.restaurantId, restaurants.id))
    .orderBy(desc(invoices.createdAt))
    .limit(100);

  const paymentRows = await db
    .select()
    .from(subscriptionPayments)
    .orderBy(desc(subscriptionPayments.createdAt))
    .limit(100);

  res.json({ invoices: invRows, payments: paymentRows });
});

router.post('/billing/invoices/:invoiceId/pay', async (req: AuthRequest, res) => {
  const invoiceId = Number(req.params['invoiceId']);
  const parsed = z
    .object({
      amount: z.number().positive(),
      method: z.string().min(2).max(50).default('bank_transfer'),
      reference: z.string().max(100).optional().default(''),
      status: z.enum(['verified', 'pending', 'failed', 'refunded']).default('verified'),
    })
    .safeParse(req.body);

  if (!Number.isInteger(invoiceId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid payment payload' });
    return;
  }

  const invRows = await db.select().from(invoices).where(eq(invoices.id, invoiceId)).limit(1);
  const invoice = invRows[0];
  if (!invoice) {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }

  await db.transaction(async (tx) => {
    await tx.insert(subscriptionPayments).values({
      invoiceId,
      restaurantId: invoice.restaurantId,
      amount: parsed.data.amount.toFixed(2),
      method: parsed.data.method,
      reference: parsed.data.reference,
      status: parsed.data.status,
      recordedByUserId: req.authUser!.id,
    });

    if (parsed.data.status === 'verified') {
      await tx
        .update(invoices)
        .set({ status: 'paid', paidAt: new Date() })
        .where(eq(invoices.id, invoiceId));
      await tx
        .update(subscriptions)
        .set({ status: 'active', updatedAt: new Date() })
        .where(eq(subscriptions.id, invoice.subscriptionId));
      await tx
        .update(restaurants)
        .set({ status: 'active', updatedAt: new Date() })
        .where(eq(restaurants.id, invoice.restaurantId));
    } else if (parsed.data.status === 'refunded') {
      await tx.update(invoices).set({ status: 'refunded' }).where(eq(invoices.id, invoiceId));
    } else if (parsed.data.status === 'failed') {
      await tx.update(invoices).set({ status: 'failed' }).where(eq(invoices.id, invoiceId));
    }
  });

  await writeAuditLog({
    actorUserId: req.authUser!.id,
    restaurantId: invoice.restaurantId,
    action: `admin.billing.payment_${parsed.data.status}`,
    entityType: 'invoice',
    entityId: invoiceId,
    reference: parsed.data.reference,
  });

  res.json({ ok: true });
});

// Platform Settings
router.get('/settings', async (_req, res) => {
  const rows = await db.select().from(platformSettings).limit(1);
  res.json({ settings: rows[0] ?? null });
});

router.put('/settings', async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      platformName: z.string().min(2).max(80).optional(),
      defaultCurrency: z.string().min(3).max(8).optional(),
      defaultTimezone: z.string().min(2).max(60).optional(),
      supportEmail: z.string().email().optional(),
      supportPhone: z.string().max(40).optional(),
      defaultTrialDays: z.number().int().min(0).max(90).optional(),
      maintenanceMode: z.boolean().optional(),
      backupNote: z.string().max(500).optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid platform settings' });
    return;
  }

  const existing = await db.select().from(platformSettings).limit(1);
  let updated;
  if (existing[0]) {
    [updated] = await db
      .update(platformSettings)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(platformSettings.id, existing[0].id))
      .returning();
  } else {
    [updated] = await db.insert(platformSettings).values(parsed.data).returning();
  }

  await writeAuditLog({
    actorUserId: req.authUser!.id,
    action: 'admin.settings.updated',
    entityType: 'platform_settings',
    entityId: updated.id,
  });

  res.json({ settings: updated });
});

// Support Tickets (Super Admin)
router.get('/support', async (_req, res) => {
  const tickets = await db
    .select({
      ticket: supportTickets,
      restaurantName: restaurants.name,
      creatorName: users.fullName,
    })
    .from(supportTickets)
    .leftJoin(restaurants, eq(supportTickets.restaurantId, restaurants.id))
    .innerJoin(users, eq(supportTickets.createdByUserId, users.id))
    .orderBy(desc(supportTickets.updatedAt));

  res.json({ tickets });
});

router.get('/support/:ticketId', async (req, res) => {
  const ticketId = Number(req.params['ticketId']);
  const msgs = await db
    .select({
      msg: supportMessages,
      senderName: users.fullName,
      senderRole: users.platformRole,
    })
    .from(supportMessages)
    .innerJoin(users, eq(supportMessages.senderUserId, users.id))
    .where(eq(supportMessages.ticketId, ticketId))
    .orderBy(supportMessages.createdAt);

  res.json({ messages: msgs });
});

router.post('/support/:ticketId/reply', async (req: AuthRequest, res) => {
  const ticketId = Number(req.params['ticketId']);
  const parsed = z
    .object({
      message: z.string().min(1).max(2000),
      status: z.enum(['open', 'in_progress', 'waiting', 'resolved', 'closed']).optional(),
      isInternalNote: z.boolean().optional().default(false),
    })
    .safeParse(req.body);

  if (!Number.isInteger(ticketId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid support reply' });
    return;
  }

  await db.insert(supportMessages).values({
    ticketId,
    senderUserId: req.authUser!.id,
    message: parsed.data.message,
    isInternalNote: parsed.data.isInternalNote,
  });

  if (parsed.data.status) {
    await db
      .update(supportTickets)
      .set({ status: parsed.data.status, updatedAt: new Date() })
      .where(eq(supportTickets.id, ticketId));
  }

  res.json({ ok: true });
});

// Platform Audit Logs
router.get('/audit-logs', async (_req, res) => {
  const logs = await db
    .select({
      log: platformAuditLogs,
      actorEmail: users.email,
      actorName: users.fullName,
    })
    .from(platformAuditLogs)
    .leftJoin(users, eq(platformAuditLogs.actorUserId, users.id))
    .orderBy(desc(platformAuditLogs.createdAt))
    .limit(150);
  res.json({ logs });
});

// Safe Demo Workspace Reset (Never deletes non-demo records)
router.post('/demo/reset', async (req: AuthRequest, res) => {
  if (process.env['DEMO_MODE'] === 'false') {
    res.status(403).json({ error: 'Demo mode is disabled' });
    return;
  }
  const result = await seedDemoWorkspace({ reset: true });
  await writeAuditLog({
    actorUserId: req.authUser!.id,
    action: 'admin.demo.reset',
    entityType: 'system',
  });
  res.json(result);
});

export default router;
