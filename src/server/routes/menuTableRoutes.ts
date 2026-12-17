import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  diningTables,
  menuCategories,
  menuProducts,
  orders,
  productAddons,
  productVariations,
  qrTokens,
} from '../../db/schema.ts';
import { requireAuth, requireTenantAccess, type AuthRequest } from '../middleware/auth.ts';
import { writeAuditLog } from '../security.ts';
import { broadcastToRestaurant } from '../realtime.ts';

const router = Router({ mergeParams: true });
router.use(requireAuth);

// ============================================================================
// MENU CATEGORIES & PRODUCTS
// ============================================================================

router.get('/menu', requireTenantAccess(), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const categories = await db
    .select()
    .from(menuCategories)
    .where(eq(menuCategories.restaurantId, restaurantId))
    .orderBy(asc(menuCategories.sortOrder), asc(menuCategories.id));

  const products = await db
    .select()
    .from(menuProducts)
    .where(eq(menuProducts.restaurantId, restaurantId))
    .orderBy(asc(menuProducts.id));

  const variations = await db
    .select()
    .from(productVariations)
    .where(eq(productVariations.restaurantId, restaurantId));

  const addons = await db
    .select()
    .from(productAddons)
    .where(eq(productAddons.restaurantId, restaurantId));

  const enrichedProducts = products.map((p) => ({
    ...p,
    variations: variations.filter((v) => v.productId === p.id),
    addons: addons.filter((a) => a.productId === p.id),
  }));

  res.json({ categories, products: enrichedProducts });
});

router.post(
  '/categories',
  requireTenantAccess({ permission: 'menu:manage', service: 'menu' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        name: z.string().min(1).max(80),
        description: z.string().max(240).optional().default(''),
        sortOrder: z.number().int().optional().default(0),
        isActive: z.boolean().optional().default(true),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid category payload' });
      return;
    }
    const [created] = await db
      .insert(menuCategories)
      .values({ restaurantId, ...parsed.data })
      .returning();
    res.status(201).json({ category: created });
  }
);

router.patch(
  '/categories/:categoryId',
  requireTenantAccess({ permission: 'menu:manage', service: 'menu' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const categoryId = Number(req.params['categoryId']);
    const parsed = z
      .object({
        name: z.string().min(1).max(80).optional(),
        description: z.string().max(240).optional(),
        sortOrder: z.number().int().optional(),
        isActive: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!Number.isInteger(categoryId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid category update' });
      return;
    }
    const [updated] = await db
      .update(menuCategories)
      .set(parsed.data)
      .where(and(eq(menuCategories.id, categoryId), eq(menuCategories.restaurantId, restaurantId)))
      .returning();
    res.json({ category: updated });
  }
);

const productPayloadSchema = z.object({
  categoryId: z.number().int().positive(),
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional().default(''),
  imageUrl: z.string().max(500).optional().default(''),
  price: z.number().min(0),
  promoPrice: z.number().min(0).nullable().optional(),
  prepTimeMinutes: z.number().int().min(1).max(240).optional().default(15),
  isAvailable: z.boolean().optional().default(true),
  isFeatured: z.boolean().optional().default(false),
  availabilitySchedule: z.string().max(120).optional().default('All day'),
  deductInventoryOn: z.enum(['confirmed', 'completed']).optional().default('confirmed'),
  variations: z
    .array(
      z.object({
        groupName: z.string().min(1).max(60).default('Portion'),
        name: z.string().min(1).max(80),
        priceDelta: z.number(),
      })
    )
    .optional(),
  addons: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        price: z.number().min(0),
      })
    )
    .optional(),
});

