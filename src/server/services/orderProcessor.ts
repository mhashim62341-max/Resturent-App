import crypto from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  coupons,
  customers,
  deliveries,
  deliveryZones,
  diningTables,
  inventoryItems,
  kitchenStatusHistory,
  loyaltyAccounts,
  loyaltyTransactions,
  menuProducts,
  notifications,
  orderItems,
  orderPayments,
  orders,
  productAddons,
  productVariations,
  recipeIngredients,
  recipes,
  registerSessions,
  restaurants,
  stockBalances,
  stockMovements,
} from '../../db/schema.ts';
import { calculatePosTotals, roundMoney } from '../constants.ts';
import { broadcastOrderTracking, broadcastToRestaurant } from '../realtime.ts';

export interface CreateOrderLineInput {
  productId: number;
  quantity: number;
  variationId?: number | null;
  addonIds?: number[];
  notes?: string;
}

export interface CreateOrderParams {
  restaurantId: number;
  branchId: number;
  tableId?: number | null;
  customerId?: number | null;
  customerInfo?: {
    name: string;
    phone: string;
    email?: string;
    address?: string;
  };
  orderType: 'dine_in' | 'takeaway' | 'delivery' | 'qr' | 'online';
  lines: CreateOrderLineInput[];
  couponCode?: string | null;
  manualDiscount?: number;
  deliveryZoneId?: number | null;
  deliveryAddress?: string;
  deliveryInstructions?: string;
  notes?: string;
  createdByUserId?: number | null;
  registerSessionId?: number | null;
  payment?: {
    amount: number;
    method: 'cash' | 'card' | 'bank_transfer' | 'digital' | 'split';
    reference?: string;
    idempotencyKey?: string;
  } | null;
  initialStatus?: 'pending' | 'confirmed';
}

export async function deductRecipeInventoryForOrder(
  tx: typeof db,
  params: {
    restaurantId: number;
    branchId: number;
    orderId: number;
    actorUserId?: number | null;
    triggerEvent: 'confirmed' | 'completed';
  }
) {
  const orderRows = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, params.orderId), eq(orders.restaurantId, params.restaurantId)))
    .limit(1);
  const order = orderRows[0];
  if (!order || order.inventoryDeducted) return;

  const items = await tx
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, params.orderId));

  const productIds = items.map((i) => i.productId).filter((id): id is number => id != null);
  if (productIds.length === 0) return;

  const prods = await tx
    .select()
    .from(menuProducts)
    .where(and(eq(menuProducts.restaurantId, params.restaurantId), inArray(menuProducts.id, productIds)));

  const prodMap = new Map(prods.map((p) => [p.id, p]));
  const recipeRows = await tx
    .select()
    .from(recipes)
    .where(and(eq(recipes.restaurantId, params.restaurantId), inArray(recipes.productId, productIds)));
  const recipeByProd = new Map(recipeRows.map((r) => [r.productId, r]));

  let deductedAny = false;
  for (const item of items) {
    if (!item.productId) continue;
    const prod = prodMap.get(item.productId);
    if (!prod) continue;
    // Deduct if product triggers on this event, or if order completed & hadn't deducted yet
    if (prod.deductInventoryOn !== params.triggerEvent && params.triggerEvent !== 'completed') {
      continue;
    }
    const recipe = recipeByProd.get(item.productId);
    if (!recipe) continue;

    const ingredients = await tx
      .select({
        ing: recipeIngredients,
        inv: inventoryItems,
      })
      .from(recipeIngredients)
      .innerJoin(inventoryItems, eq(recipeIngredients.inventoryItemId, inventoryItems.id))
      .where(eq(recipeIngredients.recipeId, recipe.id));

    for (const row of ingredients) {
      const yieldDiv = Math.max(0.01, Number(recipe.yieldServings));
      const deductQty = (Number(row.ing.quantity) / yieldDiv) * item.quantity;
      if (deductQty <= 0) continue;

      const balRows = await tx
        .select()
        .from(stockBalances)
        .where(
          and(
            eq(stockBalances.branchId, params.branchId),
            eq(stockBalances.inventoryItemId, row.inv.id)
          )
        )
        .limit(1);

      const currentQty = Number(balRows[0]?.quantity ?? 0);
      const nextQty = Math.max(0, currentQty - deductQty);

      await tx
        .insert(stockBalances)
        .values({
          restaurantId: params.restaurantId,
          branchId: params.branchId,
          inventoryItemId: row.inv.id,
          quantity: nextQty.toFixed(4),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [stockBalances.branchId, stockBalances.inventoryItemId],
          set: { quantity: nextQty.toFixed(4), updatedAt: new Date() },
        });

      await tx.insert(stockMovements).values({
        restaurantId: params.restaurantId,
        branchId: params.branchId,
        inventoryItemId: row.inv.id,
        movementType: 'sale_deduction',
        quantityDelta: (-deductQty).toFixed(4),
        balanceAfter: nextQty.toFixed(4),
        unitCost: row.inv.costPerUnit,
        referenceType: 'order',
        referenceId: order.id,
        reason: `Order ${order.orderNumber} (${item.productNameSnapshot} x${item.quantity})`,
        actorUserId: params.actorUserId ?? null,
      });

      if (nextQty <= Number(row.inv.minStockLevel)) {
        await tx.insert(notifications).values({
          restaurantId: params.restaurantId,
          type: 'low_stock',
          title: `Low stock: ${row.inv.name}`,
          message: `Remaining balance is ${nextQty.toFixed(2)} ${row.inv.unit} (minimum ${row.inv.minStockLevel}).`,
          linkPath: '/app/inventory',
        });
      }
      deductedAny = true;
    }
  }

  if (deductedAny) {
    await tx
      .update(orders)
      .set({ inventoryDeducted: true })
      .where(eq(orders.id, order.id));
  }
}

