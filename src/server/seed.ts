import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  branches,
  cashRegisters,
  coupons,
  customers,
  deliveries,
  deliveryZones,
  diningTables,
  expenseCategories,
  expenses,
  inventoryItems,
  invoices,
  kitchenStatusHistory,
  loyaltyAccounts,
  loyaltyTransactions,
  menuCategories,
  menuProducts,
  orderItems,
  orderPayments,
  orders,
  platformSettings,
  productAddons,
  productVariations,
  purchaseItems,
  purchaseOrders,
  qrTokens,
  recipeIngredients,
  recipes,
  registerSessions,
  reservations,
  restaurantMemberships,
  restaurants,
  roles,
  stockBalances,
  stockMovements,
  subscriptionPayments,
  subscriptionPlans,
  subscriptions,
  suppliers,
  supportMessages,
  supportTickets,
  users,
} from '../db/schema.ts';
import { ALL_SERVICES } from './constants.ts';
import { hashPassword } from './security.ts';
import { provisionRestaurantDefaults } from './tenantProvisioner.ts';

export async function ensurePlatformDefaults() {
  const existingSettings = await db.select().from(platformSettings).limit(1);
  if (existingSettings.length === 0) {
    await db.insert(platformSettings).values({
      platformName: 'RestoForge',
      defaultCurrency: 'PKR',
      defaultTimezone: 'Asia/Karachi',
      supportEmail: 'support@restoforge.app',
      supportPhone: '+92 300 0000000',
      defaultTrialDays: 14,
      maintenanceMode: false,
    });
  }

  const allKeys = ALL_SERVICES.map((s) => s.key);
  const plans = [
    {
      code: 'starter',
      name: 'Starter',
      description: 'Single-branch cafés and quick-service counters getting started.',
      monthlyPrice: '4900.00',
      annualPrice: '49000.00',
      trialDays: 14,
      maxBranches: 1,
      maxStaff: 6,
      storageLimitMb: 500,
      enabledServicesJson: ['pos', 'orders', 'tables', 'menu', 'customers', 'expenses', 'reports', 'public_website'],
      isActive: true,
    },
    {
      code: 'basic',
      name: 'Basic',
      description: 'Growing dining rooms adding Kitchen Display and table QR ordering.',
      monthlyPrice: '9900.00',
      annualPrice: '99000.00',
      trialDays: 14,
      maxBranches: 2,
      maxStaff: 15,
      storageLimitMb: 2048,
      enabledServicesJson: [
        'pos', 'kds', 'orders', 'tables', 'qr_ordering', 'reservations',
        'menu', 'customers', 'expenses', 'reports', 'public_website', 'branches', 'staff',
      ],
      isActive: true,
    },
    {
      code: 'professional',
      name: 'Professional',
      description: 'Multi-branch restaurants running recipes, inventory costing, and delivery.',
      monthlyPrice: '18900.00',
      annualPrice: '189000.00',
      trialDays: 14,
      maxBranches: 5,
      maxStaff: 50,
      storageLimitMb: 10240,
      enabledServicesJson: allKeys,
      isActive: true,
    },
    {
      code: 'enterprise',
      name: 'Enterprise',
      description: 'Unlimited-scale hospitality groups with custom domains and priority support.',
      monthlyPrice: '34900.00',
      annualPrice: '349000.00',
      trialDays: 30,
      maxBranches: 50,
      maxStaff: 500,
      storageLimitMb: 51200,
      enabledServicesJson: allKeys,
      isActive: true,
    },
  ];

  for (const plan of plans) {
    await db
      .insert(subscriptionPlans)
      .values(plan)
      .onConflictDoNothing({ target: subscriptionPlans.code });
  }
}

