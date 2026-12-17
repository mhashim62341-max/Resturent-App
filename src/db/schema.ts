import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  numeric,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

// ============================================================================
// PLATFORM LAYER
// ============================================================================

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').unique(), // Firebase Auth UID when linked via Google Sign-In
    email: text('email').notNull().unique(),
    fullName: text('full_name').notNull(),
    phone: text('phone').default(''),
    passwordHash: text('password_hash'),
    platformRole: text('platform_role').notNull().default('user'), // 'super_admin' | 'user'
    status: text('status').notNull().default('active'), // 'active' | 'suspended' | 'pending'
    emailVerified: boolean('email_verified').notNull().default(false),
    isDemo: boolean('is_demo').notNull().default(false),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_users_email').on(t.email), index('idx_users_uid').on(t.uid)]
);

export const sessions = pgTable(
  'sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    ipAddress: text('ip_address').default(''),
    userAgent: text('user_agent').default(''),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_sessions_user').on(t.userId), index('idx_sessions_token').on(t.tokenHash)]
);

export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const platformSettings = pgTable('platform_settings', {
  id: serial('id').primaryKey(),
  platformName: text('platform_name').notNull().default('RestoForge'),
  logoUrl: text('logo_url').default(''),
  defaultCurrency: text('default_currency').notNull().default('PKR'),
  defaultTimezone: text('default_timezone').notNull().default('Asia/Karachi'),
  supportEmail: text('support_email').notNull().default('support@restoforge.app'),
  supportPhone: text('support_phone').default('+92 300 0000000'),
  defaultTrialDays: integer('default_trial_days').notNull().default(14),
  maintenanceMode: boolean('maintenance_mode').notNull().default(false),
  emailProviderStatus: text('email_provider_status').notNull().default('not_configured'),
  backupNote: text('backup_note').notNull().default('Managed Cloud SQL automated point-in-time recovery must be verified in Google Cloud Console.'),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const subscriptionPlans = pgTable('subscription_plans', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // 'starter' | 'basic' | 'professional' | 'enterprise'
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  monthlyPrice: numeric('monthly_price', { precision: 12, scale: 2 }).notNull().default('0.00'),
  annualPrice: numeric('annual_price', { precision: 12, scale: 2 }).notNull().default('0.00'),
  trialDays: integer('trial_days').notNull().default(14),
  maxBranches: integer('max_branches').notNull().default(1),
  maxStaff: integer('max_staff').notNull().default(5),
  storageLimitMb: integer('storage_limit_mb').notNull().default(500),
  enabledServicesJson: jsonb('enabled_services_json').$type<string[]>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// ============================================================================
// TENANT LAYER (RESTAURANTS, BRANCHES, ROLES, SERVICES)
// ============================================================================

export const restaurants = pgTable(
  'restaurants',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id)
      .notNull(),
    email: text('email').notNull(),
    phone: text('phone').default(''),
    address: text('address').default(''),
    logoUrl: text('logo_url').default(''),
    coverUrl: text('cover_url').default(''),
    aboutText: text('about_text').default(''),
    currency: text('currency').notNull().default('PKR'),
    timezone: text('timezone').notNull().default('Asia/Karachi'),
    country: text('country').notNull().default('Pakistan'),
    dateFormat: text('date_format').notNull().default('DD/MM/YYYY'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('16.00'),
    serviceChargeRate: numeric('service_charge_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    taxInclusive: boolean('tax_inclusive').notNull().default(false),
    receiptHeader: text('receipt_header').default('Thank you for dining with us!'),
    receiptFooter: text('receipt_footer').default('Powered by RestoForge'),
    brandPrimaryColor: text('brand_primary_color').notNull().default('#0F172A'),
    status: text('status').notNull().default('trial'), // 'active' | 'suspended' | 'trial' | 'archived'
    onboardingStep: integer('onboarding_step').notNull().default(1),
    onboardingCompleted: boolean('onboarding_completed').notNull().default(false),
    loyaltyEnabled: boolean('loyalty_enabled').notNull().default(true),
    loyaltyPointsPerCurrencyUnit: numeric('loyalty_points_per_unit', { precision: 8, scale: 4 }).notNull().default('0.0100'),
    loyaltyRedemptionValue: numeric('loyalty_redemption_value', { precision: 8, scale: 2 }).notNull().default('1.00'),
    isDemo: boolean('is_demo').notNull().default(false),
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_restaurants_slug').on(t.slug), index('idx_restaurants_owner').on(t.ownerUserId)]
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    planId: integer('plan_id')
      .references(() => subscriptionPlans.id)
      .notNull(),
    billingCycle: text('billing_cycle').notNull().default('monthly'), // 'monthly' | 'annual'
    status: text('status').notNull().default('trial'), // 'trial' | 'active' | 'past_due' | 'grace' | 'expired' | 'cancelled'
    trialEndsAt: timestamp('trial_ends_at'),
    currentPeriodStart: timestamp('current_period_start').notNull().defaultNow(),
    currentPeriodEnd: timestamp('current_period_end').notNull(),
    graceEndsAt: timestamp('grace_ends_at'),
    autoRenew: boolean('auto_renew').notNull().default(true),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_subscriptions_restaurant').on(t.restaurantId)]
);

export const invoices = pgTable(
  'invoices',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    subscriptionId: integer('subscription_id')
      .references(() => subscriptions.id)
      .notNull(),
    invoiceNumber: text('invoice_number').notNull().unique(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('PKR'),
    status: text('status').notNull().default('unpaid'), // 'unpaid' | 'paid' | 'failed' | 'refunded' | 'void'
    dueDate: timestamp('due_date').notNull(),
    paidAt: timestamp('paid_at'),
    notes: text('notes').default(''),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_invoices_restaurant').on(t.restaurantId)]
);

export const subscriptionPayments = pgTable(
  'subscription_payments',
  {
    id: serial('id').primaryKey(),
    invoiceId: integer('invoice_id')
      .references(() => invoices.id, { onDelete: 'cascade' })
      .notNull(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    method: text('method').notNull().default('bank_transfer'),
    reference: text('reference').default(''),
    status: text('status').notNull().default('verified'), // 'verified' | 'pending' | 'failed' | 'refunded'
    recordedByUserId: integer('recorded_by_user_id').references(() => users.id),
    paidAt: timestamp('paid_at').notNull().defaultNow(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_sub_payments_restaurant').on(t.restaurantId)]
);

export const restaurantServices = pgTable(
  'restaurant_services',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    serviceKey: text('service_key').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uq_restaurant_service').on(t.restaurantId, t.serviceKey)]
);

export const branches = pgTable(
  'branches',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    code: text('code').notNull().default('MAIN'),
    address: text('address').default(''),
    phone: text('phone').default(''),
    email: text('email').default(''),
    openingHours: text('opening_hours').default('11:00 AM - 11:30 PM'),
    managerUserId: integer('manager_user_id').references(() => users.id),
    status: text('status').notNull().default('active'), // 'active' | 'suspended'
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_branches_restaurant').on(t.restaurantId)]
);

export const roles = pgTable(
  'roles',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').default(''),
    isSystem: boolean('is_system').notNull().default(false),
    permissionsJson: jsonb('permissions_json').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_roles_restaurant').on(t.restaurantId)]
);

export const restaurantMemberships = pgTable(
  'restaurant_memberships',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    roleId: integer('role_id').references(() => roles.id),
    baseRole: text('base_role').notNull().default('staff'), // 'owner' | 'manager' | 'staff'
    defaultBranchId: integer('default_branch_id').references(() => branches.id),
    status: text('status').notNull().default('active'), // 'active' | 'suspended' | 'invited'
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_restaurant_user').on(t.restaurantId, t.userId),
    index('idx_memberships_user').on(t.userId),
  ]
);

export const domainSettings = pgTable(
  'domain_settings',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    customDomain: text('custom_domain').unique(),
    verificationTxtToken: text('verification_txt_token').notNull(),
    status: text('status').notNull().default('unconfigured'), // 'unconfigured' | 'pending_dns' | 'verified'
    httpsReady: boolean('https_ready').notNull().default(false),
    verifiedAt: timestamp('verified_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_domain_restaurant').on(t.restaurantId)]
);

// ============================================================================
// MENU & RECIPE LAYER
// ============================================================================

export const menuCategories = pgTable(
  'menu_categories',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').default(''),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_categories_restaurant').on(t.restaurantId)]
);

export const menuProducts = pgTable(
  'menu_products',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    categoryId: integer('category_id')
      .references(() => menuCategories.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').default(''),
    imageUrl: text('image_url').default(''),
    price: numeric('price', { precision: 12, scale: 2 }).notNull(),
    promoPrice: numeric('promo_price', { precision: 12, scale: 2 }),
    prepTimeMinutes: integer('prep_time_minutes').notNull().default(15),
    isAvailable: boolean('is_available').notNull().default(true),
    isFeatured: boolean('is_featured').notNull().default(false),
    availabilitySchedule: text('availability_schedule').default('All day'),
    deductInventoryOn: text('deduct_inventory_on').notNull().default('confirmed'), // 'confirmed' | 'completed'
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_products_restaurant').on(t.restaurantId), index('idx_products_category').on(t.categoryId)]
);

export const productVariations = pgTable(
  'product_variations',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => menuProducts.id, { onDelete: 'cascade' })
      .notNull(),
    groupName: text('group_name').notNull().default('Portion'),
    name: text('name').notNull(),
    priceDelta: numeric('price_delta', { precision: 12, scale: 2 }).notNull().default('0.00'),
    isAvailable: boolean('is_available').notNull().default(true),
  },
  (t) => [index('idx_variations_product').on(t.productId)]
);

export const productAddons = pgTable(
  'product_addons',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => menuProducts.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    price: numeric('price', { precision: 12, scale: 2 }).notNull().default('0.00'),
    isAvailable: boolean('is_available').notNull().default(true),
  },
  (t) => [index('idx_addons_product').on(t.productId)]
);

// ============================================================================
// INVENTORY & PURCHASING LAYER
// ============================================================================

export const inventoryItems = pgTable(
  'inventory_items',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    category: text('category').notNull().default('General'),
    name: text('name').notNull(),
    sku: text('sku').default(''),
    unit: text('unit').notNull().default('kg'), // kg, g, L, ml, pcs
    costPerUnit: numeric('cost_per_unit', { precision: 12, scale: 4 }).notNull().default('0.0000'),
    minStockLevel: numeric('min_stock_level', { precision: 12, scale: 4 }).notNull().default('5.0000'),
    reorderLevel: numeric('reorder_level', { precision: 12, scale: 4 }).notNull().default('10.0000'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_inventory_restaurant').on(t.restaurantId)]
);

export const recipes = pgTable(
  'recipes',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => menuProducts.id, { onDelete: 'cascade' })
      .notNull(),
    yieldServings: numeric('yield_servings', { precision: 10, scale: 2 }).notNull().default('1.00'),
    notes: text('notes').default(''),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uq_recipe_product').on(t.restaurantId, t.productId)]
);

export const recipeIngredients = pgTable(
  'recipe_ingredients',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    recipeId: integer('recipe_id')
      .references(() => recipes.id, { onDelete: 'cascade' })
      .notNull(),
    inventoryItemId: integer('inventory_item_id')
      .references(() => inventoryItems.id, { onDelete: 'cascade' })
      .notNull(),
    quantity: numeric('quantity', { precision: 12, scale: 4 }).notNull(),
    unit: text('unit').notNull().default('kg'),
    substituteItemId: integer('substitute_item_id').references(() => inventoryItems.id),
  },
  (t) => [index('idx_recipe_ing_recipe').on(t.recipeId)]
);

export const stockBalances = pgTable(
  'stock_balances',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    inventoryItemId: integer('inventory_item_id')
      .references(() => inventoryItems.id, { onDelete: 'cascade' })
      .notNull(),
    quantity: numeric('quantity', { precision: 12, scale: 4 }).notNull().default('0.0000'),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uq_branch_inventory_item').on(t.branchId, t.inventoryItemId)]
);

export const stockMovements = pgTable(
  'stock_movements',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    inventoryItemId: integer('inventory_item_id')
      .references(() => inventoryItems.id, { onDelete: 'cascade' })
      .notNull(),
    movementType: text('movement_type').notNull(), // purchase_receipt | sale_deduction | adjustment_in | adjustment_out | waste | transfer_in | transfer_out | return
    quantityDelta: numeric('quantity_delta', { precision: 12, scale: 4 }).notNull(),
    balanceAfter: numeric('balance_after', { precision: 12, scale: 4 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 12, scale: 4 }).notNull().default('0.0000'),
    referenceType: text('reference_type').default(''),
    referenceId: integer('reference_id'),
    reason: text('reason').default(''),
    actorUserId: integer('actor_user_id').references(() => users.id),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_stock_movements_restaurant').on(t.restaurantId), index('idx_stock_movements_item').on(t.inventoryItemId)]
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    contactPerson: text('contact_person').default(''),
    phone: text('phone').default(''),
    email: text('email').default(''),
    address: text('address').default(''),
    outstandingBalance: numeric('outstanding_balance', { precision: 12, scale: 2 }).notNull().default('0.00'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_suppliers_restaurant').on(t.restaurantId)]
);

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    supplierId: integer('supplier_id')
      .references(() => suppliers.id)
      .notNull(),
    poNumber: text('po_number').notNull(),
    status: text('status').notNull().default('draft'), // draft | approved | partial_received | received | cancelled
    totalCost: numeric('total_cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
    notes: text('notes').default(''),
    approvedByUserId: integer('approved_by_user_id').references(() => users.id),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_po_restaurant').on(t.restaurantId)]
);

export const purchaseItems = pgTable(
  'purchase_items',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseOrderId: integer('purchase_order_id')
      .references(() => purchaseOrders.id, { onDelete: 'cascade' })
      .notNull(),
    inventoryItemId: integer('inventory_item_id')
      .references(() => inventoryItems.id)
      .notNull(),
    orderedQty: numeric('ordered_qty', { precision: 12, scale: 4 }).notNull(),
    receivedQty: numeric('received_qty', { precision: 12, scale: 4 }).notNull().default('0.0000'),
    unitCost: numeric('unit_cost', { precision: 12, scale: 4 }).notNull(),
  },
  (t) => [index('idx_po_items_po').on(t.purchaseOrderId)]
);

export const supplierPayments = pgTable(
  'supplier_payments',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    supplierId: integer('supplier_id')
      .references(() => suppliers.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseOrderId: integer('purchase_order_id').references(() => purchaseOrders.id),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    method: text('method').notNull().default('bank_transfer'),
    reference: text('reference').default(''),
    recordedByUserId: integer('recorded_by_user_id').references(() => users.id),
    paidAt: timestamp('paid_at').notNull().defaultNow(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_supplier_payments_restaurant').on(t.restaurantId)]
);

// ============================================================================
// OPERATIONS LAYER (TABLES, QR, CUSTOMERS, RESERVATIONS, POS, ORDERS, KDS, DELIVERY)
// ============================================================================

export const diningTables = pgTable(
  'dining_tables',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    tableNumber: text('table_number').notNull(),
    tableName: text('table_name').default(''),
    capacity: integer('capacity').notNull().default(4),
    status: text('status').notNull().default('available'), // 'available' | 'occupied' | 'reserved' | 'cleaning'
    mergedIntoTableId: integer('merged_into_table_id'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_tables_restaurant').on(t.restaurantId), index('idx_tables_branch').on(t.branchId)]
);

export const qrTokens = pgTable(
  'qr_tokens',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    tableId: integer('table_id')
      .references(() => diningTables.id, { onDelete: 'cascade' })
      .notNull(),
    token: text('token').notNull().unique(),
    isActive: boolean('is_active').notNull().default(true),
    scanCount: integer('scan_count').notNull().default(0),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_qr_token').on(t.token), index('idx_qr_table').on(t.tableId)]
);

export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    phone: text('phone').default(''),
    email: text('email').default(''),
    address: text('address').default(''),
    notes: text('notes').default(''),
    totalSpent: numeric('total_spent', { precision: 12, scale: 2 }).notNull().default('0.00'),
    orderCount: integer('order_count').notNull().default(0),
    lastOrderAt: timestamp('last_order_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_customers_restaurant').on(t.restaurantId)]
);

export const reservations = pgTable(
  'reservations',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    tableId: integer('table_id').references(() => diningTables.id),
    customerId: integer('customer_id').references(() => customers.id),
    customerName: text('customer_name').notNull(),
    customerPhone: text('customer_phone').notNull(),
    customerEmail: text('customer_email').default(''),
    guestCount: integer('guest_count').notNull().default(2),
    reservationTime: timestamp('reservation_time').notNull(),
    durationMinutes: integer('duration_minutes').notNull().default(90),
    status: text('status').notNull().default('pending'), // 'pending' | 'confirmed' | 'seated' | 'rejected' | 'cancelled' | 'completed'
    isWalkIn: boolean('is_walk_in').notNull().default(false),
    specialRequests: text('special_requests').default(''),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_reservations_restaurant').on(t.restaurantId), index('idx_reservations_time').on(t.reservationTime)]
);

export const cashRegisters = pgTable(
  'cash_registers',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull().default('Main Counter Register'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_registers_restaurant').on(t.restaurantId)]
);

export const registerSessions = pgTable(
  'register_sessions',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    registerId: integer('register_id')
      .references(() => cashRegisters.id)
      .notNull(),
    openedByUserId: integer('opened_by_user_id')
      .references(() => users.id)
      .notNull(),
    closedByUserId: integer('closed_by_user_id').references(() => users.id),
    openingCash: numeric('opening_cash', { precision: 12, scale: 2 }).notNull().default('0.00'),
    cashSalesTotal: numeric('cash_sales_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    cashExpensesTotal: numeric('cash_expenses_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    cashRefundsTotal: numeric('cash_refunds_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    expectedBalance: numeric('expected_balance', { precision: 12, scale: 2 }).notNull().default('0.00'),
    actualClosingBalance: numeric('actual_closing_balance', { precision: 12, scale: 2 }),
    cashDifference: numeric('cash_difference', { precision: 12, scale: 2 }),
    status: text('status').notNull().default('open'), // 'open' | 'closed'
    notes: text('notes').default(''),
    openedAt: timestamp('opened_at').notNull().defaultNow(),
    closedAt: timestamp('closed_at'),
  },
  (t) => [index('idx_reg_sessions_restaurant').on(t.restaurantId)]
);

export const orders = pgTable(
  'orders',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    tableId: integer('table_id').references(() => diningTables.id),
    customerId: integer('customer_id').references(() => customers.id),
    orderNumber: text('order_number').notNull(),
    orderType: text('order_type').notNull().default('dine_in'), // 'dine_in' | 'takeaway' | 'delivery' | 'qr' | 'online'
    status: text('status').notNull().default('pending'), // 'pending' | 'confirmed' | 'preparing' | 'ready' | 'out_for_delivery' | 'completed' | 'cancelled'
    paymentStatus: text('payment_status').notNull().default('unpaid'), // 'unpaid' | 'partial' | 'paid' | 'refunded'
    subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    couponCode: text('coupon_code'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    serviceChargeAmount: numeric('service_charge_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    deliveryFee: numeric('delivery_fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    paidAmount: numeric('paid_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    notes: text('notes').default(''),
    cancellationReason: text('cancellation_reason'),
    publicTrackingToken: text('public_tracking_token').notNull().unique(),
    inventoryDeducted: boolean('inventory_deducted').notNull().default(false),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    registerSessionId: integer('register_session_id').references(() => registerSessions.id),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('idx_orders_restaurant').on(t.restaurantId),
    index('idx_orders_branch_status').on(t.branchId, t.status),
    index('idx_orders_created').on(t.createdAt),
  ]
);

export const orderItems = pgTable(
  'order_items',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id').references(() => menuProducts.id, { onDelete: 'set null' }),
    productNameSnapshot: text('product_name_snapshot').notNull(),
    unitPriceSnapshot: numeric('unit_price_snapshot', { precision: 12, scale: 2 }).notNull(),
    quantity: integer('quantity').notNull().default(1),
    variationSnapshotJson: jsonb('variation_snapshot_json').$type<{ name: string; priceDelta: number } | null>(),
    addonsSnapshotJson: jsonb('addons_snapshot_json').$type<Array<{ name: string; price: number }>>().notNull().default([]),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
    notes: text('notes').default(''),
    recipeCostSnapshot: numeric('recipe_cost_snapshot', { precision: 12, scale: 2 }).notNull().default('0.00'),
  },
  (t) => [index('idx_order_items_order').on(t.orderId)]
);

export const orderPayments = pgTable(
  'order_payments',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    registerSessionId: integer('register_session_id').references(() => registerSessions.id),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    method: text('method').notNull().default('cash'), // 'cash' | 'card' | 'bank_transfer' | 'digital' | 'split'
    reference: text('reference').default(''),
    idempotencyKey: text('idempotency_key').unique(),
    status: text('status').notNull().default('completed'), // 'completed' | 'pending' | 'refunded' | 'void'
    recordedByUserId: integer('recorded_by_user_id').references(() => users.id),
    paidAt: timestamp('paid_at').notNull().defaultNow(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_order_payments_restaurant').on(t.restaurantId), index('idx_order_payments_order').on(t.orderId)]
);

export const orderRefunds = pgTable(
  'order_refunds',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    paymentId: integer('payment_id').references(() => orderPayments.id),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    method: text('method').notNull().default('cash'),
    reason: text('reason').notNull(),
    recordedByUserId: integer('recorded_by_user_id').references(() => users.id),
    registerSessionId: integer('register_session_id').references(() => registerSessions.id),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_refunds_restaurant').on(t.restaurantId)]
);

export const kitchenStatusHistory = pgTable(
  'kitchen_status_history',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    fromStatus: text('from_status').default(''),
    toStatus: text('to_status').notNull(),
    changedByUserId: integer('changed_by_user_id').references(() => users.id),
    note: text('note').default(''),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_kds_history_order').on(t.orderId)]
);

export const deliveryZones = pgTable(
  'delivery_zones',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    fee: numeric('fee', { precision: 12, scale: 2 }).notNull().default('0.00'),
    minOrderAmount: numeric('min_order_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    estimatedMinutes: integer('estimated_minutes').notNull().default(40),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [index('idx_delivery_zones_restaurant').on(t.restaurantId)]
);

export const deliveries = pgTable(
  'deliveries',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    zoneId: integer('zone_id').references(() => deliveryZones.id),
    customerAddress: text('customer_address').notNull(),
    deliveryInstructions: text('delivery_instructions').default(''),
    driverName: text('driver_name').default(''),
    driverPhone: text('driver_phone').default(''),
    estimatedMinutes: integer('estimated_minutes').notNull().default(40),
    status: text('status').notNull().default('pending'), // pending | accepted | preparing | ready | assigned | out_for_delivery | delivered | failed | cancelled
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_deliveries_restaurant').on(t.restaurantId)]
);

// ============================================================================
// EXPENSES, STAFF, ENGAGEMENT, INTEGRATIONS, SUPPORT, AUDIT, FILES
// ============================================================================

export const expenseCategories = pgTable(
  'expense_categories',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_exp_cat_restaurant').on(t.restaurantId)]
);

export const expenses = pgTable(
  'expenses',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    categoryId: integer('category_id')
      .references(() => expenseCategories.id)
      .notNull(),
    registerSessionId: integer('register_session_id').references(() => registerSessions.id),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    expenseDate: timestamp('expense_date').notNull().defaultNow(),
    description: text('description').notNull(),
    paymentMethod: text('payment_method').notNull().default('cash'),
    receiptFileUrl: text('receipt_file_url').default(''),
    approvalStatus: text('approval_status').notNull().default('approved'), // 'pending' | 'approved' | 'rejected'
    recordedByUserId: integer('recorded_by_user_id').references(() => users.id),
    approvedByUserId: integer('approved_by_user_id').references(() => users.id),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_expenses_restaurant').on(t.restaurantId)]
);

export const staffShifts = pgTable(
  'staff_shifts',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    shiftDate: text('shift_date').notNull(), // YYYY-MM-DD
    startTime: text('start_time').notNull(), // HH:mm
    endTime: text('end_time').notNull(), // HH:mm
    roleLabel: text('role_label').default('Staff'),
    notes: text('notes').default(''),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_shifts_restaurant').on(t.restaurantId)]
);

export const attendanceLogs = pgTable(
  'attendance_logs',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    clockInAt: timestamp('clock_in_at').notNull().defaultNow(),
    breakStartAt: timestamp('break_start_at'),
    breakEndAt: timestamp('break_end_at'),
    totalBreakMinutes: integer('total_break_minutes').notNull().default(0),
    clockOutAt: timestamp('clock_out_at'),
    status: text('status').notNull().default('clocked_in'), // 'clocked_in' | 'on_break' | 'clocked_out'
    notes: text('notes').default(''),
  },
  (t) => [index('idx_attendance_restaurant').on(t.restaurantId)]
);

export const loyaltyAccounts = pgTable(
  'loyalty_accounts',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    customerId: integer('customer_id')
      .references(() => customers.id, { onDelete: 'cascade' })
      .notNull(),
    pointsBalance: integer('points_balance').notNull().default(0),
    lifetimePoints: integer('lifetime_points').notNull().default(0),
    tier: text('tier').notNull().default('Member'),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uq_loyalty_customer').on(t.restaurantId, t.customerId)]
);

export const loyaltyTransactions = pgTable(
  'loyalty_transactions',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: integer('account_id')
      .references(() => loyaltyAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    orderId: integer('order_id').references(() => orders.id),
    pointsDelta: integer('points_delta').notNull(),
    type: text('type').notNull(), // 'earn' | 'redeem' | 'adjust'
    description: text('description').default(''),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_loyalty_tx_account').on(t.accountId)]
);

export const coupons = pgTable(
  'coupons',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id').references(() => branches.id),
    code: text('code').notNull(),
    discountType: text('discount_type').notNull().default('percentage'), // 'percentage' | 'fixed'
    discountValue: numeric('discount_value', { precision: 12, scale: 2 }).notNull(),
    minOrderAmount: numeric('min_order_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    maxUses: integer('max_uses'),
    usedCount: integer('used_count').notNull().default(0),
    validFrom: timestamp('valid_from'),
    validUntil: timestamp('valid_until'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uq_restaurant_coupon_code').on(t.restaurantId, t.code)]
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id').references(() => restaurants.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull().default('order'), // order | kds | reservation | low_stock | subscription | payment | staff | support
    title: text('title').notNull(),
    message: text('message').notNull(),
    isRead: boolean('is_read').notNull().default(false),
    linkPath: text('link_path').default(''),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_notifications_restaurant').on(t.restaurantId)]
);

export const whatsappSettings = pgTable('whatsapp_settings', {
  id: serial('id').primaryKey(),
  restaurantId: integer('restaurant_id')
    .references(() => restaurants.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  providerName: text('provider_name').notNull().default('Meta Cloud API'),
  phoneNumberId: text('phone_number_id').default(''),
  businessAccountId: text('business_account_id').default(''),
  isConfigured: boolean('is_configured').notNull().default(false),
  connectionStatus: text('connection_status').notNull().default('disconnected'), // 'disconnected' | 'connected' | 'error'
  accessTokenSecret: text('access_token_secret').default(''), // Never serialized to API responses
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const messageTemplates = pgTable(
  'message_templates',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id')
      .references(() => restaurants.id, { onDelete: 'cascade' })
      .notNull(),
    eventKey: text('event_key').notNull(),
    name: text('name').notNull(),
    bodyTemplate: text('body_template').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_msg_templates_restaurant').on(t.restaurantId)]
);

export const supportTickets = pgTable(
  'support_tickets',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id').references(() => restaurants.id, { onDelete: 'cascade' }),
    createdByUserId: integer('created_by_user_id')
      .references(() => users.id)
      .notNull(),
    assignedToUserId: integer('assigned_to_user_id').references(() => users.id),
    subject: text('subject').notNull(),
    category: text('category').notNull().default('technical'),
    priority: text('priority').notNull().default('medium'), // low | medium | high | urgent
    status: text('status').notNull().default('open'), // open | in_progress | waiting | resolved | closed
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_support_restaurant').on(t.restaurantId)]
);

export const supportMessages = pgTable(
  'support_messages',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id')
      .references(() => supportTickets.id, { onDelete: 'cascade' })
      .notNull(),
    senderUserId: integer('sender_user_id')
      .references(() => users.id)
      .notNull(),
    message: text('message').notNull(),
    isInternalNote: boolean('is_internal_note').notNull().default(false),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_support_msgs_ticket').on(t.ticketId)]
);

export const platformAuditLogs = pgTable(
  'platform_audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id),
    restaurantId: integer('restaurant_id').references(() => restaurants.id, { onDelete: 'set null' }),
    branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').default(''),
    reference: text('reference').default(''),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text('ip_address').default(''),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_audit_restaurant').on(t.restaurantId), index('idx_audit_created').on(t.createdAt)]
);

export const uploadedFiles = pgTable(
  'uploaded_files',
  {
    id: serial('id').primaryKey(),
    restaurantId: integer('restaurant_id').references(() => restaurants.id, { onDelete: 'cascade' }),
    uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id),
    category: text('category').notNull().default('menu_image'),
    originalName: text('original_name').notNull(),
    storedFilename: text('stored_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    storageDriver: text('storage_driver').notNull().default('local'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_uploads_restaurant').on(t.restaurantId)]
);