router.post(
  '/products',
  requireTenantAccess({ permission: 'menu:manage', service: 'menu' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = productPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid product payload', details: parsed.error.flatten() });
      return;
    }

    const catCheck = await db
      .select({ id: menuCategories.id })
      .from(menuCategories)
      .where(and(eq(menuCategories.id, parsed.data.categoryId), eq(menuCategories.restaurantId, restaurantId)))
      .limit(1);
    if (!catCheck[0]) {
      res.status(404).json({ error: 'Menu category not found' });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const [prod] = await tx
        .insert(menuProducts)
        .values({
          restaurantId,
          categoryId: parsed.data.categoryId,
          name: parsed.data.name,
          description: parsed.data.description,
          imageUrl: parsed.data.imageUrl,
          price: parsed.data.price.toFixed(2),
          promoPrice: parsed.data.promoPrice != null ? parsed.data.promoPrice.toFixed(2) : null,
          prepTimeMinutes: parsed.data.prepTimeMinutes,
          isAvailable: parsed.data.isAvailable,
          isFeatured: parsed.data.isFeatured,
          availabilitySchedule: parsed.data.availabilitySchedule,
          deductInventoryOn: parsed.data.deductInventoryOn,
        })
        .returning();

      if (parsed.data.variations?.length) {
        await tx.insert(productVariations).values(
          parsed.data.variations.map((v) => ({
            restaurantId,
            productId: prod.id,
            groupName: v.groupName,
            name: v.name,
            priceDelta: v.priceDelta.toFixed(2),
          }))
        );
      }

      if (parsed.data.addons?.length) {
        await tx.insert(productAddons).values(
          parsed.data.addons.map((a) => ({
            restaurantId,
            productId: prod.id,
            name: a.name,
            price: a.price.toFixed(2),
          }))
        );
      }

      return prod;
    });

    res.status(201).json({ product: created });
  }
);

router.patch(
  '/products/:productId',
  requireTenantAccess({ permission: 'menu:manage', service: 'menu' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const productId = Number(req.params['productId']);
    const parsed = productPayloadSchema.partial().safeParse(req.body);
    if (!Number.isInteger(productId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid product update' });
      return;
    }

    const updateFields: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.categoryId !== undefined) updateFields['categoryId'] = parsed.data.categoryId;
    if (parsed.data.name !== undefined) updateFields['name'] = parsed.data.name;
    if (parsed.data.description !== undefined) updateFields['description'] = parsed.data.description;
    if (parsed.data.imageUrl !== undefined) updateFields['imageUrl'] = parsed.data.imageUrl;
    if (parsed.data.price !== undefined) updateFields['price'] = parsed.data.price.toFixed(2);
    if (parsed.data.promoPrice !== undefined) {
      updateFields['promoPrice'] = parsed.data.promoPrice != null ? parsed.data.promoPrice.toFixed(2) : null;
    }
    if (parsed.data.prepTimeMinutes !== undefined) updateFields['prepTimeMinutes'] = parsed.data.prepTimeMinutes;
    if (parsed.data.isAvailable !== undefined) updateFields['isAvailable'] = parsed.data.isAvailable;
    if (parsed.data.isFeatured !== undefined) updateFields['isFeatured'] = parsed.data.isFeatured;
    if (parsed.data.availabilitySchedule !== undefined) updateFields['availabilitySchedule'] = parsed.data.availabilitySchedule;
    if (parsed.data.deductInventoryOn !== undefined) updateFields['deductInventoryOn'] = parsed.data.deductInventoryOn;

    const updated = await db.transaction(async (tx) => {
      const [prod] = await tx
        .update(menuProducts)
        .set(updateFields)
        .where(and(eq(menuProducts.id, productId), eq(menuProducts.restaurantId, restaurantId)))
        .returning();
      if (!prod) return null;

      if (parsed.data.variations) {
        await tx
          .delete(productVariations)
          .where(and(eq(productVariations.productId, productId), eq(productVariations.restaurantId, restaurantId)));
        if (parsed.data.variations.length) {
          await tx.insert(productVariations).values(
            parsed.data.variations.map((v) => ({
              restaurantId,
              productId,
              groupName: v.groupName,
              name: v.name,
              priceDelta: v.priceDelta.toFixed(2),
            }))
          );
        }
      }

      if (parsed.data.addons) {
        await tx
          .delete(productAddons)
          .where(and(eq(productAddons.productId, productId), eq(productAddons.restaurantId, restaurantId)));
        if (parsed.data.addons.length) {
          await tx.insert(productAddons).values(
            parsed.data.addons.map((a) => ({
              restaurantId,
              productId,
              name: a.name,
              price: a.price.toFixed(2),
            }))
          );
        }
      }
      return prod;
    });

    if (!updated) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    res.json({ product: updated });
  }
);

// ============================================================================
// TABLES & QR CODE ORDERING
// ============================================================================

router.get('/tables', requireTenantAccess(), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const branchId = Number(req.query['branchId']);

  const cond = branchId > 0
    ? and(eq(diningTables.restaurantId, restaurantId), eq(diningTables.branchId, branchId))
    : eq(diningTables.restaurantId, restaurantId);

  const tables = await db.select().from(diningTables).where(cond).orderBy(asc(diningTables.id));
  const tokens = await db
    .select()
    .from(qrTokens)
    .where(and(eq(qrTokens.restaurantId, restaurantId), eq(qrTokens.isActive, true)));

  const activeOrders = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.restaurantId, restaurantId),
        inArray(orders.status, ['pending', 'confirmed', 'preparing', 'ready'])
      )
    );

  const appOrigin = (process.env['APP_URL'] || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

  const enriched = [];
  for (const tbl of tables) {
    const activeToken = tokens.find((t) => t.tableId === tbl.id) ?? null;
    let qrDataUrl: string | null = null;
    if (activeToken) {
      const targetUrl = `${appOrigin}/qr/${activeToken.token}`;
      qrDataUrl = await QRCode.toDataURL(targetUrl, { width: 220, margin: 1 });
    }
    const tblOrders = activeOrders.filter((o) => o.tableId === tbl.id);
    enriched.push({
      ...tbl,
      qrToken: activeToken,
      qrUrl: activeToken ? `/qr/${activeToken.token}` : null,
      qrDataUrl,
      activeOrders: tblOrders,
    });
  }

  res.json({ tables: enriched });
});

