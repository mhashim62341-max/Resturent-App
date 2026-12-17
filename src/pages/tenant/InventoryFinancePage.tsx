import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Printer, Receipt, ShoppingBag, Utensils, Warehouse } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { apiFetch, formatDateTime, formatMoney } from '../../lib/api.ts';
import { AppShell } from '../../components/layout/AppShell.tsx';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  PageHeader,
  Select,
  StatusText,
} from '../../components/ui/Primitives.tsx';

export function InventoryFinancePage() {
  const { activeTenant, hasPermission } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const restaurantId = activeTenant?.restaurantId;
  const currency = activeTenant?.currency ?? 'PKR';

  const [tab, setTab] = useState<'inventory' | 'recipes' | 'suppliers' | 'expenses' | 'reports'>('inventory');
  const [branchFilter, setBranchFilter] = useState('');
  const [fromDate, setFromDate] = useState(() => new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Modals
  const [itemModal, setItemModal] = useState(false);
  const [adjustModal, setAdjustModal] = useState(false);
  const [transferModal, setTransferModal] = useState(false);
  const [recipeModal, setRecipeModal] = useState(false);
  const [supplierModal, setSupplierModal] = useState(false);
  const [poModal, setPoModal] = useState(false);
  const [expenseModal, setExpenseModal] = useState(false);

  // Forms
  const [iName, setIName] = useState('');
  const [iCat, setICat] = useState('Pantry');
  const [iUnit, setIUnit] = useState('kg');
  const [iCost, setICost] = useState('500');
  const [iMin, setIMin] = useState('5');
  const [iOpenQty, setIOpenQty] = useState('20');
  const [iBranch, setIBranch] = useState('');

  const [adjBranch, setAdjBranch] = useState('');
  const [adjItem, setAdjItem] = useState('');
  const [adjType, setAdjType] = useState<'adjustment_in' | 'adjustment_out' | 'waste'>('waste');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('');

  const [trFrom, setTrFrom] = useState('');
  const [trTo, setTrTo] = useState('');
  const [trItem, setTrItem] = useState('');
  const [trQty, setTrQty] = useState('1');

  const [recProdId, setRecProdId] = useState('');
  const [recYield, setRecYield] = useState('1');
  const [recIngs, setRecIngs] = useState<Array<{ inventoryItemId: string; quantity: string; unit: string }>>([]);

  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supContact, setSupContact] = useState('');

  const [poBranch, setPoBranch] = useState('');
  const [poSup, setPoSup] = useState('');
  const [poItem, setPoItem] = useState('');
  const [poQty, setPoQty] = useState('10');
  const [poCost, setPoCost] = useState('500');

  const [expBranch, setExpBranch] = useState('');
  const [expCat, setExpCat] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDesc, setExpDesc] = useState('');
  const [expMethod, setExpMethod] = useState<'cash' | 'card' | 'bank_transfer'>('cash');

  const branchesQuery = useQuery({
    queryKey: ['branches', restaurantId],
    queryFn: () => apiFetch<{ branches: Array<{ id: number; name: string }> }>(`/api/t/${restaurantId}/branches`),
    enabled: Boolean(restaurantId),
  });

  const inventoryQuery = useQuery({
    queryKey: ['inventory', restaurantId, branchFilter],
    queryFn: () =>
      apiFetch<{
        items: Array<{ id: number; name: string; category: string; unit: string; costPerUnit: string; minStockLevel: string }>;
        balances: Array<{ balance: { id: number; branchId: number; inventoryItemId: number; quantity: string }; branchName: string }>;
        movements: Array<{
          movement: { id: number; movementType: string; quantityDelta: string; balanceAfter: string; reason: string; createdAt: string };
          itemName: string;
          unit: string;
          branchName: string;
        }>;
      }>(`/api/t/${restaurantId}/inventory${branchFilter ? `?branchId=${branchFilter}` : ''}`),
    enabled: Boolean(restaurantId),
  });

  const menuQuery = useQuery({
    queryKey: ['menu', restaurantId],
    queryFn: () => apiFetch<{ products: Array<{ id: number; name: string }> }>(`/api/t/${restaurantId}/menu`),
    enabled: Boolean(restaurantId && tab === 'recipes'),
  });

  const recipesQuery = useQuery({
    queryKey: ['recipes', restaurantId],
    queryFn: () =>
      apiFetch<{
        recipes: Array<{
          id: number;
          productId: number;
          productName: string;
          sellingPrice: number;
          costPerServing: number;
          foodCostPercent: number;
          grossMargin: number;
          ingredients: Array<{ id: number; itemName: string; quantity: string; unit: string; lineCost: number }>;
        }>;
      }>(`/api/t/${restaurantId}/recipes`),
    enabled: Boolean(restaurantId && tab === 'recipes'),
  });

  const suppliersQuery = useQuery({
    queryKey: ['suppliers', restaurantId],
    queryFn: () =>
      apiFetch<{
        suppliers: Array<{ id: number; name: string; contactPerson: string; phone: string; outstandingBalance: string }>;
        purchaseOrders: Array<{
          id: number;
          poNumber: string;
          status: string;
          totalCost: string;
          supplierName: string;
          branchName: string;
          items: Array<{ item: { id: number; orderedQty: string; receivedQty: string }; itemName: string; unit: string }>;
        }>;
      }>(`/api/t/${restaurantId}/suppliers`),
    enabled: Boolean(restaurantId && tab === 'suppliers'),
  });

  const expensesQuery = useQuery({
    queryKey: ['expenses', restaurantId],
    queryFn: () =>
      apiFetch<{
        categories: Array<{ id: number; name: string }>;
        expenses: Array<{
          expense: { id: number; amount: string; description: string; paymentMethod: string; expenseDate: string };
          categoryName: string;
          branchName: string;
        }>;
      }>(`/api/t/${restaurantId}/expenses`),
    enabled: Boolean(restaurantId && tab === 'expenses'),
  });

  const reportQuery = useQuery({
    queryKey: ['financial-report', restaurantId, branchFilter, fromDate, toDate],
    queryFn: () =>
      apiFetch<{
        summary: {
          grossSales: number;
          discounts: number;
          taxCollected: number;
          refunds: number;
          netSalesExclTax: number;
          netSalesInclTax: number;
          cogs: number;
          estimatedGrossProfit: number;
          operatingExpenses: number;
          estimatedOperatingProfit: number;
        };
        paymentMethods: Array<{ method: string; amount: number }>;
        productPerformance: Array<{ name: string; qty: number; revenue: number; cogs: number }>;
        branchPerformance: Array<{ branchId: number; branchName: string; orderCount: number; sales: number }>;
        orderCount: number;
      }>(
        `/api/t/${restaurantId}/reports/financial?from=${fromDate}&to=${toDate}T23:59:59${
          branchFilter ? `&branchId=${branchFilter}` : ''
        }`
      ),
    enabled: Boolean(restaurantId && tab === 'reports'),
  });

  const branches = branchesQuery.data?.branches ?? [];
  const items = inventoryQuery.data?.items ?? [];
  const balances = inventoryQuery.data?.balances ?? [];

  const saveInventoryItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/inventory/items`, {
      method: 'POST',
      body: JSON.stringify({
        name: iName,
        category: iCat,
        unit: iUnit,
        costPerUnit: Number(iCost),
        minStockLevel: Number(iMin),
        branchId: Number(iBranch || branches[0]?.id),
        openingQty: Number(iOpenQty),
      }),
    });
    pushToast({ type: 'success', title: 'Inventory item added' });
    setItemModal(false);
    setIName('');
    qc.invalidateQueries({ queryKey: ['inventory', restaurantId] });
  };

  const submitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/inventory/adjust`, {
      method: 'POST',
      body: JSON.stringify({
        branchId: Number(adjBranch || branches[0]?.id),
        inventoryItemId: Number(adjItem || items[0]?.id),
        movementType: adjType,
        quantity: Number(adjQty),
        reason: adjReason,
      }),
    });
    pushToast({ type: 'success', title: 'Stock adjusted' });
    setAdjustModal(false);
    setAdjReason('');
    qc.invalidateQueries({ queryKey: ['inventory', restaurantId] });
  };

  const submitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    try {
      await apiFetch(`/api/t/${restaurantId}/inventory/transfer`, {
        method: 'POST',
        body: JSON.stringify({
          fromBranchId: Number(trFrom),
          toBranchId: Number(trTo),
          inventoryItemId: Number(trItem || items[0]?.id),
          quantity: Number(trQty),
        }),
      });
      pushToast({ type: 'success', title: 'Stock transferred between branches' });
      setTransferModal(false);
      qc.invalidateQueries({ queryKey: ['inventory', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Transfer failed', message: err instanceof Error ? err.message : '' });
    }
  };

  const saveRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/recipes`, {
      method: 'POST',
      body: JSON.stringify({
        productId: Number(recProdId),
        yieldServings: Number(recYield) || 1,
        ingredients: recIngs.map((i) => ({
          inventoryItemId: Number(i.inventoryItemId),
          quantity: Number(i.quantity),
          unit: i.unit || 'kg',
        })),
      }),
    });
    pushToast({ type: 'success', title: 'Recipe & costing saved' });
    setRecipeModal(false);
    qc.invalidateQueries({ queryKey: ['recipes', restaurantId] });
  };

  const saveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/suppliers`, {
      method: 'POST',
      body: JSON.stringify({ name: supName, phone: supPhone, contactPerson: supContact }),
    });
    pushToast({ type: 'success', title: 'Supplier added' });
    setSupplierModal(false);
    setSupName('');
    qc.invalidateQueries({ queryKey: ['suppliers', restaurantId] });
  };

  const savePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/purchase-orders`, {
      method: 'POST',
      body: JSON.stringify({
        branchId: Number(poBranch || branches[0]?.id),
        supplierId: Number(poSup || suppliersQuery.data?.suppliers[0]?.id),
        items: [{ inventoryItemId: Number(poItem || items[0]?.id), orderedQty: Number(poQty), unitCost: Number(poCost) }],
      }),
    });
    pushToast({ type: 'success', title: 'Purchase order created' });
    setPoModal(false);
    qc.invalidateQueries({ queryKey: ['suppliers', restaurantId] });
  };

  const receivePo = async (po: { id: number; items: Array<{ item: { id: number; orderedQty: string; receivedQty: string } }> }) => {
    if (!restaurantId) return;
    const remainingItems = po.items
      .map((i) => ({
        purchaseItemId: i.item.id,
        receiveQty: Math.max(0, Number(i.item.orderedQty) - Number(i.item.receivedQty)),
      }))
      .filter((i) => i.receiveQty > 0);
    if (remainingItems.length === 0) return;

    try {
      await apiFetch(`/api/t/${restaurantId}/purchase-orders/${po.id}/receive`, {
        method: 'POST',
        body: JSON.stringify({ items: remainingItems }),
      });
      pushToast({ type: 'success', title: 'Goods received & stock updated' });
      qc.invalidateQueries({ queryKey: ['suppliers', restaurantId] });
      qc.invalidateQueries({ queryKey: ['inventory', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Receive failed', message: err instanceof Error ? err.message : '' });
    }
  };

  const saveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/expenses`, {
      method: 'POST',
      body: JSON.stringify({
        branchId: Number(expBranch || branches[0]?.id),
        categoryId: Number(expCat || expensesQuery.data?.categories[0]?.id),
        amount: Number(expAmount),
        description: expDesc,
        paymentMethod: expMethod,
      }),
    });
    pushToast({ type: 'success', title: 'Expense recorded' });
    setExpenseModal(false);
    setExpAmount('');
    setExpDesc('');
    qc.invalidateQueries({ queryKey: ['expenses', restaurantId] });
  };

  const downloadCsvReport = () => {
    const r = reportQuery.data;
    if (!r) return;
    const lines = [
      'Metric,Amount',
      `Gross Sales,${r.summary.grossSales}`,
      `Discounts,${r.summary.discounts}`,
      `Refunds,${r.summary.refunds}`,
      `Tax Collected,${r.summary.taxCollected}`,
      `Net Sales Excl Tax,${r.summary.netSalesExclTax}`,
      `Net Sales Incl Tax,${r.summary.netSalesInclTax}`,
      `COGS,${r.summary.cogs}`,
      `Estimated Gross Profit,${r.summary.estimatedGrossProfit}`,
      `Operating Expenses,${r.summary.operatingExpenses}`,
      `Estimated Operating Profit,${r.summary.estimatedOperatingProfit}`,
      '',
      'Product,Qty Sold,Revenue,COGS',
      ...r.productPerformance.map((p) => `"${p.name}",${p.qty},${p.revenue},${p.cogs}`),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `financial-report-${fromDate}-to-${toDate}.csv`;
    a.click();
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Inventory, Recipes, Purchasing & Finance"
          subtitle="Track ingredient stock ledgers, dish food costing, supplier POs, expenses, and margin statements."
          actions={
            <div className="flex bg-slate-100 p-1 rounded-lg flex-wrap">
              {[
                { key: 'inventory', label: 'Inventory', icon: Warehouse },
                { key: 'recipes', label: 'Recipes & Costing', icon: Utensils },
                { key: 'suppliers', label: 'Suppliers & POs', icon: ShoppingBag },
                { key: 'expenses', label: 'Expenses', icon: Receipt },
                { key: 'reports', label: 'Financial Reports', icon: Download },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key as typeof tab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 cursor-pointer ${
                    tab === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <t.icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              ))}
            </div>
          }
        />

        {/* INVENTORY TAB */}
        {tab === 'inventory' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="w-60">
                <Select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)}>
                  <option value="">All Branches</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </div>
              {hasPermission('inventory:manage') && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setAdjustModal(true)}>
                    Adjust / Waste
                  </Button>
                  {branches.length > 1 && (
                    <Button size="sm" variant="outline" onClick={() => setTransferModal(true)}>
                      Inter-Branch Transfer
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setItemModal(true)}>
                    <Plus className="w-4 h-4" /> Add Ingredient
                  </Button>
                </div>
              )}
            </div>

            <Card className="overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Branch Stock Levels</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3 font-medium">Ingredient</th>
                      <th className="text-left px-4 py-3 font-medium">Branch</th>
                      <th className="text-right px-4 py-3 font-medium">On Hand</th>
                      <th className="text-right px-4 py-3 font-medium">Min Level</th>
                      <th className="text-right px-4 py-3 font-medium">Unit Cost</th>
                      <th className="text-right px-4 py-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((item) => {
                      const itemBals = balances.filter((b) => b.balance.inventoryItemId === item.id);
                      if (itemBals.length === 0) {
                        return (
                          <tr key={item.id}>
                            <td className="px-4 py-3 font-medium text-slate-900">{item.name}</td>
                            <td className="px-4 py-3 text-xs text-slate-500">—</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">0 {item.unit}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">{item.minStockLevel}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">{formatMoney(item.costPerUnit, currency)}</td>
                            <td className="px-4 py-3 text-right"><StatusText status="failed" label="Out of Stock" /></td>
                          </tr>
                        );
                      }
                      return itemBals.map((b) => {
                        const low = Number(b.balance.quantity) <= Number(item.minStockLevel);
                        return (
                          <tr key={b.balance.id}>
                            <td className="px-4 py-3 font-medium text-slate-900">{item.name}</td>
                            <td className="px-4 py-3 text-xs text-slate-600">{b.branchName}</td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">
                              {Number(b.balance.quantity).toFixed(2)} {item.unit}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">
                              {Number(item.minStockLevel).toFixed(1)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              {formatMoney(item.costPerUnit, currency)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <StatusText status={low ? 'partial' : 'active'} label={low ? 'Low Stock' : 'Healthy'} />
                            </td>
                          </tr>
                        );
                      });
                    })}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Stock Movement Ledger</h3>
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {(inventoryQuery.data?.movements ?? []).map((m) => (
                  <div key={m.movement.id} className="py-2 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-medium text-slate-900">
                        {m.itemName} · {m.movement.movementType.replace(/_/g, ' ')} ({m.branchName})
                      </p>
                      <p className="text-slate-500">{m.movement.reason} · {formatDateTime(m.movement.createdAt)}</p>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <p className={Number(m.movement.quantityDelta) >= 0 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                        {Number(m.movement.quantityDelta) >= 0 ? '+' : ''}
                        {Number(m.movement.quantityDelta).toFixed(2)} {m.unit}
                      </p>
                      <p className="text-slate-400">Bal: {Number(m.movement.balanceAfter).toFixed(2)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}

        {/* RECIPES & COSTING TAB */}
        {tab === 'recipes' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              {hasPermission('recipes:manage') && (
                <Button
                  size="sm"
                  onClick={() => {
                    setRecProdId(String(menuQuery.data?.products[0]?.id ?? ''));
                    setRecIngs([{ inventoryItemId: String(items[0]?.id ?? ''), quantity: '0.25', unit: items[0]?.unit || 'kg' }]);
                    setRecipeModal(true);
                  }}
                >
                  <Plus className="w-4 h-4" /> Define / Update Recipe
                </Button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(recipesQuery.data?.recipes ?? []).map((r) => (
                <Card key={r.id} className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">{r.productName}</h3>
                      <p className="text-xs text-slate-500">
                        Menu Price: <span className="font-mono">{formatMoney(r.sellingPrice, currency)}</span>
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums text-xs">
                      <p className="font-semibold text-slate-900">Cost: {formatMoney(r.costPerServing, currency)}</p>
                      <p className={r.foodCostPercent > 40 ? 'text-amber-700' : 'text-emerald-700'}>
                        Food Cost: {r.foodCostPercent}% · Margin {formatMoney(r.grossMargin, currency)}
                      </p>
                    </div>
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {r.ingredients.map((i) => (
                      <div key={i.id} className="flex justify-between text-slate-600">
                        <span>
                          {i.itemName} ({Number(i.quantity).toFixed(3)} {i.unit})
                        </span>
                        <span className="font-mono tabular-nums">{formatMoney(i.lineCost, currency)}</span>
                      </div>
                    ))}
                  </div>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* SUPPLIERS & PURCHASING TAB */}
        {tab === 'suppliers' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-4 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Suppliers</h3>
                {hasPermission('suppliers:manage') && (
                  <Button size="sm" variant="outline" onClick={() => setSupplierModal(true)}>
                    <Plus className="w-3.5 h-3.5" /> Add
                  </Button>
                )}
              </div>
              <div className="divide-y divide-slate-100">
                {(suppliersQuery.data?.suppliers ?? []).map((s) => (
                  <div key={s.id} className="py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-slate-900">{s.name}</p>
                      <span className="font-mono text-amber-700 tabular-nums">
                        Due: {formatMoney(s.outstandingBalance, currency)}
                      </span>
                    </div>
                    <p className="text-slate-500">{s.contactPerson} · {s.phone}</p>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="lg:col-span-8 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Purchase Orders & Goods Receipt</h3>
                {hasPermission('suppliers:manage') && (
                  <Button size="sm" onClick={() => setPoModal(true)}>
                    <Plus className="w-4 h-4" /> Create Purchase Order
                  </Button>
                )}
              </div>
              <div className="divide-y divide-slate-100">
                {(suppliersQuery.data?.purchaseOrders ?? []).map((po) => (
                  <div key={po.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-900">{po.poNumber}</span>
                        <StatusText status={po.status} />
                        <span className="text-slate-500">· {po.supplierName} ({po.branchName})</span>
                      </div>
                      <p className="text-slate-500 mt-1">
                        {po.items.map((pi) => `${pi.itemName}: ${Number(pi.item.receivedQty)}/${Number(pi.item.orderedQty)} ${pi.unit}`).join(', ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold tabular-nums">{formatMoney(po.totalCost, currency)}</span>
                      {po.status !== 'received' && po.status !== 'cancelled' && (
                        <Button size="sm" onClick={() => receivePo(po)}>
                          Receive Goods
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}

        {/* EXPENSES TAB */}
        {tab === 'expenses' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              {hasPermission('expenses:manage') && (
                <Button size="sm" onClick={() => setExpenseModal(true)}>
                  <Plus className="w-4 h-4" /> Record Expense
                </Button>
              )}
            </div>
            <Card className="overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium">Description</th>
                    <th className="text-left px-4 py-3 font-medium">Category & Branch</th>
                    <th className="text-left px-4 py-3 font-medium">Method & Date</th>
                    <th className="text-right px-4 py-3 font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(expensesQuery.data?.expenses ?? []).map((row) => (
                    <tr key={row.expense.id}>
                      <td className="px-4 py-3 font-medium text-slate-900">{row.expense.description}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {row.categoryName} · {row.branchName}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 capitalize">
                        {row.expense.paymentMethod.replace('_', ' ')} · {formatDateTime(row.expense.expenseDate)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-red-700">
                        -{formatMoney(row.expense.amount, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        )}

        {/* FINANCIAL REPORTS TAB */}
        {tab === 'reports' && (
          <div className="space-y-5">
            <Card className="p-4 flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap gap-3">
                <Input label="From" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                <Input label="To" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
                <Select label="Branch" value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)}>
                  <option value="">All Branches</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={downloadCsvReport}>
                  <Download className="w-4 h-4" /> Export CSV
                </Button>
                <Button size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer className="w-4 h-4" /> Print Report
                </Button>
              </div>
            </Card>

            {reportQuery.data && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
                  {[
                    { label: 'Gross Sales', val: reportQuery.data.summary.grossSales },
                    { label: 'Net Sales (Excl Tax)', val: reportQuery.data.summary.netSalesExclTax },
                    { label: 'Estimated COGS', val: reportQuery.data.summary.cogs },
                    { label: 'Operating Expenses', val: reportQuery.data.summary.operatingExpenses },
                    { label: 'Operating Profit', val: reportQuery.data.summary.estimatedOperatingProfit },
                  ].map((m) => (
                    <Card key={m.label} className="p-4">
                      <p className="text-xs text-slate-500">{m.label}</p>
                      <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                        {formatMoney(m.val, currency)}
                      </p>
                    </Card>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <Card className="p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900">Product Profit & Revenue</h3>
                    <div className="divide-y divide-slate-100">
                      {reportQuery.data.productPerformance.map((p) => (
                        <div key={p.name} className="py-2 flex items-center justify-between text-xs">
                          <span>{p.name} ({p.qty}x)</span>
                          <span className="font-mono tabular-nums">
                            Rev {formatMoney(p.revenue, currency)} · COGS {formatMoney(p.cogs, currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </Card>

                  <Card className="p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900">Branch Sales & Payment Mix</h3>
                    <div className="divide-y divide-slate-100">
                      {reportQuery.data.branchPerformance.map((b) => (
                        <div key={b.branchId} className="py-2 flex items-center justify-between text-xs">
                          <span>{b.branchName} ({b.orderCount} orders)</span>
                          <span className="font-mono font-semibold tabular-nums">{formatMoney(b.sales, currency)}</span>
                        </div>
                      ))}
                      {reportQuery.data.paymentMethods.map((pm) => (
                        <div key={pm.method} className="py-2 flex items-center justify-between text-xs text-slate-600">
                          <span className="uppercase">{pm.method}</span>
                          <span className="font-mono tabular-nums">{formatMoney(pm.amount, currency)}</span>
                        </div>
                      ))}
                    </div>
                  </Card>
                </div>
              </>
            )}
          </div>
        )}

        {/* Modals */}
        <Modal open={itemModal} onClose={() => setItemModal(false)} title="Add Inventory Ingredient">
          <form onSubmit={saveInventoryItem} className="space-y-3">
            <Input label="Ingredient Name" required value={iName} onChange={(e) => setIName(e.target.value)} />
            <div className="grid grid-cols-3 gap-2">
              <Input label="Category" value={iCat} onChange={(e) => setICat(e.target.value)} />
              <Input label="Unit" value={iUnit} onChange={(e) => setIUnit(e.target.value)} />
              <Input label="Cost / Unit" type="number" step="0.01" value={iCost} onChange={(e) => setICost(e.target.value)} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Select label="Opening Branch" value={iBranch} onChange={(e) => setIBranch(e.target.value)}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
              <Input label="Opening Qty" type="number" step="0.01" value={iOpenQty} onChange={(e) => setIOpenQty(e.target.value)} />
              <Input label="Min Stock Alert" type="number" step="0.01" value={iMin} onChange={(e) => setIMin(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setItemModal(false)}>Cancel</Button>
              <Button type="submit">Save Ingredient</Button>
            </div>
          </form>
        </Modal>

        <Modal open={adjustModal} onClose={() => setAdjustModal(false)} title="Adjust / Record Waste">
          <form onSubmit={submitAdjustment} className="space-y-3">
            <Select label="Branch" value={adjBranch} onChange={(e) => setAdjBranch(e.target.value)}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
            <Select label="Ingredient" value={adjItem} onChange={(e) => setAdjItem(e.target.value)}>
              {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
            </Select>
            <div className="grid grid-cols-2 gap-3">
              <Select label="Adjustment Type" value={adjType} onChange={(e) => setAdjType(e.target.value as typeof adjType)}>
                <option value="adjustment_in">Stock Count Addition (+)</option>
                <option value="adjustment_out">Manual Deduction (-)</option>
                <option value="waste">Spoilage / Waste (-)</option>
              </Select>
              <Input label="Quantity" type="number" step="0.01" required value={adjQty} onChange={(e) => setAdjQty(e.target.value)} />
            </div>
            <Input label="Audit Reason" required value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="e.g. Spoilage during prep" />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setAdjustModal(false)}>Cancel</Button>
              <Button type="submit">Apply Adjustment</Button>
            </div>
          </form>
        </Modal>

        <Modal open={transferModal} onClose={() => setTransferModal(false)} title="Inter-Branch Stock Transfer">
          <form onSubmit={submitTransfer} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Select label="From Branch" required value={trFrom} onChange={(e) => setTrFrom(e.target.value)}>
                <option value="">Select source</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
              <Select label="To Branch" required value={trTo} onChange={(e) => setTrTo(e.target.value)}>
                <option value="">Select destination</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </div>
            <Select label="Ingredient" value={trItem} onChange={(e) => setTrItem(e.target.value)}>
              {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </Select>
            <Input label="Quantity" type="number" step="0.01" required value={trQty} onChange={(e) => setTrQty(e.target.value)} />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setTransferModal(false)}>Cancel</Button>
              <Button type="submit">Transfer Stock</Button>
            </div>
          </form>
        </Modal>

        <Modal open={recipeModal} onClose={() => setRecipeModal(false)} title="Recipe & Food Costing">
          <form onSubmit={saveRecipe} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Select label="Menu Dish" value={recProdId} onChange={(e) => setRecProdId(e.target.value)}>
                {(menuQuery.data?.products ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
              <Input label="Yield Servings" type="number" step="0.1" value={recYield} onChange={(e) => setRecYield(e.target.value)} />
            </div>
            {recIngs.map((ing, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2">
                <select
                  className="col-span-6 px-2 py-1.5 text-xs border border-slate-200 rounded"
                  value={ing.inventoryItemId}
                  onChange={(e) => {
                    const next = [...recIngs];
                    next[idx].inventoryItemId = e.target.value;
                    setRecIngs(next);
                  }}
                >
                  {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                </select>
                <input
                  type="number"
                  step="0.001"
                  className="col-span-3 px-2 py-1.5 text-xs border border-slate-200 rounded"
                  value={ing.quantity}
                  onChange={(e) => {
                    const next = [...recIngs];
                    next[idx].quantity = e.target.value;
                    setRecIngs(next);
                  }}
                />
                <input
                  className="col-span-2 px-2 py-1.5 text-xs border border-slate-200 rounded"
                  value={ing.unit}
                  onChange={(e) => {
                    const next = [...recIngs];
                    next[idx].unit = e.target.value;
                    setRecIngs(next);
                  }}
                />
                <button
                  type="button"
                  className="col-span-1 text-red-600 text-xs"
                  onClick={() => setRecIngs(recIngs.filter((_, i) => i !== idx))}
                >
                  ×
                </button>
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setRecIngs([...recIngs, { inventoryItemId: String(items[0]?.id ?? ''), quantity: '0.1', unit: 'kg' }])}
            >
              + Add Ingredient
            </Button>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setRecipeModal(false)}>Cancel</Button>
              <Button type="submit">Save Recipe</Button>
            </div>
          </form>
        </Modal>

        <Modal open={supplierModal} onClose={() => setSupplierModal(false)} title="Add Supplier">
          <form onSubmit={saveSupplier} className="space-y-3">
            <Input label="Supplier Name" required value={supName} onChange={(e) => setSupName(e.target.value)} />
            <Input label="Contact Person" value={supContact} onChange={(e) => setSupContact(e.target.value)} />
            <Input label="Phone" value={supPhone} onChange={(e) => setSupPhone(e.target.value)} />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setSupplierModal(false)}>Cancel</Button>
              <Button type="submit">Save Supplier</Button>
            </div>
          </form>
        </Modal>

        <Modal open={poModal} onClose={() => setPoModal(false)} title="Create Purchase Order">
          <form onSubmit={savePo} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Select label="Branch" value={poBranch} onChange={(e) => setPoBranch(e.target.value)}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
              <Select label="Supplier" value={poSup} onChange={(e) => setPoSup(e.target.value)}>
                {(suppliersQuery.data?.suppliers ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </div>
            <Select label="Ingredient" value={poItem} onChange={(e) => setPoItem(e.target.value)}>
              {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
            </Select>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Order Qty" type="number" step="0.01" required value={poQty} onChange={(e) => setPoQty(e.target.value)} />
              <Input label="Unit Cost" type="number" step="0.01" required value={poCost} onChange={(e) => setPoCost(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setPoModal(false)}>Cancel</Button>
              <Button type="submit">Approve & Create PO</Button>
            </div>
          </form>
        </Modal>

        <Modal open={expenseModal} onClose={() => setExpenseModal(false)} title="Record Operating Expense">
          <form onSubmit={saveExpense} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Select label="Branch" value={expBranch} onChange={(e) => setExpBranch(e.target.value)}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
              <Select label="Category" value={expCat} onChange={(e) => setExpCat(e.target.value)}>
                {(expensesQuery.data?.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label={`Amount (${currency})`} type="number" step="0.01" required value={expAmount} onChange={(e) => setExpAmount(e.target.value)} />
              <Select label="Method" value={expMethod} onChange={(e) => setExpMethod(e.target.value as typeof expMethod)}>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="bank_transfer">Bank Transfer</option>
              </Select>
            </div>
            <Input label="Description" required value={expDesc} onChange={(e) => setExpDesc(e.target.value)} placeholder="e.g. Monthly gas utility bill" />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setExpenseModal(false)}>Cancel</Button>
              <Button type="submit">Record Expense</Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}
