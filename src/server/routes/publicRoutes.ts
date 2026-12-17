import { Router } from 'express';
import { z } from 'zod';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  branches,
  deliveryZones,
  diningTables,
  menuCategories,
  menuProducts,
  orderItems,
  orders,
  productAddons,
  productVariations,
  qrTokens,
  reservations,
  restaurants,
  restaurantServices,
} from '../../db/schema.ts';
import { rateLimit } from '../security.ts';
import { createTransactionalOrder } from '../services/orderProcessor.ts';

const router = Router();
const publicLimiter = rateLimit({ windowMs: 60_000, max: 60, keyPrefix: 'public' });

// Public Restaurant Website & Menu (/r/:slug)
router.get('/restaurants/:slug', publicLimiter, async (req, res) => {
  const slug = String(req.params['slug'] || '').trim().toLowerCase();
  const restRows = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.slug, slug), isNull(restaurants.deletedAt)))
    .limit(1);
  const rest = restRows[0];
  if (!rest || rest.status === 'suspended' || rest.status === 'archived') {
    res.status(404).json({ error: 'Restaurant storefront not found or unavailable' });
    return;
  }

  const svcs = await db
    .select()
    .from(restaurantServices)
    .where(eq(restaurantServices.restaurantId, rest.id));
  const serviceMap: Record<string, boolean> = {};
  for (const s of svcs) serviceMap[s.serviceKey] = s.enabled;

  if (serviceMap['public_website'] === false) {
    res.status(403).json({ error: 'Public website is not enabled for this restaurant' });
    return;
  }

  const [branchRows, categories, products, variations, addons, zones] = await Promise.all([
    db.select().from(branches).where(and(eq(branches.restaurantId, rest.id), eq(branches.status, 'active'))),
    db
      .select()
      .from(menuCategories)
      .where(and(eq(menuCategories.restaurantId, rest.id), eq(menuCategories.isActive, true)))
      .orderBy(asc(menuCategories.sortOrder)),
    db
      .select()
      .from(menuProducts)
      .where(and(eq(menuProducts.restaurantId, rest.id), eq(menuProducts.isAvailable, true)))
      .orderBy(asc(menuProducts.id)),
    db.select().from(productVariations).where(eq(productVariations.restaurantId, rest.id)),
    db.select().from(productAddons).where(eq(productAddons.restaurantId, rest.id)),
    db
      .select()
      .from(deliveryZones)
      .where(and(eq(deliveryZones.restaurantId, rest.id), eq(deliveryZones.isActive, true))),
  ]);

  res.json({
    restaurant: {
      id: rest.id,
      name: rest.name,
      slug: rest.slug,
      logoUrl: rest.logoUrl,
      coverUrl: rest.coverUrl,
      aboutText: rest.aboutText,
      phone: rest.phone,
      email: rest.email,
      address: rest.address,
      currency: rest.currency,
      taxRate: Number(rest.taxRate),
      serviceChargeRate: Number(rest.serviceChargeRate),
      taxInclusive: rest.taxInclusive,
      brandPrimaryColor: rest.brandPrimaryColor,
      isDemo: rest.isDemo,
    },
    services: serviceMap,
    branches: branchRows,
    categories,
    products: products.map((p) => ({
      ...p,
      variations: variations.filter((v) => v.productId === p.id && v.isAvailable),
      addons: addons.filter((a) => a.productId === p.id && a.isAvailable),
    })),
    deliveryZones: zones,
  });
});

