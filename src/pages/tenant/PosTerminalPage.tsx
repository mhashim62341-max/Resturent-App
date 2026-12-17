import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Minus, Plus, Printer, Search, Trash2, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { apiFetch, formatDateTime, formatMoney } from '../../lib/api.ts';
import { calculatePosTotals } from '../../server/constants.ts';
import { Button, Card, DishImage, Input, Modal, PageHeader, Select } from '../../components/ui/Primitives.tsx';

interface MenuProduct {
  id: number;
  categoryId: number;
  name: string;
  description: string;
  imageUrl: string;
  price: string;
  promoPrice: string | null;
  isAvailable: boolean;
  variations: Array<{ id: number; groupName: string; name: string; priceDelta: string }>;
  addons: Array<{ id: number; name: string; price: string }>;
}

interface CartLine {
  uid: string;
  product: MenuProduct;
  quantity: number;
  variation: { id: number; name: string; priceDelta: number } | null;
  addons: Array<{ id: number; name: string; price: number }>;
  notes: string;
}

export function PosTerminalPage() {
  const { activeTenant } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [selectedCategory, setSelectedCategory] = useState<number | 'all'>('all');
  const [search, setSearch] = useState('');
  const [orderType, setOrderType] = useState<'dine_in' | 'takeaway' | 'delivery'>('dine_in');
  const [branchId, setBranchId] = useState<number>(activeTenant?.defaultBranchId ?? 0);
  const [tableId, setTableId] = useState<number | null>(null);
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [couponCode, setCouponCode] = useState('');
  const [manualDiscount, setManualDiscount] = useState(0);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  const [cart, setCart] = useState<CartLine[]>([]);
  const [configProduct, setConfigProduct] = useState<MenuProduct | null>(null);
  const [chosenVariationId, setChosenVariationId] = useState<number | null>(null);
  const [chosenAddonIds, setChosenAddonIds] = useState<number[]>([]);
  const [itemNote, setItemNote] = useState('');

  // Payment & Receipt State
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payMethod, setPayMethod] = useState<'cash' | 'card' | 'bank_transfer' | 'digital' | 'split'>('cash');
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payRef, setPayRef] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [receiptData, setReceiptData] = useState<{
    order: { orderNumber: string; totalAmount: string; subtotal: string; discountAmount: string; taxAmount: string; serviceChargeAmount: string; createdAt: string; orderType: string };
    items: Array<{ productNameSnapshot: string; quantity: number; lineTotal: number }>;
  } | null>(null);

  const menuQuery = useQuery({
    queryKey: ['pos-menu', activeTenant?.restaurantId],
    queryFn: () =>
      apiFetch<{
        categories: Array<{ id: number; name: string; isActive: boolean }>;
        products: MenuProduct[];
      }>(`/api/t/${activeTenant!.restaurantId}/menu`),
    enabled: Boolean(activeTenant),
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', activeTenant?.restaurantId],
    queryFn: () => apiFetch<{ branches: Array<{ id: number; name: string }> }>(`/api/t/${activeTenant!.restaurantId}/branches`),
    enabled: Boolean(activeTenant),
  });

  const tablesQuery = useQuery({
    queryKey: ['tables', activeTenant?.restaurantId],
    queryFn: () =>
      apiFetch<{ tables: Array<{ id: number; branchId: number; tableNumber: string; tableName: string; status: string }> }>(
        `/api/t/${activeTenant!.restaurantId}/tables`
      ),
    enabled: Boolean(activeTenant),
  });

  const customersQuery = useQuery({
    queryKey: ['customers', activeTenant?.restaurantId],
    queryFn: () =>
      apiFetch<{ customers: Array<{ id: number; name: string; phone: string }> }>(
        `/api/t/${activeTenant!.restaurantId}/customers`
      ),
    enabled: Boolean(activeTenant),
  });

  const registersQuery = useQuery({
    queryKey: ['registers', activeTenant?.restaurantId],
    queryFn: () =>
      apiFetch<{
        sessions: Array<{ session: { id: number; branchId: number; status: string }; registerName: string }>;
      }>(`/api/t/${activeTenant!.restaurantId}/registers`),
    enabled: Boolean(activeTenant),
  });

  React.useEffect(() => {
    const firstBranch = branchesQuery.data?.branches[0];
    if (firstBranch && !branchId) {
      setBranchId(firstBranch.id);
    }
  }, [branchesQuery.data, branchId]);

  const openSession = (registersQuery.data?.sessions ?? []).find(
    (s) => s.session.status === 'open' && (!branchId || s.session.branchId === branchId)
  );

  const filteredProducts = useMemo(() => {
    const list = menuQuery.data?.products ?? [];
    return list.filter((p) => {
      if (selectedCategory !== 'all' && p.categoryId !== selectedCategory) return false;
      if (search.trim() && !p.name.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [menuQuery.data, selectedCategory, search]);

  const totals = useMemo(() => {
    if (!activeTenant) {
      return { subtotal: 0, discountAmount: 0, taxAmount: 0, serviceChargeAmount: 0, totalAmount: 0, deliveryFee: 0, taxableAmount: 0 };
    }
    return calculatePosTotals({
      lines: cart.map((c) => ({
        unitPrice: c.product.promoPrice != null ? Number(c.product.promoPrice) : Number(c.product.price),
        variationDelta: c.variation?.priceDelta ?? 0,
        addonsTotal: c.addons.reduce((a, b) => a + b.price, 0),
        quantity: c.quantity,
      })),
      discountAmount: manualDiscount,
      taxRatePercent: activeTenant.taxRate,
      serviceChargePercent: orderType === 'dine_in' ? activeTenant.serviceChargeRate : 0,
      taxInclusive: activeTenant.taxInclusive,
    });
  }, [cart, manualDiscount, activeTenant, orderType]);

  if (!activeTenant) return null;
  const cur = activeTenant.currency;

  const handleProductTap = (p: MenuProduct) => {
    if (!p.isAvailable) {
      pushToast({ type: 'error', title: 'Item out of stock' });
      return;
    }
    if (p.variations.length > 0 || p.addons.length > 0) {
      setConfigProduct(p);
      setChosenVariationId(p.variations[0]?.id ?? null);
      setChosenAddonIds([]);
      setItemNote('');
      return;
    }
    addToCart(p, null, [], '');
  };

  const addToCart = (
    product: MenuProduct,
    variation: { id: number; name: string; priceDelta: number } | null,
    addons: Array<{ id: number; name: string; price: number }>,
    notes: string
  ) => {
    const uid = `${product.id}-${variation?.id ?? 0}-${addons.map((a) => a.id).join(',')}-${notes}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.uid === uid);
      if (existing) {
        return prev.map((l) => (l.uid === uid ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [...prev, { uid, product, quantity: 1, variation, addons, notes }];
    });
  };

  const handleCheckout = async (recordPaymentNow: boolean) => {
    if (!branchId || cart.length === 0) return;
    setSubmitting(true);
    try {
      const idempKey = recordPaymentNow ? `pos_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` : undefined;
      const res = await apiFetch<{
        order: { orderNumber: string; totalAmount: string; subtotal: string; discountAmount: string; taxAmount: string; serviceChargeAmount: string; createdAt: string; orderType: string };
        items: Array<{ productNameSnapshot: string; quantity: number; lineTotal: number }>;
      }>(`/api/t/${activeTenant.restaurantId}/pos/checkout`, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          tableId: orderType === 'dine_in' ? tableId : null,
          customerId,
          orderType,
          lines: cart.map((c) => ({
            productId: c.product.id,
            quantity: c.quantity,
            variationId: c.variation?.id ?? null,
            addonIds: c.addons.map((a) => a.id),
            notes: c.notes,
          })),
          couponCode: couponCode.trim() || null,
          manualDiscount,
          deliveryAddress: orderType === 'delivery' ? deliveryAddress : undefined,
          notes: orderNotes,
          registerSessionId: openSession?.session.id ?? null,
          payment:
            recordPaymentNow && payAmount > 0
              ? {
                  amount: payAmount,
                  method: payMethod,
                  reference: payRef,
                  idempotencyKey: idempKey,
                }
              : null,
        }),
      });

      setReceiptData(res);
      setCart([]);
      setCouponCode('');
      setManualDiscount(0);
      setOrderNotes('');
      setPayModalOpen(false);
      pushToast({ type: 'success', title: `Order ${res.order.orderNumber} placed` });
      qc.invalidateQueries({ queryKey: ['tables', activeTenant.restaurantId] });
      qc.invalidateQueries({ queryKey: ['registers', activeTenant.restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Checkout failed', message: err instanceof Error ? err.message : 'Error' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Point of Sale"
        subtitle={
          openSession
            ? `Active Register: ${openSession.registerName} (Shift #${openSession.session.id})`
            : 'No open cash register shift on selected branch — card/pending orders allowed'
        }
        actions={
          <div className="flex items-center gap-2">
            <Select value={branchId} onChange={(e) => setBranchId(Number(e.target.value))} className="w-48">
              {(branchesQuery.data?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </Select>
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Product Grid */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search menu items..."
                className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${
                selectedCategory === 'all' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              All Items
            </button>
            {(menuQuery.data?.categories ?? [])
              .filter((c) => c.isActive)
              .map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${
                    selectedCategory === cat.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-700'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {filteredProducts.map((p) => {
              const activePrice = p.promoPrice != null ? Number(p.promoPrice) : Number(p.price);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleProductTap(p)}
                  className={`text-left bg-white border border-slate-200 rounded-xl overflow-hidden hover:border-slate-400 transition-colors flex flex-col cursor-pointer ${
                    !p.isAvailable ? 'opacity-50' : ''
                  }`}
                >
                  <DishImage src={p.imageUrl} alt={p.name} className="w-full h-32" />
                  <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900 line-clamp-2">{p.name}</p>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {formatMoney(activePrice, cur)}
                      </span>
                      {(p.variations.length > 0 || p.addons.length > 0) && (
                        <span className="text-slate-500">Options</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Touch Cart */}
        <Card className="lg:col-span-5 xl:col-span-4 p-4 space-y-4 sticky top-20">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['dine_in', 'Dine-In'],
                ['takeaway', 'Takeaway'],
                ['delivery', 'Delivery'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setOrderType(k)}
                className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer ${
                  orderType === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {orderType === 'dine_in' && (
              <Select
                label="Table"
                value={tableId ?? ''}
                onChange={(e) => setTableId(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">Walk-in / Counter</option>
                {(tablesQuery.data?.tables ?? [])
                  .filter((t) => !branchId || t.branchId === branchId)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.tableNumber} · {t.status}
                    </option>
                  ))}
              </Select>
            )}
            <Select
              label="Customer"
              value={customerId ?? ''}
              onChange={(e) => setCustomerId(e.target.value ? Number(e.target.value) : null)}
              className={orderType !== 'dine_in' ? 'col-span-2' : ''}
            >
              <option value="">Guest Customer</option>
              {(customersQuery.data?.customers ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.phone})
                </option>
              ))}
            </Select>
          </div>

          {orderType === 'delivery' && (
            <Input
              label="Delivery Address"
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              placeholder="Street, block, building..."
            />
          )}

          {/* Cart Items */}
          <div className="border-t border-b border-slate-200 py-3 max-h-64 overflow-y-auto space-y-2.5">
            {cart.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">Tap menu items to build an order.</p>
            ) : (
              cart.map((line) => {
                const base = line.product.promoPrice != null ? Number(line.product.promoPrice) : Number(line.product.price);
                const unit = base + (line.variation?.priceDelta ?? 0) + line.addons.reduce((a, b) => a + b.price, 0);
                return (
                  <div key={line.uid} className="flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-900 truncate">{line.product.name}</p>
                      {line.variation && <p className="text-slate-500">{line.variation.name}</p>}
                      {line.addons.length > 0 && (
                        <p className="text-slate-500">+ {line.addons.map((a) => a.name).join(', ')}</p>
                      )}
                      {line.notes && <p className="text-amber-700 italic">{line.notes}</p>}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev
                              .map((l) => (l.uid === line.uid ? { ...l, quantity: l.quantity - 1 } : l))
                              .filter((l) => l.quantity > 0)
                          )
                        }
                        className="w-7 h-7 rounded border border-slate-200 flex items-center justify-center hover:bg-slate-100 cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-5 text-center font-mono">{line.quantity}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((l) => (l.uid === line.uid ? { ...l, quantity: l.quantity + 1 } : l))
                          )
                        }
                        className="w-7 h-7 rounded border border-slate-200 flex items-center justify-center hover:bg-slate-100 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="text-right shrink-0 w-20">
                      <p className="font-mono tabular-nums font-semibold">{formatMoney(unit * line.quantity, cur)}</p>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => prev.filter((l) => l.uid !== line.uid))}
                        className="text-red-500 hover:text-red-700 mt-0.5 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3 inline" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Input
              label="Coupon Code"
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
              placeholder="e.g. SAFFRON15"
            />
            <Input
              label={`Discount (${cur})`}
              type="number"
              min={0}
              value={manualDiscount}
              onChange={(e) => setManualDiscount(Math.max(0, Number(e.target.value)))}
            />
          </div>
          <Input
            label="Kitchen / Order Notes"
            value={orderNotes}
            onChange={(e) => setOrderNotes(e.target.value)}
            placeholder="Allergies, plating notes..."
          />

          <div className="space-y-1.5 text-xs pt-2 border-t border-slate-200">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatMoney(totals.subtotal, cur)}</span>
            </div>
            {totals.discountAmount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Discount</span>
                <span className="font-mono tabular-nums">-{formatMoney(totals.discountAmount, cur)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600">
              <span>Tax ({activeTenant.taxRate}%)</span>
              <span className="font-mono tabular-nums">{formatMoney(totals.taxAmount, cur)}</span>
            </div>
            {totals.serviceChargeAmount > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>Service Charge ({activeTenant.serviceChargeRate}%)</span>
                <span className="font-mono tabular-nums">{formatMoney(totals.serviceChargeAmount, cur)}</span>
              </div>
            )}
            <div className="flex justify-between text-base font-semibold text-slate-900 pt-1 border-t border-slate-200">
              <span>Total</span>
              <span className="font-mono tabular-nums">{formatMoney(totals.totalAmount, cur)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <Button
              variant="outline"
              size="lg"
              disabled={cart.length === 0 || submitting}
              onClick={() => handleCheckout(false)}
            >
              Send to Kitchen
            </Button>
            <Button
              size="lg"
              disabled={cart.length === 0 || submitting}
              onClick={() => {
                setPayAmount(totals.totalAmount);
                setPayModalOpen(true);
              }}
            >
              Charge & Print
            </Button>
          </div>
        </Card>
      </div>

      {/* Product Variations & Add-ons Modal */}
      <Modal
        open={Boolean(configProduct)}
        onClose={() => setConfigProduct(null)}
        title={configProduct?.name ?? 'Customize Item'}
      >
        {configProduct && (
          <div className="space-y-4">
            {configProduct.variations.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-700">Select Variation</p>
                <div className="grid grid-cols-2 gap-2">
                  {configProduct.variations.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setChosenVariationId(v.id)}
                      className={`p-3 rounded-lg border text-left text-xs cursor-pointer ${
                        chosenVariationId === v.id
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <p className="font-semibold">{v.name}</p>
                      <p className="font-mono mt-0.5">
                        {Number(v.priceDelta) > 0 ? `+${formatMoney(v.priceDelta, cur)}` : 'Included'}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {configProduct.addons.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-700">Add-ons & Extras</p>
                <div className="space-y-1.5">
                  {configProduct.addons.map((a) => {
                    const checked = chosenAddonIds.includes(a.id);
                    return (
                      <label
                        key={a.id}
                        className="flex items-center justify-between p-2.5 border border-slate-200 rounded-lg text-xs cursor-pointer"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setChosenAddonIds((prev) =>
                                e.target.checked ? [...prev, a.id] : prev.filter((id) => id !== a.id)
                              )
                            }
                          />
                          {a.name}
                        </span>
                        <span className="font-mono">+{formatMoney(a.price, cur)}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <Input
              label="Preparation Note"
              value={itemNote}
              onChange={(e) => setItemNote(e.target.value)}
              placeholder="e.g. No onions, medium rare..."
            />

            <Button
              className="w-full"
              onClick={() => {
                const vObj = configProduct.variations.find((v) => v.id === chosenVariationId);
                const aObjs = configProduct.addons
                  .filter((a) => chosenAddonIds.includes(a.id))
                  .map((a) => ({ id: a.id, name: a.name, price: Number(a.price) }));
                addToCart(
                  configProduct,
                  vObj ? { id: vObj.id, name: vObj.name, priceDelta: Number(vObj.priceDelta) } : null,
                  aObjs,
                  itemNote
                );
                setConfigProduct(null);
              }}
            >
              Add to Order
            </Button>
          </div>
        )}
      </Modal>

      {/* Payment Collection Modal */}
      <Modal open={payModalOpen} onClose={() => setPayModalOpen(false)} title="Collect Payment">
        <div className="space-y-4">
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 flex justify-between items-center">
            <span className="text-xs text-slate-600">Order Total Due</span>
            <span className="text-lg font-mono font-semibold text-slate-900">
              {formatMoney(totals.totalAmount, cur)}
            </span>
          </div>
          <Select
            label="Payment Method"
            value={payMethod}
            onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
          >
            <option value="cash">Cash</option>
            <option value="card">Card Terminal</option>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="digital">Digital Wallet</option>
            <option value="split">Split / Partial Payment</option>
          </Select>
          <Input
            label={`Amount Received (${cur})`}
            type="number"
            min={0.01}
            step="0.01"
            value={payAmount}
            onChange={(e) => setPayAmount(Number(e.target.value))}
          />
          <Input
            label="Reference / Card Last 4"
            value={payRef}
            onChange={(e) => setPayRef(e.target.value)}
            placeholder="Optional transaction ID"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setPayModalOpen(false)}>Cancel</Button>
            <Button disabled={submitting} onClick={() => handleCheckout(true)}>
              <CheckCircle2 className="w-4 h-4" /> Complete Order & Record Payment
            </Button>
          </div>
        </div>
      </Modal>

      {/* Printable Receipt Modal */}
      <Modal
        open={Boolean(receiptData)}
        onClose={() => setReceiptData(null)}
        title="Printable Receipt"
        maxWidth="max-w-sm"
      >
        {receiptData && (
          <div className="space-y-4">
            <div className="p-4 border border-slate-200 rounded-lg font-mono text-xs space-y-2 bg-white">
              <div className="text-center border-b border-dashed border-slate-300 pb-2">
                <p className="font-bold text-sm">{activeTenant.name}</p>
                <p className="text-slate-500">Order #{receiptData.order.orderNumber}</p>
                <p className="text-slate-500">{formatDateTime(receiptData.order.createdAt)}</p>
              </div>
              <div className="space-y-1 border-b border-dashed border-slate-300 pb-2">
                {receiptData.items.map((it, idx) => (
                  <div key={idx} className="flex justify-between">
                    <span>{it.quantity}x {it.productNameSnapshot}</span>
                    <span>{formatMoney(it.lineTotal, cur)}</span>
                  </div>
                ))}
              </div>
              <div className="space-y-1">
                <div className="flex justify-between"><span>Subtotal</span><span>{formatMoney(receiptData.order.subtotal, cur)}</span></div>
                {Number(receiptData.order.discountAmount) > 0 && (
                  <div className="flex justify-between"><span>Discount</span><span>-{formatMoney(receiptData.order.discountAmount, cur)}</span></div>
                )}
                <div className="flex justify-between"><span>Tax</span><span>{formatMoney(receiptData.order.taxAmount, cur)}</span></div>
                {Number(receiptData.order.serviceChargeAmount) > 0 && (
                  <div className="flex justify-between"><span>Service</span><span>{formatMoney(receiptData.order.serviceChargeAmount, cur)}</span></div>
                )}
                <div className="flex justify-between font-bold text-sm pt-1 border-t border-slate-200">
                  <span>TOTAL</span>
                  <span>{formatMoney(receiptData.order.totalAmount, cur)}</span>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 no-print">
              <Button variant="outline" onClick={() => setReceiptData(null)}>Close</Button>
              <Button onClick={() => window.print()}>
                <Printer className="w-4 h-4" /> Print Receipt
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
