import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  branches,
  expenseCategories,
  expenses,
  inventoryItems,
  menuProducts,
  orderItems,
  orderPayments,
  orderRefunds,
  orders,
  purchaseItems,
  purchaseOrders,
  recipeIngredients,
  recipes,
  registerSessions,
  stockBalances,
  stockMovements,
  supplierPayments,
  suppliers,
  users,
} from '../../db/schema.ts';
import { requireAuth, requireTenantAccess, type AuthRequest } from '../middleware/auth.ts';
import { calculateFinancialSummary, roundMoney } from '../constants.ts';
import { writeAuditLog } from '../security.ts';

const router = Router({ mergeParams: true });
router.use(requireAuth);

// ============================================================================
// INVENTORY & STOCK MOVEMENTS
// ============================================================================

router.get('/inventory', requireTenantAccess({ service: 'inventory' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const branchId = Number(req.query['branchId']);

  const items = await db
    .select()
    .from(inventoryItems)
    .where(eq(inventoryItems.restaurantId, restaurantId))
    .orderBy(inventoryItems.name);

  const balances = await db
    .select({
      balance: stockBalances,
      branchName: branches.name,
    })
    .from(stockBalances)
    .innerJoin(branches, eq(stockBalances.branchId, branches.id))
    .where(
      branchId > 0
        ? and(eq(stockBalances.restaurantId, restaurantId), eq(stockBalances.branchId, branchId))
        : eq(stockBalances.restaurantId, restaurantId)
    );

  const movements = await db
    .select({
      movement: stockMovements,
      itemName: inventoryItems.name,
      unit: inventoryItems.unit,
      branchName: branches.name,
      actorName: users.fullName,
    })
    .from(stockMovements)
    .innerJoin(inventoryItems, eq(stockMovements.inventoryItemId, inventoryItems.id))
    .innerJoin(branches, eq(stockMovements.branchId, branches.id))
    .leftJoin(users, eq(stockMovements.actorUserId, users.id))
    .where(eq(stockMovements.restaurantId, restaurantId))
    .orderBy(desc(stockMovements.createdAt))
    .limit(80);

  res.json({ items, balances, movements });
});

router.post(
  '/inventory/items',
  requireTenantAccess({ permission: 'inventory:manage', service: 'inventory' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        category: z.string().min(1).max(60).default('General'),
        name: z.string().min(2).max(120),
        sku: z.string().max(40).optional().default(''),
        unit: z.string().min(1).max(20).default('kg'),
        costPerUnit: z.number().min(0),
        minStockLevel: z.number().min(0).default(5),
        reorderLevel: z.number().min(0).default(10),
        branchId: z.number().int().positive().optional(),
        openingQty: z.number().min(0).optional().default(0),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid inventory item' });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const [item] = await tx
        .insert(inventoryItems)
        .values({
          restaurantId,
          category: parsed.data.category,
          name: parsed.data.name,
          sku: parsed.data.sku,
          unit: parsed.data.unit,
          costPerUnit: parsed.data.costPerUnit.toFixed(4),
          minStockLevel: parsed.data.minStockLevel.toFixed(4),
          reorderLevel: parsed.data.reorderLevel.toFixed(4),
        })
        .returning();

      if (parsed.data.branchId && parsed.data.openingQty > 0) {
        await tx.insert(stockBalances).values({
          restaurantId,
          branchId: parsed.data.branchId,
          inventoryItemId: item.id,
          quantity: parsed.data.openingQty.toFixed(4),
        });
        await tx.insert(stockMovements).values({
          restaurantId,
          branchId: parsed.data.branchId,
          inventoryItemId: item.id,
          movementType: 'adjustment_in',
          quantityDelta: parsed.data.openingQty.toFixed(4),
          balanceAfter: parsed.data.openingQty.toFixed(4),
          unitCost: parsed.data.costPerUnit.toFixed(4),
          reason: 'Opening inventory balance',
          actorUserId: req.authUser!.id,
        });
      }

      return item;
    });

    res.status(201).json({ item: created });
  }
);