export async function seedDemoWorkspace(options?: { reset?: boolean }) {
  await ensurePlatformDefaults();

  if (options?.reset) {
    // Strictly delete ONLY demo-marked records; never touch production rows
    await db.delete(restaurants).where(eq(restaurants.isDemo, true));
    await db.delete(users).where(eq(users.isDemo, true));
  }

  const existingDemo = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.isDemo, true))
    .limit(1);

  if (existingDemo.length > 0) {
    return { seeded: false, message: 'Demo workspace already present' };
  }

  const demoPasswordHash = hashPassword('DemoPass123!');

  // Demo Users
  const [demoSuperAdmin] = await db
    .insert(users)
    .values({
      email: 'superadmin@restoforge.demo',
      fullName: 'Ayesha Siddiqui (Demo Platform Admin)',
      phone: '+92 300 1110001',
      passwordHash: demoPasswordHash,
      platformRole: 'super_admin',
      status: 'active',
      emailVerified: true,
      isDemo: true,
    })
    .onConflictDoUpdate({
      target: users.email,
      set: { isDemo: true, status: 'active', platformRole: 'super_admin' },
    })
    .returning();

  const [demoOwner1] = await db
    .insert(users)
    .values({
      email: 'owner@saffronhearth.demo',
      fullName: 'Tariq Mahmood',
      phone: '+92 321 5550101',
      passwordHash: demoPasswordHash,
      platformRole: 'user',
      status: 'active',
      emailVerified: true,
      isDemo: true,
    })
    .onConflictDoUpdate({
      target: users.email,
      set: { isDemo: true, status: 'active' },
    })
    .returning();

  const [demoManager1] = await db
    .insert(users)
    .values({
      email: 'manager@saffronhearth.demo',
      fullName: 'Zainab Raza',
      phone: '+92 321 5550102',
      passwordHash: demoPasswordHash,
      platformRole: 'user',
      status: 'active',
      emailVerified: true,
      isDemo: true,
    })
    .onConflictDoUpdate({
      target: users.email,
      set: { isDemo: true, status: 'active' },
    })
    .returning();

  const [demoStaff1] = await db
    .insert(users)
    .values({
      email: 'staff@saffronhearth.demo',
      fullName: 'Bilal Ahmed',
      phone: '+92 321 5550103',
      passwordHash: demoPasswordHash,
      platformRole: 'user',
      status: 'active',
      emailVerified: true,
      isDemo: true,
    })
    .onConflictDoUpdate({
      target: users.email,
      set: { isDemo: true, status: 'active' },
    })
    .returning();

  const [demoOwner2] = await db
    .insert(users)
    .values({
      email: 'owner@lahoreterrace.demo',
      fullName: 'Hassan Qureshi',
      phone: '+92 333 4440201',
      passwordHash: demoPasswordHash,
      platformRole: 'user',
      status: 'active',
      emailVerified: true,
      isDemo: true,
    })
    .onConflictDoUpdate({
      target: users.email,
      set: { isDemo: true, status: 'active' },
    })
    .returning();

  const proPlanRows = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, 'professional'))
    .limit(1);
  const basicPlanRows = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, 'basic'))
    .limit(1);

  const proPlan = proPlanRows[0];
  const basicPlan = basicPlanRows[0];

  // Restaurant 1: Saffron & Hearth (Multi-branch flagship demo)
  const [r1] = await db
    .insert(restaurants)
    .values({
      name: 'Saffron & Hearth',
      slug: 'saffron-hearth',
      ownerUserId: demoOwner1.id,
      email: 'hello@saffronhearth.demo',
      phone: '+92 21 3583 4100',
      address: 'Plot 14-C, Bukhari Commercial Lane 6, DHA Phase 6, Karachi',
      coverUrl: '/src/assets/images/hero_restaurant_cover_1797438842697.jpg',
      aboutText:
        'Contemporary wood-fired grill & heritage South Asian kitchen crafting slow-braised biryanis, dry-aged cuts, and sourdough plates.',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      country: 'Pakistan',
      taxRate: '16.00',
      serviceChargeRate: '5.00',
      taxInclusive: false,
      brandPrimaryColor: '#0F172A',
      status: 'active',
      onboardingStep: 10,
      onboardingCompleted: true,
      isDemo: true,
    })
    .returning();

  const prov1 = await provisionRestaurantDefaults(db, {
    restaurantId: r1.id,
    ownerUserId: demoOwner1.id,
    planId: proPlan?.id,
    trialDays: 0,
    firstBranchName: 'DHA Phase 6 Flagship',
    firstBranchAddress: 'Plot 14-C, Bukhari Commercial, DHA Phase 6, Karachi',
    firstBranchPhone: '+92 21 3583 4100',
  });

  // Second branch for Restaurant 1
  const [branch2] = await db
    .insert(branches)
    .values({
      restaurantId: r1.id,
      name: 'Clifton Seafront Express',
      code: 'CLF',
      address: 'Block 4 Marine Promenade, Clifton, Karachi',
      phone: '+92 21 3583 4200',
      openingHours: '12:00 PM - 12:30 AM',
      managerUserId: demoManager1.id,
      status: 'active',
    })
    .returning();

  await db.insert(cashRegisters).values({
    restaurantId: r1.id,
    branchId: branch2.id,
    name: 'Clifton Counter 1',
    isActive: true,
  });

  // Assign Manager & Staff to Restaurant 1
  const managerRole = prov1.createdRoles.find((r) => r.name === 'Manager')!;
  const cashierRole = prov1.createdRoles.find((r) => r.name === 'Cashier & Server')!;

  await db.insert(restaurantMemberships).values([
    {
      restaurantId: r1.id,
      userId: demoManager1.id,
      roleId: managerRole.id,
      baseRole: 'manager',
      defaultBranchId: prov1.mainBranch.id,
      status: 'active',
    },
    {
      restaurantId: r1.id,
      userId: demoStaff1.id,
      roleId: cashierRole.id,
      baseRole: 'staff',
      defaultBranchId: prov1.mainBranch.id,
      status: 'active',
    },
  ]);

  // Billing Invoice & Payment for Restaurant 1
  const sub1 = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.restaurantId, r1.id))
    .limit(1);
  if (sub1[0]) {
    const [inv1] = await db
      .insert(invoices)
      .values({
        restaurantId: r1.id,
        subscriptionId: sub1[0].id,
        invoiceNumber: 'INV-RF-2026-1001',
        amount: '18900.00',
        currency: 'PKR',
        status: 'paid',
        dueDate: new Date(),
        paidAt: new Date(),
        notes: 'Professional Monthly Subscription (Demo)',
      })
      .returning();
    await db.insert(subscriptionPayments).values({
      invoiceId: inv1.id,
      restaurantId: r1.id,
      amount: '18900.00',
      method: 'bank_transfer',
      reference: 'DEMO-TXN-88412',
      status: 'verified',
      recordedByUserId: demoSuperAdmin.id,
    });
  }

  // Menu Categories & Products (with generated images)
  const [catGrills, catHeritage, catWoodFired, catDesserts] = await db
    .insert(menuCategories)
    .values([
      { restaurantId: r1.id, name: 'Charcoal & Grills', description: 'Live-fire steaks and artisan burgers', sortOrder: 1, isActive: true },
      { restaurantId: r1.id, name: 'Heritage Kitchen', description: 'Slow-cooked saffron biryanis and copper-pot classics', sortOrder: 2, isActive: true },
      { restaurantId: r1.id, name: 'Wood-Fired Ovens', description: '72-hour fermented sourdough pizzas', sortOrder: 3, isActive: true },
      { restaurantId: r1.id, name: 'Artisanal Desserts', description: 'House-churned gelatos and seasonal tarts', sortOrder: 4, isActive: true },
    ])
    .returning();

  const [prodSteak, prodBurger, prodBiryani, prodPizza, prodDessert] = await db
    .insert(menuProducts)
    .values([
      {
        restaurantId: r1.id,
        categoryId: catGrills.id,
        name: 'Charred Ribeye & Rosemary Butter',
        description: '28-day dry-aged prime ribeye seared over oak charcoal with roasted garlic confit.',
        imageUrl: '/src/assets/images/dish_signature_steak_1797438844358.jpg',
        price: '4850.00',
        prepTimeMinutes: 22,
        isAvailable: true,
        isFeatured: true,
        deductInventoryOn: 'confirmed',
      },
      {
        restaurantId: r1.id,
        categoryId: catGrills.id,
        name: 'Double Brioche Smash Burger',
        description: 'Two dry-aged chuck patties, aged farmhouse cheddar, pickled red onion, smoky house aioli.',
        imageUrl: '/src/assets/images/dish_artisan_burger_1797438846638.jpg',
        price: '1650.00',
        prepTimeMinutes: 14,
        isAvailable: true,
        isFeatured: true,
        deductInventoryOn: 'confirmed',
      },
      {
        restaurantId: r1.id,
        categoryId: catHeritage.id,
        name: 'Saffron Copper-Pot Chicken Biryani',
        description: 'Aged basmati layered with saffron milk, caramelized shallots, mint raita.',
        imageUrl: '/src/assets/images/dish_saffron_biryani_1797438842989.jpg',
        price: '1450.00',
        promoPrice: '1290.00',
        prepTimeMinutes: 18,
        isAvailable: true,
        isFeatured: true,
        deductInventoryOn: 'confirmed',
      },
      {
        restaurantId: r1.id,
        categoryId: catWoodFired.id,
        name: 'Neapolitan Margherita DOP',
        description: 'San Marzano tomatoes, fresh buffalo mozzarella, sweet basil, cold-pressed olive oil.',
        imageUrl: '/src/assets/images/dish_woodfired_pizza_1797438843743.jpg',
        price: '1950.00',
        prepTimeMinutes: 12,
        isAvailable: true,
        isFeatured: false,
        deductInventoryOn: 'confirmed',
      },
      {
        restaurantId: r1.id,
        categoryId: catDesserts.id,
        name: 'Saffron Pistachio Panna Cotta & Mango Tart',
        description: 'Chilled saffron cream topped with roasted Iranian pistachios and Sindhri mango tartlet.',
        imageUrl: '/src/assets/images/dish_mango_dessert_1797438845277.jpg',
        price: '1150.00',
        prepTimeMinutes: 8,
        isAvailable: true,
        isFeatured: false,
        deductInventoryOn: 'confirmed',
      },
    ])
    .returning();

  await db.insert(productVariations).values([
    { restaurantId: r1.id, productId: prodSteak.id, groupName: 'Cut Weight', name: '250g Standard', priceDelta: '0.00' },
    { restaurantId: r1.id, productId: prodSteak.id, groupName: 'Cut Weight', name: '400g Chef Cut', priceDelta: '1400.00' },
    { restaurantId: r1.id, productId: prodBiryani.id, groupName: 'Portion', name: 'Single Handi', priceDelta: '0.00' },
    { restaurantId: r1.id, productId: prodBiryani.id, groupName: 'Portion', name: 'Family Handi (Serves 3)', priceDelta: '2100.00' },
    { restaurantId: r1.id, productId: prodPizza.id, groupName: 'Size', name: '12" Classic', priceDelta: '0.00' },
    { restaurantId: r1.id, productId: prodPizza.id, groupName: 'Size', name: '15" Sharing', priceDelta: '650.00' },
  ]);

  await db.insert(productAddons).values([
    { restaurantId: r1.id, productId: prodBurger.id, name: 'Extra Aged Cheddar', price: '220.00' },
    { restaurantId: r1.id, productId: prodBurger.id, name: 'Truffle Fries Side', price: '480.00' },
    { restaurantId: r1.id, productId: prodPizza.id, name: 'Extra Buffalo Mozzarella', price: '380.00' },
    { restaurantId: r1.id, productId: prodBiryani.id, name: 'Extra Mint Raita', price: '180.00' },
  ]);

  // Inventory Items & Stock Balances
  const [invBeef, invBasmati, invMozzarella, invSaffron, invFlour] = await db
    .insert(inventoryItems)
    .values([
      { restaurantId: r1.id, category: 'Proteins', name: 'Prime Ribeye Beef', sku: 'ING-BEEF-01', unit: 'kg', costPerUnit: '3400.0000', minStockLevel: '8.0000', reorderLevel: '15.0000' },
      { restaurantId: r1.id, category: 'Dry Goods', name: 'Aged Basmati Rice', sku: 'ING-RICE-02', unit: 'kg', costPerUnit: '420.0000', minStockLevel: '20.0000', reorderLevel: '40.0000' },
      { restaurantId: r1.id, category: 'Dairy', name: 'Buffalo Mozzarella', sku: 'ING-MOZZ-03', unit: 'kg', costPerUnit: '1850.0000', minStockLevel: '6.0000', reorderLevel: '10.0000' },
      { restaurantId: r1.id, category: 'Spices', name: 'Kashmiri Saffron', sku: 'ING-SAFF-04', unit: 'g', costPerUnit: '950.0000', minStockLevel: '15.0000', reorderLevel: '25.0000' },
      { restaurantId: r1.id, category: 'Bakery', name: 'Tipo 00 Pizza Flour', sku: 'ING-FLR-05', unit: 'kg', costPerUnit: '310.0000', minStockLevel: '12.0000', reorderLevel: '25.0000' },
    ])
    .returning();

  await db.insert(stockBalances).values([
    { restaurantId: r1.id, branchId: prov1.mainBranch.id, inventoryItemId: invBeef.id, quantity: '24.5000' },
    { restaurantId: r1.id, branchId: prov1.mainBranch.id, inventoryItemId: invBasmati.id, quantity: '65.0000' },
    { restaurantId: r1.id, branchId: prov1.mainBranch.id, inventoryItemId: invMozzarella.id, quantity: '4.2000' }, // Low stock alert!
    { restaurantId: r1.id, branchId: prov1.mainBranch.id, inventoryItemId: invSaffron.id, quantity: '42.0000' },
    { restaurantId: r1.id, branchId: prov1.mainBranch.id, inventoryItemId: invFlour.id, quantity: '38.0000' },
  ]);

  await db.insert(stockMovements).values([
    {
      restaurantId: r1.id,
      branchId: prov1.mainBranch.id,
      inventoryItemId: invBeef.id,
      movementType: 'adjustment_in',
      quantityDelta: '24.5000',
      balanceAfter: '24.5000',
      unitCost: '3400.0000',
      reason: 'Initial demo stock',
      actorUserId: demoOwner1.id,
    },
    {
      restaurantId: r1.id,
      branchId: prov1.mainBranch.id,
      inventoryItemId: invMozzarella.id,
      movementType: 'adjustment_in',
      quantityDelta: '4.2000',
      balanceAfter: '4.2000',
      unitCost: '1850.0000',
      reason: 'Opening dairy stock',
      actorUserId: demoOwner1.id,
    },
  ]);

  // Recipes & Food Costing
  const [recSteak] = await db
    .insert(recipes)
    .values({ restaurantId: r1.id, productId: prodSteak.id, yieldServings: '1.00', notes: '250g trimmed ribeye + herb butter' })
    .returning();
  await db.insert(recipeIngredients).values([
    { restaurantId: r1.id, recipeId: recSteak.id, inventoryItemId: invBeef.id, quantity: '0.2800', unit: 'kg' },
  ]);

  const [recBiryani] = await db
    .insert(recipes)
    .values({ restaurantId: r1.id, productId: prodBiryani.id, yieldServings: '1.00', notes: 'Single handi portion' })
    .returning();
  await db.insert(recipeIngredients).values([
    { restaurantId: r1.id, recipeId: recBiryani.id, inventoryItemId: invBasmati.id, quantity: '0.2500', unit: 'kg' },
    { restaurantId: r1.id, recipeId: recBiryani.id, inventoryItemId: invSaffron.id, quantity: '0.1500', unit: 'g' },
  ]);

  const [recPizza] = await db
    .insert(recipes)
    .values({ restaurantId: r1.id, productId: prodPizza.id, yieldServings: '1.00', notes: '12" dough ball + fresh mozzarella' })
    .returning();
  await db.insert(recipeIngredients).values([
    { restaurantId: r1.id, recipeId: recPizza.id, inventoryItemId: invFlour.id, quantity: '0.2800', unit: 'kg' },
    { restaurantId: r1.id, recipeId: recPizza.id, inventoryItemId: invMozzarella.id, quantity: '0.1600', unit: 'kg' },
  ]);

  // Suppliers & Purchase Orders
  const [sup1] = await db
    .insert(suppliers)
    .values({
      restaurantId: r1.id,
      name: 'Indus Valley Meats & Dairy',
      contactPerson: 'Kamran Sheikh',
      phone: '+92 300 9211400',
      email: 'orders@indusvalleymeats.pk',
      address: 'Korangi Industrial Area, Karachi',
      outstandingBalance: '32500.00',
    })
    .returning();

  const [po1] = await db
    .insert(purchaseOrders)
    .values({
      restaurantId: r1.id,
      branchId: prov1.mainBranch.id,
      supplierId: sup1.id,
      poNumber: 'PO-1001',
      status: 'approved',
      totalCost: '52500.00',
      notes: 'Weekly protein & mozzarella replenishment',
      approvedByUserId: demoOwner1.id,
      createdByUserId: demoManager1.id,
    })
    .returning();

  await db.insert(purchaseItems).values([
    { restaurantId: r1.id, purchaseOrderId: po1.id, inventoryItemId: invBeef.id, orderedQty: '10.0000', receivedQty: '0.0000', unitCost: '3400.0000' },
    { restaurantId: r1.id, purchaseOrderId: po1.id, inventoryItemId: invMozzarella.id, orderedQty: '10.0000', receivedQty: '0.0000', unitCost: '1850.0000' },
  ]);

  // Dining Tables & Cryptographic QR Tokens
  const [t1, t2, t3, t4] = await db
    .insert(diningTables)
    .values([
      { restaurantId: r1.id, branchId: prov1.mainBranch.id, tableNumber: 'T1', tableName: 'Window Booth 1', capacity: 4, status: 'occupied' },
      { restaurantId: r1.id, branchId: prov1.mainBranch.id, tableNumber: 'T2', tableName: 'Center Oak 2', capacity: 4, status: 'available' },
      { restaurantId: r1.id, branchId: prov1.mainBranch.id, tableNumber: 'T3', tableName: 'Chef Counter 3', capacity: 2, status: 'reserved' },
      { restaurantId: r1.id, branchId: prov1.mainBranch.id, tableNumber: 'T4', tableName: 'Private Lounge', capacity: 8, status: 'available' },
    ])
    .returning();

  for (const tbl of [t1, t2, t3, t4]) {
    await db.insert(qrTokens).values({
      restaurantId: r1.id,
      branchId: prov1.mainBranch.id,
      tableId: tbl.id,
      token: `qr_${r1.id}_${tbl.tableNumber.toLowerCase()}_${crypto.randomBytes(12).toString('hex')}`,
      isActive: true,
    });
  }

  // Customers, Loyalty, Coupons
  const [cust1, cust2] = await db
    .insert(customers)
    .values([
      { restaurantId: r1.id, name: 'Sana Mir', phone: '+92 301 8221900', email: 'sana.mir@example.com', address: 'Phase 5 DHA, Karachi', totalSpent: '14250.00', orderCount: 4 },
      { restaurantId: r1.id, name: 'Omar Farooq', phone: '+92 334 9102211', email: 'omar.f@example.com', address: 'Block 2 Clifton, Karachi', totalSpent: '6800.00', orderCount: 2 },
    ])
    .returning();

  const [loy1] = await db
    .insert(loyaltyAccounts)
    .values({ restaurantId: r1.id, customerId: cust1.id, pointsBalance: 320, lifetimePoints: 420, tier: 'Gold' })
    .returning();

  await db.insert(loyaltyTransactions).values({
    restaurantId: r1.id,
    accountId: loy1.id,
    pointsDelta: 320,
    type: 'earn',
    description: 'Earned from recent dining orders',
  });

  await db.insert(coupons).values([
    {
      restaurantId: r1.id,
      code: 'SAFFRON15',
      discountType: 'percentage',
      discountValue: '15.00',
      minOrderAmount: '1500.00',
      maxUses: 100,
      usedCount: 4,
      isActive: true,
    },
    {
      restaurantId: r1.id,
      code: 'WELCOME500',
      discountType: 'fixed',
      discountValue: '500.00',
      minOrderAmount: '2500.00',
      maxUses: 50,
      usedCount: 2,
      isActive: true,
    },
  ]);

  // Delivery Zones
  const [zone1] = await db
    .insert(deliveryZones)
    .values([
      { restaurantId: r1.id, branchId: prov1.mainBranch.id, name: 'DHA Phases 1-8', fee: '250.00', minOrderAmount: '1200.00', estimatedMinutes: 35, isActive: true },
      { restaurantId: r1.id, branchId: prov1.mainBranch.id, name: 'Clifton & Saddar', fee: '350.00', minOrderAmount: '1500.00', estimatedMinutes: 45, isActive: true },
    ])
    .returning();

  // Open Cash Register Session
  const regRows = await db.select().from(cashRegisters).where(eq(cashRegisters.branchId, prov1.mainBranch.id)).limit(1);
  let regSessionId: number | null = null;
  if (regRows[0]) {
    const [sess] = await db
      .insert(registerSessions)
      .values({
        restaurantId: r1.id,
        branchId: prov1.mainBranch.id,
        registerId: regRows[0].id,
        openedByUserId: demoStaff1.id,
        openingCash: '15000.00',
        cashSalesTotal: '3242.00',
        expectedBalance: '18242.00',
        status: 'open',
      })
      .returning();
    regSessionId = sess.id;
  }

  // Orders (1 Completed + Paid, 1 Preparing in KDS, 1 Out for Delivery)
  const [ord1, ord2, ord3] = await db
    .insert(orders)
    .values([
      {
        restaurantId: r1.id,
        branchId: prov1.mainBranch.id,
        tableId: t2.id,
        customerId: cust1.id,
        orderNumber: 'ORD-2601',
        orderType: 'dine_in',
        status: 'completed',
        paymentStatus: 'paid',
        subtotal: '2680.00',
        discountAmount: '0.00',
        taxAmount: '428.80',
        serviceChargeAmount: '134.00',
        deliveryFee: '0.00',
        totalAmount: '3242.80',
        paidAmount: '3242.80',
        publicTrackingToken: `trk_${crypto.randomBytes(10).toString('hex')}`,
        inventoryDeducted: true,
        createdByUserId: demoStaff1.id,
        registerSessionId: regSessionId,
      },
      {
        restaurantId: r1.id,
        branchId: prov1.mainBranch.id,
        tableId: t1.id,
        customerId: cust2.id,
        orderNumber: 'ORD-2602',
        orderType: 'qr',
        status: 'preparing',
        paymentStatus: 'unpaid',
        subtotal: '6800.00',
        discountAmount: '0.00',
        taxAmount: '1088.00',
        serviceChargeAmount: '340.00',
        deliveryFee: '0.00',
        totalAmount: '8228.00',
        paidAmount: '0.00',
        notes: 'Medium-rare steak, extra crispy pizza crust',
        publicTrackingToken: `trk_${crypto.randomBytes(10).toString('hex')}`,
        inventoryDeducted: true,
      },
      {
        restaurantId: r1.id,
        branchId: prov1.mainBranch.id,
        customerId: cust1.id,
        orderNumber: 'ORD-2603',
        orderType: 'delivery',
        status: 'out_for_delivery',
        paymentStatus: 'paid',
        subtotal: '2940.00',
        discountAmount: '0.00',
        taxAmount: '470.40',
        serviceChargeAmount: '0.00',
        deliveryFee: '250.00',
        totalAmount: '3660.40',
        paidAmount: '3660.40',
        publicTrackingToken: `trk_${crypto.randomBytes(10).toString('hex')}`,
        inventoryDeducted: true,
        createdByUserId: demoStaff1.id,
      },
    ])
    .returning();

  await db.insert(orderItems).values([
    {
      restaurantId: r1.id,
      orderId: ord1.id,
      productId: prodBiryani.id,
      productNameSnapshot: prodBiryani.name,
      unitPriceSnapshot: '1290.00',
      quantity: 2,
      addonsSnapshotJson: [{ name: 'Extra Mint Raita', price: 100 }],
      lineTotal: '2680.00',
      recipeCostSnapshot: '495.00',
    },
    {
      restaurantId: r1.id,
      orderId: ord2.id,
      productId: prodSteak.id,
      productNameSnapshot: prodSteak.name,
      unitPriceSnapshot: '4850.00',
      quantity: 1,
      lineTotal: '4850.00',
      recipeCostSnapshot: '952.00',
    },
    {
      restaurantId: r1.id,
      orderId: ord2.id,
      productId: prodPizza.id,
      productNameSnapshot: prodPizza.name,
      unitPriceSnapshot: '1950.00',
      quantity: 1,
      lineTotal: '1950.00',
      recipeCostSnapshot: '382.80',
    },
    {
      restaurantId: r1.id,
      orderId: ord3.id,
      productId: prodBurger.id,
      productNameSnapshot: prodBurger.name,
      unitPriceSnapshot: '1650.00',
      quantity: 1,
      lineTotal: '1650.00',
      recipeCostSnapshot: '420.00',
    },
    {
      restaurantId: r1.id,
      orderId: ord3.id,
      productId: prodBiryani.id,
      productNameSnapshot: prodBiryani.name,
      unitPriceSnapshot: '1290.00',
      quantity: 1,
      lineTotal: '1290.00',
      recipeCostSnapshot: '247.50',
    },
  ]);

  await db.insert(orderPayments).values([
    {
      restaurantId: r1.id,
      branchId: prov1.mainBranch.id,
      orderId: ord1.id,
      registerSessionId: regSessionId,
      amount: '3242.80',
      method: 'cash',
      reference: 'CASH-101',
      status: 'completed',
      recordedByUserId: demoStaff1.id,
    },
    {
      restaurantId: r1.id,
      branchId: prov1.mainBranch.id,
      orderId: ord3.id,
      amount: '3660.40',
      method: 'card',
      reference: 'POS-CARD-9910',
      status: 'completed',
      recordedByUserId: demoStaff1.id,
    },
  ]);

  await db.insert(kitchenStatusHistory).values([
    { restaurantId: r1.id, orderId: ord2.id, fromStatus: 'pending', toStatus: 'confirmed', changedByUserId: demoStaff1.id },
    { restaurantId: r1.id, orderId: ord2.id, fromStatus: 'confirmed', toStatus: 'preparing', changedByUserId: demoManager1.id },
  ]);

  await db.insert(deliveries).values({
    restaurantId: r1.id,
    branchId: prov1.mainBranch.id,
    orderId: ord3.id,
    zoneId: zone1.id,
    customerAddress: 'House 22, Street 11, Phase 5 DHA, Karachi',
    deliveryInstructions: 'Call on arrival at main gate',
    driverName: 'Kamran Rider',
    driverPhone: '+92 312 4401200',
    estimatedMinutes: 35,
    status: 'out_for_delivery',
  });

  // Reservations
  const upcomingTime = new Date(Date.now() + 3 * 3600_000);
  await db.insert(reservations).values({
    restaurantId: r1.id,
    branchId: prov1.mainBranch.id,
    tableId: t3.id,
    customerId: cust2.id,
    customerName: 'Omar Farooq',
    customerPhone: '+92 334 9102211',
    guestCount: 2,
    reservationTime: upcomingTime,
    durationMinutes: 90,
    status: 'confirmed',
    specialRequests: 'Anniversary dessert candle',
  });

  // Expenses
  const expCats = await db.select().from(expenseCategories).where(eq(expenseCategories.restaurantId, r1.id));
  const utilCat = expCats.find((c) => c.name === 'Utilities') ?? expCats[0];
  if (utilCat) {
    await db.insert(expenses).values({
      restaurantId: r1.id,
      branchId: prov1.mainBranch.id,
      categoryId: utilCat.id,
      amount: '18500.00',
      description: 'Monthly commercial gas & electricity bill',
      paymentMethod: 'bank_transfer',
      approvalStatus: 'approved',
      recordedByUserId: demoManager1.id,
      approvedByUserId: demoOwner1.id,
    });
  }

  // Support ticket
  const [ticket1] = await db
    .insert(supportTickets)
    .values({
      restaurantId: r1.id,
      createdByUserId: demoOwner1.id,
      subject: 'Custom domain DNS verification check',
      category: 'domains',
      priority: 'medium',
      status: 'open',
    })
    .returning();
  await db.insert(supportMessages).values({
    ticketId: ticket1.id,
    senderUserId: demoOwner1.id,
    message: 'We added the CNAME and TXT records for order.saffronhearth.pk. Can you confirm propagation?',
    isInternalNote: false,
  });

  // Restaurant 2: Lahore Terrace Bistro (Second independent tenant for strict multi-tenant separation)
  const [r2] = await db
    .insert(restaurants)
    .values({
      name: 'Lahore Terrace Bistro',
      slug: 'lahore-terrace',
      ownerUserId: demoOwner2.id,
      email: 'desk@lahoreterrace.demo',
      phone: '+92 42 3575 9000',
      address: 'MM Alam Road, Gulberg III, Lahore',
      coverUrl: '/src/assets/images/hero_restaurant_cover_1797438842697.jpg',
      aboutText: 'Rooftop café and wood-fired kitchen in Gulberg III.',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      country: 'Pakistan',
      taxRate: '16.00',
      status: 'trial',
      onboardingStep: 10,
      onboardingCompleted: true,
      isDemo: true,
    })
    .returning();

  await provisionRestaurantDefaults(db, {
    restaurantId: r2.id,
    ownerUserId: demoOwner2.id,
    planId: basicPlan?.id,
    trialDays: 14,
    firstBranchName: 'Gulberg III Rooftop',
    firstBranchAddress: 'MM Alam Road, Gulberg III, Lahore',
    firstBranchPhone: '+92 42 3575 9000',
  });

  const [r2Cat] = await db
    .insert(menuCategories)
    .values({ restaurantId: r2.id, name: 'Terrace Signatures', sortOrder: 1, isActive: true })
    .returning();
  await db.insert(menuProducts).values({
    restaurantId: r2.id,
    categoryId: r2Cat.id,
    name: 'Gulberg Wood-Fired Margherita',
    description: 'House sourdough, fresh basil, buffalo mozzarella.',
    imageUrl: '/src/assets/images/dish_woodfired_pizza_1797438843743.jpg',
    price: '1750.00',
    isAvailable: true,
    isFeatured: true,
  });

  return { seeded: true, message: 'Demo workspace initialized with Saffron & Hearth and Lahore Terrace Bistro.' };
}