export async function createTransactionalOrder(params: CreateOrderParams) {
  if (!params.lines.length) {
    throw new Error('Order must include at least one item.');
  }

  const created = await db.transaction(async (tx) => {
    const restRows = await tx
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, params.restaurantId))
      .limit(1);
    const restaurant = restRows[0];
    if (!restaurant) throw new Error('Restaurant not found');

    // Load products, variations, addons, and recipes inside tenant scope
    const productIds = Array.from(new Set(params.lines.map((l) => l.productId)));
    const prodRows = await tx
      .select()
      .from(menuProducts)
      .where(and(eq(menuProducts.restaurantId, params.restaurantId), inArray(menuProducts.id, productIds)));
    const prodMap = new Map(prodRows.map((p) => [p.id, p]));

    const varRows = await tx
      .select()
      .from(productVariations)
      .where(and(eq(productVariations.restaurantId, params.restaurantId), inArray(productVariations.productId, productIds)));
    const varMap = new Map(varRows.map((v) => [v.id, v]));

    const addonRows = await tx
      .select()
      .from(productAddons)
      .where(and(eq(productAddons.restaurantId, params.restaurantId), inArray(productAddons.productId, productIds)));
    const addonMap = new Map(addonRows.map((a) => [a.id, a]));

    // Precompute unit recipe cost per product for accurate COGS snapshot
    const recipeRows = await tx
      .select()
      .from(recipes)
      .where(and(eq(recipes.restaurantId, params.restaurantId), inArray(recipes.productId, productIds)));
    const recipeCostMap = new Map<number, number>();
    for (const rec of recipeRows) {
      const ings = await tx
        .select({ ing: recipeIngredients, inv: inventoryItems })
        .from(recipeIngredients)
        .innerJoin(inventoryItems, eq(recipeIngredients.inventoryItemId, inventoryItems.id))
        .where(eq(recipeIngredients.recipeId, rec.id));
      const totalBatchCost = ings.reduce(
        (sum, r) => sum + Number(r.ing.quantity) * Number(r.inv.costPerUnit),
        0
      );
      recipeCostMap.set(rec.productId, roundMoney(totalBatchCost / Math.max(0.01, Number(rec.yieldServings))));
    }

    const builtLines: Array<{
      productId: number;
      productNameSnapshot: string;
      unitPriceSnapshot: number;
      quantity: number;
      variationSnapshot: { name: string; priceDelta: number } | null;
      addonsSnapshot: Array<{ name: string; price: number }>;
      lineTotal: number;
      notes: string;
      recipeCostSnapshot: number;
    }> = [];

    for (const line of params.lines) {
      const prod = prodMap.get(line.productId);
      if (!prod) throw new Error(`Product #${line.productId} not found in this restaurant`);
      if (!prod.isAvailable) throw new Error(`${prod.name} is currently out of stock`);

      const baseUnitPrice = prod.promoPrice != null ? Number(prod.promoPrice) : Number(prod.price);
      let variationSnapshot: { name: string; priceDelta: number } | null = null;
      let variationDelta = 0;
      if (line.variationId) {
        const v = varMap.get(line.variationId);
        if (v && v.productId === prod.id) {
          variationDelta = Number(v.priceDelta);
          variationSnapshot = { name: v.name, priceDelta: variationDelta };
        }
      }

      const addonsSnapshot: Array<{ name: string; price: number }> = [];
      let addonsTotal = 0;
      for (const aId of line.addonIds ?? []) {
        const a = addonMap.get(aId);
        if (a && a.productId === prod.id) {
          const p = Number(a.price);
          addonsTotal += p;
          addonsSnapshot.push({ name: a.name, price: p });
        }
      }

      const qty = Math.max(1, Math.floor(line.quantity));
      const lineTotal = roundMoney((baseUnitPrice + variationDelta + addonsTotal) * qty);
      builtLines.push({
        productId: prod.id,
        productNameSnapshot: prod.name,
        unitPriceSnapshot: baseUnitPrice,
        quantity: qty,
        variationSnapshot,
        addonsSnapshot,
        lineTotal,
        notes: line.notes ?? '',
        recipeCostSnapshot: recipeCostMap.get(prod.id) ?? 0,
      });
    }

    // Resolve or create customer if info provided
    let customerId = params.customerId ?? null;
    if (!customerId && params.customerInfo?.name) {
      const [cust] = await tx
        .insert(customers)
        .values({
          restaurantId: params.restaurantId,
          name: params.customerInfo.name.trim(),
          phone: params.customerInfo.phone?.trim() ?? '',
          email: params.customerInfo.email?.trim() ?? '',
          address: params.customerInfo.address?.trim() ?? '',
        })
        .returning();
      customerId = cust.id;
    }

    // Calculate raw subtotal first to validate coupon
    const preSubtotal = roundMoney(builtLines.reduce((acc, l) => acc + l.lineTotal, 0));
    let discountAmount = Math.max(0, params.manualDiscount ?? 0);
    let appliedCouponCode: string | null = null;

    if (params.couponCode) {
      const code = params.couponCode.trim().toUpperCase();
      const couponRows = await tx
        .select()
        .from(coupons)
        .where(and(eq(coupons.restaurantId, params.restaurantId), eq(coupons.code, code), eq(coupons.isActive, true)))
        .limit(1);
      const coupon = couponRows[0];
      if (!coupon) throw new Error(`Coupon '${code}' is invalid or inactive`);
      const now = new Date();
      if (coupon.validFrom && coupon.validFrom > now) throw new Error('Coupon is not active yet');
      if (coupon.validUntil && coupon.validUntil < now) throw new Error('Coupon has expired');
      if (coupon.maxUses != null && coupon.usedCount >= coupon.maxUses) throw new Error('Coupon usage limit reached');
      if (coupon.branchId && coupon.branchId !== params.branchId) {
        throw new Error('Coupon is not valid at this branch');
      }
      if (preSubtotal < Number(coupon.minOrderAmount)) {
        throw new Error(`Minimum order of ${coupon.minOrderAmount} required for coupon ${code}`);
      }

      const couponDiscount =
        coupon.discountType === 'percentage'
          ? roundMoney(preSubtotal * (Number(coupon.discountValue) / 100))
          : roundMoney(Number(coupon.discountValue));
      discountAmount = roundMoney(discountAmount + couponDiscount);
      appliedCouponCode = code;

      await tx
        .update(coupons)
        .set({ usedCount: sql`${coupons.usedCount} + 1` })
        .where(eq(coupons.id, coupon.id));
    }

    // Delivery fee lookup
    let deliveryFee = 0;
    let estimatedMinutes = 40;
    if (params.orderType === 'delivery' && params.deliveryZoneId) {
      const zoneRows = await tx
        .select()
        .from(deliveryZones)
        .where(and(eq(deliveryZones.id, params.deliveryZoneId), eq(deliveryZones.restaurantId, params.restaurantId)))
        .limit(1);
      if (zoneRows[0]) {
        if (preSubtotal < Number(zoneRows[0].minOrderAmount)) {
          throw new Error(`Minimum order for ${zoneRows[0].name} is ${zoneRows[0].minOrderAmount}`);
        }
        deliveryFee = Number(zoneRows[0].fee);
        estimatedMinutes = zoneRows[0].estimatedMinutes;
      }
    }

    const totals = calculatePosTotals({
      lines: builtLines.map((l) => ({
        unitPrice: l.unitPriceSnapshot,
        variationDelta: l.variationSnapshot?.priceDelta ?? 0,
        addonsTotal: l.addonsSnapshot.reduce((a, b) => a + b.price, 0),
        quantity: l.quantity,
      })),
      discountAmount,
      taxRatePercent: Number(restaurant.taxRate),
      serviceChargePercent:
        params.orderType === 'dine_in' || params.orderType === 'qr'
          ? Number(restaurant.serviceChargeRate)
          : 0,
      taxInclusive: restaurant.taxInclusive,
      deliveryFee,
    });

    const initialStatus = params.initialStatus ?? (params.orderType === 'qr' || params.orderType === 'online' ? 'pending' : 'confirmed');
    const orderNumber = `ORD-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
    const publicTrackingToken = `trk_${crypto.randomBytes(14).toString('hex')}`;

    const initialPaid = params.payment ? roundMoney(Math.min(totals.totalAmount, params.payment.amount)) : 0;
    const paymentStatus =
      initialPaid <= 0 ? 'unpaid' : initialPaid >= totals.totalAmount ? 'paid' : 'partial';

    const [createdOrder] = await tx
      .insert(orders)
      .values({
        restaurantId: params.restaurantId,
        branchId: params.branchId,
        tableId: params.tableId ?? null,
        customerId,
        orderNumber,
        orderType: params.orderType,
        status: initialStatus,
        paymentStatus,
        subtotal: totals.subtotal.toFixed(2),
        discountAmount: totals.discountAmount.toFixed(2),
        couponCode: appliedCouponCode,
        taxAmount: totals.taxAmount.toFixed(2),
        serviceChargeAmount: totals.serviceChargeAmount.toFixed(2),
        deliveryFee: totals.deliveryFee.toFixed(2),
        totalAmount: totals.totalAmount.toFixed(2),
        paidAmount: initialPaid.toFixed(2),
        notes: params.notes ?? '',
        publicTrackingToken,
        createdByUserId: params.createdByUserId ?? null,
        registerSessionId: params.registerSessionId ?? null,
      })
      .returning();

    await tx.insert(orderItems).values(
      builtLines.map((l) => ({
        restaurantId: params.restaurantId,
        orderId: createdOrder.id,
        productId: l.productId,
        productNameSnapshot: l.productNameSnapshot,
        unitPriceSnapshot: l.unitPriceSnapshot.toFixed(2),
        quantity: l.quantity,
        variationSnapshotJson: l.variationSnapshot,
        addonsSnapshotJson: l.addonsSnapshot,
        lineTotal: l.lineTotal.toFixed(2),
        notes: l.notes,
        recipeCostSnapshot: l.recipeCostSnapshot.toFixed(2),
      }))
    );

    await tx.insert(kitchenStatusHistory).values({
      restaurantId: params.restaurantId,
      orderId: createdOrder.id,
      fromStatus: '',
      toStatus: initialStatus,
      changedByUserId: params.createdByUserId ?? null,
      note: `Order created (${params.orderType})`,
    });

    if (params.tableId) {
      await tx
        .update(diningTables)
        .set({ status: 'occupied' })
        .where(and(eq(diningTables.id, params.tableId), eq(diningTables.restaurantId, params.restaurantId)));
    }

    if (params.orderType === 'delivery') {
      await tx.insert(deliveries).values({
        restaurantId: params.restaurantId,
        branchId: params.branchId,
        orderId: createdOrder.id,
        zoneId: params.deliveryZoneId ?? null,
        customerAddress: params.deliveryAddress || params.customerInfo?.address || 'Address pending',
        deliveryInstructions: params.deliveryInstructions ?? '',
        estimatedMinutes,
        status: 'pending',
      });
    }

    if (params.payment && initialPaid > 0) {
      await tx.insert(orderPayments).values({
        restaurantId: params.restaurantId,
        branchId: params.branchId,
        orderId: createdOrder.id,
        registerSessionId: params.registerSessionId ?? null,
        amount: initialPaid.toFixed(2),
        method: params.payment.method,
        reference: params.payment.reference ?? '',
        idempotencyKey: params.payment.idempotencyKey ?? null,
        status: 'completed',
        recordedByUserId: params.createdByUserId ?? null,
      });

      if (params.payment.method === 'cash' && params.registerSessionId) {
        const regRows = await tx
          .select()
          .from(registerSessions)
          .where(eq(registerSessions.id, params.registerSessionId))
          .limit(1);
        if (regRows[0] && regRows[0].status === 'open') {
          const nextCashSales = roundMoney(Number(regRows[0].cashSalesTotal) + initialPaid);
          const nextExpected = roundMoney(
            Number(regRows[0].openingCash) +
              nextCashSales -
              Number(regRows[0].cashExpensesTotal) -
              Number(regRows[0].cashRefundsTotal)
          );
          await tx
            .update(registerSessions)
            .set({
              cashSalesTotal: nextCashSales.toFixed(2),
              expectedBalance: nextExpected.toFixed(2),
            })
            .where(eq(registerSessions.id, regRows[0].id));
        }
      }
    }

    if (customerId) {
      await tx
        .update(customers)
        .set({
          totalSpent: sql`${customers.totalSpent} + ${totals.totalAmount.toFixed(2)}::numeric`,
          orderCount: sql`${customers.orderCount} + 1`,
          lastOrderAt: new Date(),
        })
        .where(eq(customers.id, customerId));

      if (restaurant.loyaltyEnabled) {
        const pts = Math.floor(totals.totalAmount * Number(restaurant.loyaltyPointsPerCurrencyUnit));
        if (pts > 0) {
          const [acc] = await tx
            .insert(loyaltyAccounts)
            .values({
              restaurantId: params.restaurantId,
              customerId,
              pointsBalance: pts,
              lifetimePoints: pts,
              tier: pts >= 500 ? 'Gold' : 'Member',
            })
            .onConflictDoUpdate({
              target: [loyaltyAccounts.restaurantId, loyaltyAccounts.customerId],
              set: {
                pointsBalance: sql`${loyaltyAccounts.pointsBalance} + ${pts}`,
                lifetimePoints: sql`${loyaltyAccounts.lifetimePoints} + ${pts}`,
                updatedAt: new Date(),
              },
            })
            .returning();

          await tx.insert(loyaltyTransactions).values({
            restaurantId: params.restaurantId,
            accountId: acc.id,
            orderId: createdOrder.id,
            pointsDelta: pts,
            type: 'earn',
            description: `Earned on order ${orderNumber}`,
          });
        }
      }
    }

    if (initialStatus === 'confirmed') {
      await deductRecipeInventoryForOrder(tx as unknown as typeof db, {
        restaurantId: params.restaurantId,
        branchId: params.branchId,
        orderId: createdOrder.id,
        actorUserId: params.createdByUserId,
        triggerEvent: 'confirmed',
      });
    }

    await tx.insert(notifications).values({
      restaurantId: params.restaurantId,
      type: 'order',
      title: `New ${params.orderType.toUpperCase()} Order ${orderNumber}`,
      message: `Total ${restaurant.currency} ${totals.totalAmount.toFixed(2)}`,
      linkPath: '/app/orders',
    });

    return { order: createdOrder, items: builtLines, totals };
  });

  broadcastToRestaurant(params.restaurantId, 'order:created', created.order);
  broadcastOrderTracking(created.order.publicTrackingToken, {
    status: created.order.status,
    orderNumber: created.order.orderNumber,
  });

  return created;
}