router.post(
  '/inventory/adjust',
  requireTenantAccess({ permission: 'inventory:manage', service: 'inventory' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        branchId: z.number().int().positive(),
        inventoryItemId: z.number().int().positive(),
        movementType: z.enum(['adjustment_in', 'adjustment_out', 'waste']),
        quantity: z.number().positive(),
        reason: z.string().min(2).max(240),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid stock adjustment' });
      return;
    }

    const delta =
      parsed.data.movementType === 'adjustment_in' ? parsed.data.quantity : -parsed.data.quantity;

    const result = await db.transaction(async (tx) => {
      const itemRows = await tx
        .select()
        .from(inventoryItems)
        .where(and(eq(inventoryItems.id, parsed.data.inventoryItemId), eq(inventoryItems.restaurantId, restaurantId)))
        .limit(1);
      const item = itemRows[0];
      if (!item) throw new Error('Inventory item not found');

      const balRows = await tx
        .select()
        .from(stockBalances)
        .where(
          and(
            eq(stockBalances.branchId, parsed.data.branchId),
            eq(stockBalances.inventoryItemId, item.id)
          )
        )
        .limit(1);
      const curQty = Number(balRows[0]?.quantity ?? 0);
      const nextQty = Math.max(0, curQty + delta);

      await tx
        .insert(stockBalances)
        .values({
          restaurantId,
          branchId: parsed.data.branchId,
          inventoryItemId: item.id,
          quantity: nextQty.toFixed(4),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [stockBalances.branchId, stockBalances.inventoryItemId],
          set: { quantity: nextQty.toFixed(4), updatedAt: new Date() },
        });

      const [movement] = await tx
        .insert(stockMovements)
        .values({
          restaurantId,
          branchId: parsed.data.branchId,
          inventoryItemId: item.id,
          movementType: parsed.data.movementType,
          quantityDelta: delta.toFixed(4),
          balanceAfter: nextQty.toFixed(4),
          unitCost: item.costPerUnit,
          reason: parsed.data.reason,
          actorUserId: req.authUser!.id,
        })
        .returning();

      return movement;
    });

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      restaurantId,
      branchId: parsed.data.branchId,
      action: `inventory.${parsed.data.movementType}`,
      entityType: 'inventory_item',
      entityId: parsed.data.inventoryItemId,
      metadata: { delta, reason: parsed.data.reason },
    });

    res.status(201).json({ movement: result });
  }
);

// Transfer stock between branches
router.post(
  '/inventory/transfer',
  requireTenantAccess({ permission: 'inventory:manage', service: 'inventory' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        fromBranchId: z.number().int().positive(),
        toBranchId: z.number().int().positive(),
        inventoryItemId: z.number().int().positive(),
        quantity: z.number().positive(),
        reason: z.string().max(240).optional().default('Inter-branch transfer'),
      })
      .safeParse(req.body);

    if (!parsed.success || parsed.data.fromBranchId === parsed.data.toBranchId) {
      res.status(400).json({ error: 'Valid source and destination branches required' });
      return;
    }

    try {
      await db.transaction(async (tx) => {
        const itemRows = await tx
          .select()
          .from(inventoryItems)
          .where(and(eq(inventoryItems.id, parsed.data.inventoryItemId), eq(inventoryItems.restaurantId, restaurantId)))
          .limit(1);
        const item = itemRows[0];
        if (!item) throw new Error('Inventory item not found');

        const fromBal = await tx
          .select()
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.branchId, parsed.data.fromBranchId),
              eq(stockBalances.inventoryItemId, item.id)
            )
          )
          .limit(1);
        const curFrom = Number(fromBal[0]?.quantity ?? 0);
        if (curFrom < parsed.data.quantity) {
          throw new Error('Insufficient stock in source branch');
        }
        const nextFrom = curFrom - parsed.data.quantity;

        const toBal = await tx
          .select()
          .from(stockBalances)
          .where(
            and(
              eq(stockBalances.branchId, parsed.data.toBranchId),
              eq(stockBalances.inventoryItemId, item.id)
            )
          )
          .limit(1);
        const nextTo = Number(toBal[0]?.quantity ?? 0) + parsed.data.quantity;

        await tx
          .update(stockBalances)
          .set({ quantity: nextFrom.toFixed(4), updatedAt: new Date() })
          .where(eq(stockBalances.id, fromBal[0].id));

        await tx
          .insert(stockBalances)
          .values({
            restaurantId,
            branchId: parsed.data.toBranchId,
            inventoryItemId: item.id,
            quantity: nextTo.toFixed(4),
          })
          .onConflictDoUpdate({
            target: [stockBalances.branchId, stockBalances.inventoryItemId],
            set: { quantity: nextTo.toFixed(4), updatedAt: new Date() },
          });

        await tx.insert(stockMovements).values([
          {
            restaurantId,
            branchId: parsed.data.fromBranchId,
            inventoryItemId: item.id,
            movementType: 'transfer_out',
            quantityDelta: (-parsed.data.quantity).toFixed(4),
            balanceAfter: nextFrom.toFixed(4),
            unitCost: item.costPerUnit,
            reason: parsed.data.reason,
            actorUserId: req.authUser!.id,
          },
          {
            restaurantId,
            branchId: parsed.data.toBranchId,
            inventoryItemId: item.id,
            movementType: 'transfer_in',
            quantityDelta: parsed.data.quantity.toFixed(4),
            balanceAfter: nextTo.toFixed(4),
            unitCost: item.costPerUnit,
            reason: parsed.data.reason,
            actorUserId: req.authUser!.id,
          },
        ]);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Transfer failed' });
    }
  }
);

