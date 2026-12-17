import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateFinancialSummary, calculatePosTotals } from '../src/server/constants.ts';
import { hashPassword, sanitizeFilename, verifyPassword } from '../src/server/security.ts';

test('calculatePosTotals computes tax-exclusive pricing, service charge, and discounts accurately', () => {
  const res = calculatePosTotals({
    lines: [
      { unitPrice: 1000, variationDelta: 200, addonsTotal: 150, quantity: 2 },
      { unitPrice: 500, variationDelta: 0, addonsTotal: 0, quantity: 1 },
    ],
    discountAmount: 200,
    taxRatePercent: 16,
    serviceChargePercent: 5,
    taxInclusive: false,
    deliveryFee: 100,
  });

  // Lines: (1350 * 2) + 500 = 3200; discount 200 => taxable = 3000
  assert.equal(res.subtotal, 3200);
  assert.equal(res.discountAmount, 200);
  assert.equal(res.taxableAmount, 3000);
  assert.equal(res.taxAmount, 480);
  assert.equal(res.serviceChargeAmount, 150);
  assert.equal(res.deliveryFee, 100);
  assert.equal(res.totalAmount, 3730);
});

test('calculatePosTotals extracts tax correctly when taxInclusive is true', () => {
  const res = calculatePosTotals({
    lines: [{ unitPrice: 1160, variationDelta: 0, addonsTotal: 0, quantity: 1 }],
    discountAmount: 0,
    taxRatePercent: 16,
    serviceChargePercent: 0,
    taxInclusive: true,
  });

  assert.equal(res.subtotal, 1160);
  assert.equal(res.taxAmount, 160);
  assert.equal(res.taxableAmount, 1000);
  assert.equal(res.totalAmount, 1160);
});

test('calculateFinancialSummary implements Net Sales, Gross Profit, and Operating Profit formulas', () => {
  const summary = calculateFinancialSummary({
    grossSales: 50000,
    discounts: 2000,
    taxCollected: 6000,
    refunds: 1000,
    cogs: 14000,
    operatingExpenses: 8000,
    taxInclusive: true,
  });

  // Net Sales excl tax = 50000 - 2000 - 1000 - 6000 = 41000
  assert.equal(summary.netSalesExclTax, 41000);
  assert.equal(summary.netSalesInclTax, 47000);
  assert.equal(summary.estimatedGrossProfit, 27000);
  assert.equal(summary.estimatedOperatingProfit, 19000);
});

test('hashPassword and verifyPassword use salted scrypt hashes and reject wrong passwords', () => {
  const hash = hashPassword('StrongPass!2026');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPassword('StrongPass!2026', hash), true);
  assert.equal(verifyPassword('WrongPass!2026', hash), false);
});

test('sanitizeFilename strips traversal paths safely', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('receipt image (1).png'), 'receipt_image__1_.png');
});