// Resolve Table QR Token (Never exposes private tenant data or other customers' orders)
router.get('/qr/:token', publicLimiter, async (req, res) => {
  const token = String(req.params['token'] || '').trim();
  const qrRows = await db
    .select({
      qr: qrTokens,
      restaurant: restaurants,
      branch: branches,
      table: diningTables,
    })
    .from(qrTokens)
    .innerJoin(restaurants, eq(qrTokens.restaurantId, restaurants.id))
    .innerJoin(branches, eq(qrTokens.branchId, branches.id))
    .innerJoin(diningTables, eq(qrTokens.tableId, diningTables.id))
    .where(and(eq(qrTokens.token, token), eq(qrTokens.isActive, true)))
    .limit(1);

  const match = qrRows[0];
  if (!match || match.restaurant.status === 'suspended' || match.restaurant.status === 'archived') {
    res.status(404).json({ error: 'QR code is invalid or has been revoked.' });
    return;
  }

  const svcs = await db
    .select()
    .from(restaurantServices)
    .where(eq(restaurantServices.restaurantId, match.restaurant.id));
  const qrEnabled = svcs.find((s) => s.serviceKey === 'qr_ordering')?.enabled ?? true;
  if (!qrEnabled) {
    res.status(403).json({ error: 'QR ordering is currently disabled at this restaurant.' });
    return;
  }

  await db
    .update(qrTokens)
    .set({ scanCount: sql`${qrTokens.scanCount} + 1` })
    .where(eq(qrTokens.id, match.qr.id));

  const [categories, products, variations, addons] = await Promise.all([
    db
      .select()
      .from(menuCategories)
      .where(and(eq(menuCategories.restaurantId, match.restaurant.id), eq(menuCategories.isActive, true)))
      .orderBy(asc(menuCategories.sortOrder)),
    db
      .select()
      .from(menuProducts)
      .where(and(eq(menuProducts.restaurantId, match.restaurant.id), eq(menuProducts.isAvailable, true)))
      .orderBy(asc(menuProducts.id)),
    db.select().from(productVariations).where(eq(productVariations.restaurantId, match.restaurant.id)),
    db.select().from(productAddons).where(eq(productAddons.restaurantId, match.restaurant.id)),
  ]);

  res.json({
    context: {
      restaurantId: match.restaurant.id,
      restaurantName: match.restaurant.name,
      restaurantSlug: match.restaurant.slug,
      logoUrl: match.restaurant.logoUrl,
      coverUrl: match.restaurant.coverUrl,
      currency: match.restaurant.currency,
      taxRate: Number(match.restaurant.taxRate),
      serviceChargeRate: Number(match.restaurant.serviceChargeRate),
      taxInclusive: match.restaurant.taxInclusive,
      branchId: match.branch.id,
      branchName: match.branch.name,
      tableId: match.table.id,
      tableNumber: match.table.tableNumber,
      tableName: match.table.tableName,
    },
    categories,
    products: products.map((p) => ({
      ...p,
      variations: variations.filter((v) => v.productId === p.id && v.isAvailable),
      addons: addons.filter((a) => a.productId === p.id && a.isAvailable),
    })),
  });
});

// Submit Customer QR or Online Order
const publicOrderSchema = z.object({
  qrToken: z.string().optional(),
  restaurantSlug: z.string().optional(),
  branchId: z.number().int().positive().optional(),
  orderType: z.enum(['qr', 'takeaway', 'delivery', 'online']).default('qr'),
  customerName: z.string().min(2).max(120),
  customerPhone: z.string().min(4).max(40),
  customerEmail: z.string().max(120).optional(),
  deliveryZoneId: z.number().int().positive().nullable().optional(),
  deliveryAddress: z.string().max(300).optional(),
  deliveryInstructions: z.string().max(240).optional(),
  couponCode: z.string().max(40).nullable().optional(),
  notes: z.string().max(300).optional(),
  lines: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        quantity: z.number().int().min(1).max(50),
        variationId: z.number().int().positive().nullable().optional(),
        addonIds: z.array(z.number().int().positive()).optional(),
        notes: z.string().max(240).optional(),
      })
    )
    .min(1),
});