// ============================================================================
// RECIPES & FOOD COSTING
// ============================================================================

router.get('/recipes', requireTenantAccess({ service: 'recipes' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const recipeRows = await db
    .select({
      recipe: recipes,
      productName: menuProducts.name,
      sellingPrice: menuProducts.price,
      promoPrice: menuProducts.promoPrice,
    })
    .from(recipes)
    .innerJoin(menuProducts, eq(recipes.productId, menuProducts.id))
    .where(eq(recipes.restaurantId, restaurantId));

  const ings = await db
    .select({
      ing: recipeIngredients,
      itemName: inventoryItems.name,
      costPerUnit: inventoryItems.costPerUnit,
    })
    .from(recipeIngredients)
    .innerJoin(inventoryItems, eq(recipeIngredients.inventoryItemId, inventoryItems.id))
    .where(eq(recipeIngredients.restaurantId, restaurantId));

  const enriched = recipeRows.map((r) => {
    const rIngs = ings.filter((i) => i.ing.recipeId === r.recipe.id);
    const totalBatchCost = rIngs.reduce(
      (sum, i) => sum + Number(i.ing.quantity) * Number(i.costPerUnit),
      0
    );
    const yieldServings = Math.max(0.01, Number(r.recipe.yieldServings));
    const costPerServing = roundMoney(totalBatchCost / yieldServings);
    const activePrice = r.promoPrice != null ? Number(r.promoPrice) : Number(r.sellingPrice);
    const foodCostPercent = activePrice > 0 ? roundMoney((costPerServing / activePrice) * 100) : 0;
    const grossMargin = roundMoney(activePrice - costPerServing);

    return {
      ...r.recipe,
      productName: r.productName,
      sellingPrice: activePrice,
      costPerServing,
      foodCostPercent,
      grossMargin,
      ingredients: rIngs.map((i) => ({
        ...i.ing,
        itemName: i.itemName,
        costPerUnit: Number(i.costPerUnit),
        lineCost: roundMoney(Number(i.ing.quantity) * Number(i.costPerUnit)),
      })),
    };
  });

  res.json({ recipes: enriched });
});

router.post(
  '/recipes',
  requireTenantAccess({ permission: 'recipes:manage', service: 'recipes' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        productId: z.number().int().positive(),
        yieldServings: z.number().positive().default(1),
        notes: z.string().max(300).optional().default(''),
        ingredients: z
          .array(
            z.object({
              inventoryItemId: z.number().int().positive(),
              quantity: z.number().positive(),
              unit: z.string().min(1).max(20),
              substituteItemId: z.number().int().positive().nullable().optional(),
            })
          )
          .min(1),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recipe definition' });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const [rec] = await tx
        .insert(recipes)
        .values({
          restaurantId,
          productId: parsed.data.productId,
          yieldServings: parsed.data.yieldServings.toFixed(2),
          notes: parsed.data.notes,
        })
        .onConflictDoUpdate({
          target: [recipes.restaurantId, recipes.productId],
          set: {
            yieldServings: parsed.data.yieldServings.toFixed(2),
            notes: parsed.data.notes,
            updatedAt: new Date(),
          },
        })
        .returning();

      await tx.delete(recipeIngredients).where(eq(recipeIngredients.recipeId, rec.id));
      await tx.insert(recipeIngredients).values(
        parsed.data.ingredients.map((i) => ({
          restaurantId,
          recipeId: rec.id,
          inventoryItemId: i.inventoryItemId,
          quantity: i.quantity.toFixed(4),
          unit: i.unit,
          substituteItemId: i.substituteItemId ?? null,
        }))
      );
      return rec;
    });

    res.status(201).json({ recipe: created });
  }
);