router.post(
  '/tables',
  requireTenantAccess({ permission: 'tables:manage', service: 'tables' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        branchId: z.number().int().positive(),
        tableNumber: z.string().min(1).max(24),
        tableName: z.string().max(80).optional().default(''),
        capacity: z.number().int().min(1).max(40).default(4),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid table payload' });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [tbl] = await tx
        .insert(diningTables)
        .values({ restaurantId, ...parsed.data, status: 'available' })
        .returning();

      const token = `qr_${restaurantId}_${crypto.randomBytes(16).toString('hex')}`;
      const [qr] = await tx
        .insert(qrTokens)
        .values({
          restaurantId,
          branchId: parsed.data.branchId,
          tableId: tbl.id,
          token,
          isActive: true,
        })
        .returning();

      return { table: tbl, qr };
    });

    broadcastToRestaurant(restaurantId, 'table:updated', result.table);
    res.status(201).json(result);
  }
);

router.patch(
  '/tables/:tableId',
  requireTenantAccess({ permission: 'tables:manage', service: 'tables' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const tableId = Number(req.params['tableId']);
    const parsed = z
      .object({
        tableNumber: z.string().min(1).max(24).optional(),
        tableName: z.string().max(80).optional(),
        capacity: z.number().int().min(1).max(40).optional(),
        status: z.enum(['available', 'occupied', 'reserved', 'cleaning']).optional(),
      })
      .safeParse(req.body);
    if (!Number.isInteger(tableId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid table update' });
      return;
    }
    const [updated] = await db
      .update(diningTables)
      .set(parsed.data)
      .where(and(eq(diningTables.id, tableId), eq(diningTables.restaurantId, restaurantId)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }
    broadcastToRestaurant(restaurantId, 'table:updated', updated);
    res.json({ table: updated });
  }
);

router.delete(
  '/tables/:tableId',
  requireTenantAccess({ permission: 'tables:manage', service: 'tables' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const tableId = Number(req.params['tableId']);
    if (!Number.isInteger(tableId)) {
      res.status(400).json({ error: 'Invalid table ID' });
      return;
    }

    // Prevent deletion of tables with active orders
    const active = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.restaurantId, restaurantId),
          eq(orders.tableId, tableId),
          inArray(orders.status, ['pending', 'confirmed', 'preparing', 'ready'])
        )
      )
      .limit(1);

    if (active.length > 0) {
      res.status(409).json({
        error: 'Cannot delete a table with active orders. Complete, cancel, or transfer those orders first.',
      });
      return;
    }

    await db
      .delete(diningTables)
      .where(and(eq(diningTables.id, tableId), eq(diningTables.restaurantId, restaurantId)));
    res.json({ ok: true });
  }
);

// Transfer active orders from source table to target table
router.post(
  '/tables/:tableId/transfer',
  requireTenantAccess({ permission: 'tables:manage', service: 'tables' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const fromTableId = Number(req.params['tableId']);
    const parsed = z.object({ toTableId: z.number().int().positive() }).safeParse(req.body);
    if (!Number.isInteger(fromTableId) || !parsed.success || fromTableId === parsed.data.toTableId) {
      res.status(400).json({ error: 'Valid destination table ID required' });
      return;
    }

    const toTableRows = await db
      .select()
      .from(diningTables)
      .where(and(eq(diningTables.id, parsed.data.toTableId), eq(diningTables.restaurantId, restaurantId)))
      .limit(1);
    if (!toTableRows[0]) {
      res.status(404).json({ error: 'Destination table not found' });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .update(orders)
        .set({ tableId: parsed.data.toTableId, updatedAt: new Date() })
        .where(
          and(
            eq(orders.restaurantId, restaurantId),
            eq(orders.tableId, fromTableId),
            inArray(orders.status, ['pending', 'confirmed', 'preparing', 'ready'])
          )
        );
      await tx
        .update(diningTables)
        .set({ status: 'available' })
        .where(and(eq(diningTables.id, fromTableId), eq(diningTables.restaurantId, restaurantId)));
      await tx
        .update(diningTables)
        .set({ status: 'occupied' })
        .where(and(eq(diningTables.id, parsed.data.toTableId), eq(diningTables.restaurantId, restaurantId)));
    });

    broadcastToRestaurant(restaurantId, 'table:updated', { fromTableId, toTableId: parsed.data.toTableId });
    res.json({ ok: true });
  }
);

// Regenerate / Revoke QR Token for a Table
router.post(
  '/tables/:tableId/qr/regenerate',
  requireTenantAccess({ permission: 'tables:manage', service: 'qr_ordering' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const tableId = Number(req.params['tableId']);
    const tblRows = await db
      .select()
      .from(diningTables)
      .where(and(eq(diningTables.id, tableId), eq(diningTables.restaurantId, restaurantId)))
      .limit(1);
    const tbl = tblRows[0];
    if (!tbl) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }

    const newQr = await db.transaction(async (tx) => {
      await tx
        .update(qrTokens)
        .set({ isActive: false, revokedAt: new Date() })
        .where(and(eq(qrTokens.tableId, tableId), eq(qrTokens.restaurantId, restaurantId), eq(qrTokens.isActive, true)));

      const token = `qr_${restaurantId}_${crypto.randomBytes(16).toString('hex')}`;
      const [inserted] = await tx
        .insert(qrTokens)
        .values({
          restaurantId,
          branchId: tbl.branchId,
          tableId,
          token,
          isActive: true,
        })
        .returning();
      return inserted;
    });

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      restaurantId,
      branchId: tbl.branchId,
      action: 'qr_token.regenerated',
      entityType: 'dining_table',
      entityId: tableId,
    });

    res.json({ qrToken: newQr });
  }
);

router.post(
  '/tables/:tableId/qr/revoke',
  requireTenantAccess({ permission: 'tables:manage', service: 'qr_ordering' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const tableId = Number(req.params['tableId']);
    await db
      .update(qrTokens)
      .set({ isActive: false, revokedAt: new Date() })
      .where(and(eq(qrTokens.tableId, tableId), eq(qrTokens.restaurantId, restaurantId), eq(qrTokens.isActive, true)));
    res.json({ ok: true });
  }
);

export default router;