router.post('/orders', publicLimiter, async (req, res) => {
  const parsed = publicOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order details', details: parsed.error.flatten() });
    return;
  }

  let restaurantId: number;
  let branchId: number;
  let tableId: number | null = null;
  let resolvedOrderType = parsed.data.orderType;

  if (parsed.data.qrToken) {
    const qrRows = await db
      .select({ qr: qrTokens, rest: restaurants })
      .from(qrTokens)
      .innerJoin(restaurants, eq(qrTokens.restaurantId, restaurants.id))
      .where(and(eq(qrTokens.token, parsed.data.qrToken), eq(qrTokens.isActive, true)))
      .limit(1);
    if (!qrRows[0] || qrRows[0].rest.status === 'suspended') {
      res.status(404).json({ error: 'QR token invalid or revoked' });
      return;
    }
    restaurantId = qrRows[0].qr.restaurantId;
    branchId = qrRows[0].qr.branchId;
    tableId = qrRows[0].qr.tableId;
    resolvedOrderType = 'qr';
  } else if (parsed.data.restaurantSlug && parsed.data.branchId) {
    const restRows = await db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.slug, parsed.data.restaurantSlug), isNull(restaurants.deletedAt)))
      .limit(1);
    if (!restRows[0] || restRows[0].status === 'suspended') {
      res.status(404).json({ error: 'Restaurant unavailable' });
      return;
    }
    restaurantId = restRows[0].id;
    const brRows = await db
      .select()
      .from(branches)
      .where(and(eq(branches.id, parsed.data.branchId), eq(branches.restaurantId, restaurantId)))
      .limit(1);
    if (!brRows[0]) {
      res.status(404).json({ error: 'Branch not found' });
      return;
    }
    branchId = brRows[0].id;
  } else {
    res.status(400).json({ error: 'Either a valid qrToken or restaurantSlug + branchId is required.' });
    return;
  }

  try {
    const created = await createTransactionalOrder({
      restaurantId,
      branchId,
      tableId,
      orderType: resolvedOrderType,
      customerInfo: {
        name: parsed.data.customerName,
        phone: parsed.data.customerPhone,
        email: parsed.data.customerEmail,
        address: parsed.data.deliveryAddress,
      },
      lines: parsed.data.lines,
      couponCode: parsed.data.couponCode,
      deliveryZoneId: parsed.data.deliveryZoneId,
      deliveryAddress: parsed.data.deliveryAddress,
      deliveryInstructions: parsed.data.deliveryInstructions,
      notes: parsed.data.notes,
      initialStatus: 'pending',
    });

    res.status(201).json({
      orderNumber: created.order.orderNumber,
      status: created.order.status,
      totalAmount: created.order.totalAmount,
      trackingToken: created.order.publicTrackingToken,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Order failed' });
  }
});

// Track ONLY the specific customer order via unguessable publicTrackingToken
router.get('/orders/track/:trackingToken', publicLimiter, async (req, res) => {
  const token = String(req.params['trackingToken'] || '').trim();
  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      orderType: orders.orderType,
      status: orders.status,
      paymentStatus: orders.paymentStatus,
      totalAmount: orders.totalAmount,
      createdAt: orders.createdAt,
      restaurantName: restaurants.name,
      currency: restaurants.currency,
    })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.publicTrackingToken, token))
    .limit(1);

  const ord = rows[0];
  if (!ord) {
    res.status(404).json({ error: 'Order tracking link not found' });
    return;
  }

  const items = await db
    .select({
      productNameSnapshot: orderItems.productNameSnapshot,
      quantity: orderItems.quantity,
      lineTotal: orderItems.lineTotal,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, ord.id));

  res.json({
    order: {
      orderNumber: ord.orderNumber,
      orderType: ord.orderType,
      status: ord.status,
      paymentStatus: ord.paymentStatus,
      totalAmount: ord.totalAmount,
      createdAt: ord.createdAt,
      restaurantName: ord.restaurantName,
      currency: ord.currency,
      items,
    },
  });
});

// Public Reservation Request
router.post('/reservations', publicLimiter, async (req, res) => {
  const parsed = z
    .object({
      restaurantSlug: z.string().min(2),
      branchId: z.number().int().positive(),
      customerName: z.string().min(2).max(120),
      customerPhone: z.string().min(4).max(40),
      customerEmail: z.string().max(120).optional().default(''),
      guestCount: z.number().int().min(1).max(30),
      reservationTime: z.string(),
      specialRequests: z.string().max(300).optional().default(''),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reservation request' });
    return;
  }

  const restRows = await db
    .select()
    .from(restaurants)
    .where(and(eq(restaurants.slug, parsed.data.restaurantSlug), isNull(restaurants.deletedAt)))
    .limit(1);
  if (!restRows[0]) {
    res.status(404).json({ error: 'Restaurant not found' });
    return;
  }

  const [created] = await db
    .insert(reservations)
    .values({
      restaurantId: restRows[0].id,
      branchId: parsed.data.branchId,
      customerName: parsed.data.customerName,
      customerPhone: parsed.data.customerPhone,
      customerEmail: parsed.data.customerEmail,
      guestCount: parsed.data.guestCount,
      reservationTime: new Date(parsed.data.reservationTime),
      status: 'pending',
      specialRequests: parsed.data.specialRequests,
    })
    .returning();

  res.status(201).json({ reservation: { id: created.id, status: created.status } });
});

export default router;
