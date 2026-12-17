export const ALL_SERVICES = [
  { key: 'pos', label: 'Point of Sale (POS)' },
  { key: 'kds', label: 'Kitchen Display System' },
  { key: 'orders', label: 'Order Management' },
  { key: 'tables', label: 'Table Management' },
  { key: 'qr_ordering', label: 'QR Code Ordering' },
  { key: 'reservations', label: 'Reservations' },
  { key: 'delivery', label: 'Delivery Management' },
  { key: 'menu', label: 'Menu Builder' },
  { key: 'customers', label: 'Customer CRM' },
  { key: 'inventory', label: 'Inventory Control' },
  { key: 'recipes', label: 'Recipes & Food Costing' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'purchasing', label: 'Purchasing & POs' },
  { key: 'expenses', label: 'Expense Tracking' },
  { key: 'reports', label: 'Financial Reports' },
  { key: 'loyalty', label: 'Loyalty & Promotions' },
  { key: 'whatsapp', label: 'WhatsApp Business' },
  { key: 'public_website', label: 'Public Website' },
  { key: 'branches', label: 'Multi-Branch' },
  { key: 'staff', label: 'Staff & Attendance' },
] as const;

export type ServiceKey = (typeof ALL_SERVICES)[number]['key'];

export const ALL_PERMISSIONS = [
  'pos:use',
  'orders:read',
  'orders:manage',
  'orders:refund',
  'kds:view',
  'kds:update',
  'menu:manage',
  'tables:manage',
  'reservations:manage',
  'delivery:manage',
  'customers:manage',
  'inventory:manage',
  'recipes:manage',
  'suppliers:manage',
  'expenses:manage',
  'reports:view',
  'cash_register:manage',
  'cash_register:approve',
  'staff:manage',
  'settings:manage',
  'loyalty:manage',
] as const;

export type PermissionKey = (typeof ALL_PERMISSIONS)[number];

export const DEFAULT_ROLE_TEMPLATES: Array<{
  name: string;
  description: string;
  permissions: PermissionKey[];
}> = [
  {
    name: 'Owner',
    description: 'Full restaurant access across all branches, finance, and settings',
    permissions: [...ALL_PERMISSIONS],
  },
  {
    name: 'Manager',
    description: 'Branch operations, POS, KDS, inventory, expenses, and staff scheduling',
    permissions: [
      'pos:use',
      'orders:read',
      'orders:manage',
      'orders:refund',
      'kds:view',
      'kds:update',
      'menu:manage',
      'tables:manage',
      'reservations:manage',
      'delivery:manage',
      'customers:manage',
      'inventory:manage',
      'recipes:manage',
      'suppliers:manage',
      'expenses:manage',
      'reports:view',
      'cash_register:manage',
      'cash_register:approve',
      'loyalty:manage',
    ],
  },
  {
    name: 'Cashier & Server',
    description: 'POS checkout, table updates, customer orders, and register shift operations',
    permissions: [
      'pos:use',
      'orders:read',
      'orders:manage',
      'tables:manage',
      'reservations:manage',
      'customers:manage',
      'cash_register:manage',
    ],
  },
  {
    name: 'Kitchen Chef',
    description: 'Kitchen Display System queue and preparation status transitions',
    permissions: ['orders:read', 'kds:view', 'kds:update', 'inventory:manage'],
  },
];

export interface PosLineInput {
  unitPrice: number;
  variationDelta: number;
  addonsTotal: number;
  quantity: number;
}

export interface PosCalculationInput {
  lines: PosLineInput[];
  discountAmount?: number;
  taxRatePercent: number;
  serviceChargePercent: number;
  taxInclusive: boolean;
  deliveryFee?: number;
}

export interface PosCalculationResult {
  subtotal: number;
  discountAmount: number;
  taxableAmount: number;
  taxAmount: number;
  serviceChargeAmount: number;
  deliveryFee: number;
  totalAmount: number;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculatePosTotals(input: PosCalculationInput): PosCalculationResult {
  const subtotal = roundMoney(
    input.lines.reduce((acc, line) => {
      const unit = Math.max(0, line.unitPrice + line.variationDelta + line.addonsTotal);
      return acc + unit * Math.max(1, line.quantity);
    }, 0)
  );
  const rawDiscount = Math.max(0, input.discountAmount ?? 0);
  const discountAmount = roundMoney(Math.min(subtotal, rawDiscount));
  const afterDiscount = roundMoney(Math.max(0, subtotal - discountAmount));
  const deliveryFee = roundMoney(Math.max(0, input.deliveryFee ?? 0));
  const serviceChargeAmount = roundMoney(afterDiscount * (Math.max(0, input.serviceChargePercent) / 100));

  let taxAmount = 0;
  let taxableAmount = afterDiscount;

  if (input.taxInclusive) {
    const rate = Math.max(0, input.taxRatePercent) / 100;
    taxAmount = rate > 0 ? roundMoney(afterDiscount - afterDiscount / (1 + rate)) : 0;
    taxableAmount = roundMoney(afterDiscount - taxAmount);
    const totalAmount = roundMoney(afterDiscount + serviceChargeAmount + deliveryFee);
    return {
      subtotal,
      discountAmount,
      taxableAmount,
      taxAmount,
      serviceChargeAmount,
      deliveryFee,
      totalAmount,
    };
  }

  taxAmount = roundMoney(afterDiscount * (Math.max(0, input.taxRatePercent) / 100));
  const totalAmount = roundMoney(afterDiscount + taxAmount + serviceChargeAmount + deliveryFee);
  return {
    subtotal,
    discountAmount,
    taxableAmount,
    taxAmount,
    serviceChargeAmount,
    deliveryFee,
    totalAmount,
  };
}

export interface FinancialSummaryInput {
  grossSales: number;
  discounts: number;
  taxCollected: number;
  refunds: number;
  cogs: number;
  operatingExpenses: number;
  taxInclusive: boolean;
}

export function calculateFinancialSummary(input: FinancialSummaryInput) {
  const grossSales = roundMoney(input.grossSales);
  const discounts = roundMoney(input.discounts);
  const taxCollected = roundMoney(input.taxCollected);
  const refunds = roundMoney(input.refunds);
  const cogs = roundMoney(input.cogs);
  const operatingExpenses = roundMoney(input.operatingExpenses);

  // Net Sales = Gross Sales - Discounts - Refunds (excluding sales tax for margin math)
  const netSalesExclTax = roundMoney(
    input.taxInclusive
      ? grossSales - discounts - refunds - taxCollected
      : grossSales - discounts - refunds
  );
  const netSalesInclTax = roundMoney(netSalesExclTax + taxCollected);
  const estimatedGrossProfit = roundMoney(netSalesExclTax - cogs);
  const estimatedOperatingProfit = roundMoney(estimatedGrossProfit - operatingExpenses);

  return {
    grossSales,
    discounts,
    taxCollected,
    refunds,
    netSalesExclTax,
    netSalesInclTax,
    cogs,
    estimatedGrossProfit,
    operatingExpenses,
    estimatedOperatingProfit,
  };
}