// ============================================================================
// SUPPLIERS & PURCHASING
// ============================================================================

router.get('/suppliers', requireTenantAccess({ service: 'suppliers' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const supRows = await db.select().from(suppliers).where(eq(suppliers.restaurantId, restaurantId));
  const pos = await db
    .select({
      po: purchaseOrders,
      supplierName: suppliers.name,
      branchName: branches.name,
    })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .innerJoin(branches, eq(purchaseOrders.branchId, branches.id))
    .where(eq(purchaseOrders.restaurantId, restaurantId))
    .orderBy(desc(purchaseOrders.createdAt));

  const poItems = await db
    .select({
      item: purchaseItems,
      itemName: inventoryItems.name,
      unit: inventoryItems.unit,
    })
    .from(purchaseItems)
    .innerJoin(inventoryItems, eq(purchaseItems.inventoryItemId, inventoryItems.id))
    .where(eq(purchaseItems.restaurantId, restaurantId));

  const payRows = await db
    .select()
    .from(supplierPayments)
    .where(eq(supplierPayments.restaurantId, restaurantId))
    .orderBy(desc(supplierPayments.paidAt));

  res.json({
    suppliers: supRows,
    purchaseOrders: pos.map((p) => ({
      ...p.po,
      supplierName: p.supplierName,
      branchName: p.branchName,
      items: poItems.filter((pi) => pi.item.purchaseOrderId === p.po.id),
    })),
    payments: payRows,
  });
});

router.post(
  '/suppliers',
  requireTenantAccess({ permission: 'suppliers:manage', service: 'suppliers' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        name: z.string().min(2).max(120),
        contactPerson: z.string().max(100).optional().default(''),
        phone: z.string().max(40).optional().default(''),
        email: z.string().max(120).optional().default(''),
        address: z.string().max(300).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid supplier data' });
      return;
    }
    const [created] = await db.insert(suppliers).values({ restaurantId, ...parsed.data }).returning();
    res.status(201).json({ supplier: created });
  }
);

router.post(
  '/purchase-orders',
  requireTenantAccess({ permission: 'suppliers:manage', service: 'purchasing' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        branchId: z.number().int().positive(),
        supplierId: z.number().int().positive(),
        notes: z.string().max(300).optional().default(''),
        items: z
          .array(
            z.object({
              inventoryItemId: z.number().int().positive(),
              orderedQty: z.number().positive(),
              unitCost: z.number().min(0),
            })
          )
          .min(1),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid purchase order payload' });
      return;
    }

    const totalCost = roundMoney(
      parsed.data.items.reduce((acc, i) => acc + i.orderedQty * i.unitCost, 0)
    );
    const poNumber = `PO-${Date.now().toString().slice(-6)}`;

    const created = await db.transaction(async (tx) => {
      const [po] = await tx
        .insert(purchaseOrders)
        .values({
          restaurantId,
          branchId: parsed.data.branchId,
          supplierId: parsed.data.supplierId,
          poNumber,
          status: 'approved',
          totalCost: totalCost.toFixed(2),
          notes: parsed.data.notes,
          approvedByUserId: req.authUser!.id,
          createdByUserId: req.authUser!.id,
        })
        .returning();

      await tx.insert(purchaseItems).values(
        parsed.data.items.map((i) => ({
          restaurantId,
          purchaseOrderId: po.id,
          inventoryItemId: i.inventoryItemId,
          orderedQty: i.orderedQty.toFixed(4),
          unitCost: i.unitCost.toFixed(4),
        }))
      );
      return po;
    });

    res.status(201).json({ purchaseOrder: created });
  }
);

// Receive Goods on Purchase Order (prevents duplicate receipt!)
router.post(
  '/purchase-orders/:poId/receive',
  requireTenantAccess({ permission: 'suppliers:manage', service: 'purchasing' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const poId = Number(req.params['poId']);
    const parsed = z
      .object({
        items: z.array(
          z.object({
            purchaseItemId: z.number().int().positive(),
            receiveQty: z.number().positive(),
          })
        ),
      })
      .safeParse(req.body);

    if (!Number.isInteger(poId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid goods receipt payload' });
      return;
    }

    try {
      const updatedPo = await db.transaction(async (tx) => {
        const poRows = await tx
          .select()
          .from(purchaseOrders)
          .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.restaurantId, restaurantId)))
          .limit(1);
        const po = poRows[0];
        if (!po) throw new Error('Purchase order not found');
        if (po.status === 'received' || po.status === 'cancelled') {
          throw new Error('Purchase order is already finalized and cannot receive additional stock.');
        }

        const pItems = await tx
          .select()
          .from(purchaseItems)
          .where(eq(purchaseItems.purchaseOrderId, poId));
        const itemMap = new Map(pItems.map((i) => [i.id, i]));

        let receivedAmountTotal = 0;
        for (const rec of parsed.data.items) {
          const line = itemMap.get(rec.purchaseItemId);
          if (!line) continue;
          const remaining = Number(line.orderedQty) - Number(line.receivedQty);
          if (remaining <= 0) {
            throw new Error(`Item #${line.id} has already been fully received.`);
          }
          const qtyToAdd = Math.min(remaining, rec.receiveQty);
          const nextRec = Number(line.receivedQty) + qtyToAdd;

          await tx
            .update(purchaseItems)
            .set({ receivedQty: nextRec.toFixed(4) })
            .where(eq(purchaseItems.id, line.id));

          // Increase stock balance & record stock movement
          const balRows = await tx
            .select()
            .from(stockBalances)
            .where(
              and(
                eq(stockBalances.branchId, po.branchId),
                eq(stockBalances.inventoryItemId, line.inventoryItemId)
              )
            )
            .limit(1);
          const nextStock = Number(balRows[0]?.quantity ?? 0) + qtyToAdd;

          await tx
            .insert(stockBalances)
            .values({
              restaurantId,
              branchId: po.branchId,
              inventoryItemId: line.inventoryItemId,
              quantity: nextStock.toFixed(4),
            })
            .onConflictDoUpdate({
              target: [stockBalances.branchId, stockBalances.inventoryItemId],
              set: { quantity: nextStock.toFixed(4), updatedAt: new Date() },
            });

          await tx
            .update(inventoryItems)
            .set({ costPerUnit: line.unitCost })
            .where(eq(inventoryItems.id, line.inventoryItemId));

          await tx.insert(stockMovements).values({
            restaurantId,
            branchId: po.branchId,
            inventoryItemId: line.inventoryItemId,
            movementType: 'purchase_receipt',
            quantityDelta: qtyToAdd.toFixed(4),
            balanceAfter: nextStock.toFixed(4),
            unitCost: line.unitCost,
            referenceType: 'purchase_order',
            referenceId: po.id,
            reason: `Goods received for ${po.poNumber}`,
            actorUserId: req.authUser!.id,
          });

          receivedAmountTotal += qtyToAdd * Number(line.unitCost);
        }

        // Add received payable amount to supplier outstanding balance
        if (receivedAmountTotal > 0) {
          await tx
            .update(suppliers)
            .set({
              outstandingBalance: sql`${suppliers.outstandingBalance} + ${roundMoney(receivedAmountTotal).toFixed(2)}::numeric`,
            })
            .where(eq(suppliers.id, po.supplierId));
        }

        // Check if all items are fully received
        const refreshedItems = await tx
          .select()
          .from(purchaseItems)
          .where(eq(purchaseItems.purchaseOrderId, poId));
        const allReceived = refreshedItems.every(
          (i) => Number(i.receivedQty) >= Number(i.orderedQty)
        );
        const nextStatus = allReceived ? 'received' : 'partial_received';

        const [savedPo] = await tx
          .update(purchaseOrders)
          .set({ status: nextStatus })
          .where(eq(purchaseOrders.id, poId))
          .returning();

        return savedPo;
      });

      res.json({ purchaseOrder: updatedPo });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Goods receipt failed' });
    }
  }
);

router.post(
  '/suppliers/:supplierId/pay',
  requireTenantAccess({ permission: 'suppliers:manage', service: 'suppliers' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const supplierId = Number(req.params['supplierId']);
    const parsed = z
      .object({
        amount: z.number().positive(),
        method: z.string().max(40).default('bank_transfer'),
        reference: z.string().max(100).optional().default(''),
      })
      .safeParse(req.body);
    if (!Number.isInteger(supplierId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid supplier payment' });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.insert(supplierPayments).values({
        restaurantId,
        supplierId,
        amount: parsed.data.amount.toFixed(2),
        method: parsed.data.method,
        reference: parsed.data.reference,
        recordedByUserId: req.authUser!.id,
      });

      await tx
        .update(suppliers)
        .set({
          outstandingBalance: sql`GREATEST(0, ${suppliers.outstandingBalance} - ${parsed.data.amount.toFixed(2)}::numeric)`,
        })
        .where(and(eq(suppliers.id, supplierId), eq(suppliers.restaurantId, restaurantId)));
    });

    res.status(201).json({ ok: true });
  }
);

// ============================================================================
// EXPENSES
// ============================================================================

router.get('/expenses', requireTenantAccess({ service: 'expenses' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const cats = await db
    .select()
    .from(expenseCategories)
    .where(eq(expenseCategories.restaurantId, restaurantId));

  const rows = await db
    .select({
      expense: expenses,
      categoryName: expenseCategories.name,
      branchName: branches.name,
      recordedByName: users.fullName,
    })
    .from(expenses)
    .innerJoin(expenseCategories, eq(expenses.categoryId, expenseCategories.id))
    .innerJoin(branches, eq(expenses.branchId, branches.id))
    .leftJoin(users, eq(expenses.recordedByUserId, users.id))
    .where(eq(expenses.restaurantId, restaurantId))
    .orderBy(desc(expenses.expenseDate));

  res.json({ categories: cats, expenses: rows });
});

router.post(
  '/expenses',
  requireTenantAccess({ permission: 'expenses:manage', service: 'expenses' }),
  async (req: AuthRequest, res) => {
    const restaurantId = req.tenant!.restaurant.id;
    const parsed = z
      .object({
        branchId: z.number().int().positive(),
        categoryId: z.number().int().positive(),
        amount: z.number().positive(),
        expenseDate: z.string().optional(),
        description: z.string().min(2).max(300),
        paymentMethod: z.enum(['cash', 'card', 'bank_transfer', 'digital']).default('cash'),
        receiptFileUrl: z.string().max(500).optional().default(''),
        registerSessionId: z.number().int().positive().nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid expense payload' });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const [exp] = await tx
        .insert(expenses)
        .values({
          restaurantId,
          branchId: parsed.data.branchId,
          categoryId: parsed.data.categoryId,
          registerSessionId: parsed.data.registerSessionId ?? null,
          amount: parsed.data.amount.toFixed(2),
          expenseDate: parsed.data.expenseDate ? new Date(parsed.data.expenseDate) : new Date(),
          description: parsed.data.description,
          paymentMethod: parsed.data.paymentMethod,
          receiptFileUrl: parsed.data.receiptFileUrl,
          approvalStatus: 'approved',
          recordedByUserId: req.authUser!.id,
          approvedByUserId: req.authUser!.id,
        })
        .returning();

      if (parsed.data.paymentMethod === 'cash' && parsed.data.registerSessionId) {
        const regRows = await tx
          .select()
          .from(registerSessions)
          .where(eq(registerSessions.id, parsed.data.registerSessionId))
          .limit(1);
        if (regRows[0] && regRows[0].status === 'open') {
          const nextCashExp = roundMoney(Number(regRows[0].cashExpensesTotal) + parsed.data.amount);
          const nextExpected = roundMoney(
            Number(regRows[0].openingCash) +
              Number(regRows[0].cashSalesTotal) -
              nextCashExp -
              Number(regRows[0].cashRefundsTotal)
          );
          await tx
            .update(registerSessions)
            .set({ cashExpensesTotal: nextCashExp.toFixed(2), expectedBalance: nextExpected.toFixed(2) })
            .where(eq(registerSessions.id, regRows[0].id));
        }
      }
      return exp;
    });

    await writeAuditLog({
      actorUserId: req.authUser!.id,
      restaurantId,
      branchId: parsed.data.branchId,
      action: 'expense.recorded',
      entityType: 'expense',
      entityId: created.id,
      metadata: { amount: parsed.data.amount, description: parsed.data.description },
    });

    res.status(201).json({ expense: created });
  }
);

// ============================================================================
// FINANCIAL REPORTING
// ============================================================================

router.get('/reports/financial', requireTenantAccess({ permission: 'reports:view', service: 'reports' }), async (req: AuthRequest, res) => {
  const restaurantId = req.tenant!.restaurant.id;
  const branchId = Number(req.query['branchId']);
  const fromStr = String(req.query['from'] || '');
  const toStr = String(req.query['to'] || '');

  const fromDate = fromStr ? new Date(fromStr) : new Date(Date.now() - 30 * 86400_000);
  const toDate = toStr ? new Date(toStr) : new Date();

  const ordConds = [
    eq(orders.restaurantId, restaurantId),
    gte(orders.createdAt, fromDate),
    lte(orders.createdAt, toDate),
  ];
  if (branchId > 0) ordConds.push(eq(orders.branchId, branchId));

  const ordRows = await db.select().from(orders).where(and(...ordConds));
  const validOrders = ordRows.filter((o) => o.status !== 'cancelled');

  const grossSales = validOrders.reduce(
    (a, o) => a + Number(o.subtotal) + Number(o.serviceChargeAmount) + Number(o.deliveryFee),
    0
  );
  const discounts = validOrders.reduce((a, o) => a + Number(o.discountAmount), 0);
  const taxCollected = validOrders.reduce((a, o) => a + Number(o.taxAmount), 0);

  const refundRows = await db
    .select()
    .from(orderRefunds)
    .where(and(eq(orderRefunds.restaurantId, restaurantId), gte(orderRefunds.createdAt, fromDate), lte(orderRefunds.createdAt, toDate)));
  const refunds = refundRows.reduce((a, r) => a + Number(r.amount), 0);

  const expConds = [
    eq(expenses.restaurantId, restaurantId),
    gte(expenses.expenseDate, fromDate),
    lte(expenses.expenseDate, toDate),
  ];
  if (branchId > 0) expConds.push(eq(expenses.branchId, branchId));
  const expRows = await db.select().from(expenses).where(and(...expConds));
  const operatingExpenses = expRows
    .filter((e) => e.approvalStatus === 'approved')
    .reduce((a, e) => a + Number(e.amount), 0);

  const itemRows = await db
    .select({
      item: orderItems,
      orderStatus: orders.status,
      orderCreated: orders.createdAt,
      branchId: orders.branchId,
      createdByUserId: orders.createdByUserId,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orderItems.orderId, orders.id))
    .where(and(...ordConds));

  const cogs = itemRows
    .filter((r) => r.orderStatus !== 'cancelled')
    .reduce((a, r) => a + Number(r.item.recipeCostSnapshot) * r.item.quantity, 0);

  const summary = calculateFinancialSummary({
    grossSales,
    discounts,
    taxCollected,
    refunds,
    cogs,
    operatingExpenses,
    taxInclusive: req.tenant!.restaurant.taxInclusive,
  });

  // Payment breakdown (cash flow)
  const payRows = await db
    .select()
    .from(orderPayments)
    .where(and(eq(orderPayments.restaurantId, restaurantId), gte(orderPayments.paidAt, fromDate), lte(orderPayments.paidAt, toDate)));
  const paymentMethods: Record<string, number> = {};
  for (const p of payRows) {
    if (p.status !== 'completed') continue;
    paymentMethods[p.method] = roundMoney((paymentMethods[p.method] ?? 0) + Number(p.amount));
  }

  // Product performance
  const prodMap = new Map<string, { name: string; qty: number; revenue: number; cogs: number }>();
  for (const r of itemRows) {
    if (r.orderStatus === 'cancelled') continue;
    const cur = prodMap.get(r.item.productNameSnapshot) ?? {
      name: r.item.productNameSnapshot,
      qty: 0,
      revenue: 0,
      cogs: 0,
    };
    cur.qty += r.item.quantity;
    cur.revenue = roundMoney(cur.revenue + Number(r.item.lineTotal));
    cur.cogs = roundMoney(cur.cogs + Number(r.item.recipeCostSnapshot) * r.item.quantity);
    prodMap.set(r.item.productNameSnapshot, cur);
  }

  // Branch & Employee breakdown
  const branchList = await db.select().from(branches).where(eq(branches.restaurantId, restaurantId));
  const branchPerformance = branchList.map((b) => {
    const bOrds = validOrders.filter((o) => o.branchId === b.id);
    return {
      branchId: b.id,
      branchName: b.name,
      orderCount: bOrds.length,
      sales: roundMoney(bOrds.reduce((a, o) => a + Number(o.totalAmount), 0)),
    };
  });

  res.json({
    summary,
    paymentMethods: Object.entries(paymentMethods).map(([method, amount]) => ({ method, amount })),
    productPerformance: Array.from(prodMap.values()).sort((a, b) => b.revenue - a.revenue),
    branchPerformance,
    orderCount: validOrders.length,
  });
});

export default router;
