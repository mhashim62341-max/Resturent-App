import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  Download,
  ExternalLink,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  ShieldOff,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { apiFetch, formatMoney } from '../../lib/api.ts';
import { AppShell } from '../../components/layout/AppShell.tsx';
import {
  Button,
  Card,
  DishImage,
  EmptyState,
  Input,
  Modal,
  PageHeader,
  Select,
  StatusText,
} from '../../components/ui/Primitives.tsx';

interface VariationRow {
  id: number;
  groupName: string;
  name: string;
  priceDelta: string;
}

interface AddonRow {
  id: number;
  name: string;
  price: string;
}

interface ProductRow {
  id: number;
  categoryId: number;
  name: string;
  description: string;
  imageUrl: string;
  price: string;
  promoPrice: string | null;
  prepTimeMinutes: number;
  isAvailable: boolean;
  isFeatured: boolean;
  availabilitySchedule: string;
  deductInventoryOn: 'confirmed' | 'completed';
  variations: VariationRow[];
  addons: AddonRow[];
}

interface CategoryRow {
  id: number;
  name: string;
  description: string;
  sortOrder: number;
  isActive: boolean;
}

interface TableRow {
  id: number;
  branchId: number;
  tableNumber: string;
  tableName: string;
  capacity: number;
  status: 'available' | 'occupied' | 'reserved' | 'cleaning';
  qrToken: { id: number; token: string; scanCount: number } | null;
  qrUrl: string | null;
  qrDataUrl: string | null;
  activeOrders: Array<{ id: number; orderNumber: string; totalAmount: string; status: string }>;
}

interface BranchRow {
  id: number;
  name: string;
}

export function MenuTablesPage() {
  const { activeTenant, hasPermission, hasService } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const restaurantId = activeTenant?.restaurantId;

  const [tab, setTab] = useState<'menu' | 'tables'>(hasService('menu') ? 'menu' : 'tables');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [editingProd, setEditingProd] = useState<ProductRow | null>(null);
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [qrModalTable, setQrModalTable] = useState<TableRow | null>(null);
  const [transferSource, setTransferSource] = useState<TableRow | null>(null);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [busy, setBusy] = useState(false);

  // Category form
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catSort, setCatSort] = useState('0');

  // Product form
  const [prodCatId, setProdCatId] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodImage, setProdImage] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodPromo, setProdPromo] = useState('');
  const [prodPrep, setProdPrep] = useState('15');
  const [prodSchedule, setProdSchedule] = useState('All day');
  const [prodFeatured, setProdFeatured] = useState(false);
  const [prodAvailable, setProdAvailable] = useState(true);
  const [prodVars, setProdVars] = useState<Array<{ groupName: string; name: string; priceDelta: string }>>([]);
  const [prodAddons, setProdAddons] = useState<Array<{ name: string; price: string }>>([]);

  // Table form
  const [tblBranchId, setTblBranchId] = useState('');
  const [tblNumber, setTblNumber] = useState('');
  const [tblName, setTblName] = useState('');
  const [tblCapacity, setTblCapacity] = useState('4');

  const branchesQuery = useQuery({
    queryKey: ['branches', restaurantId],
    queryFn: () => apiFetch<{ branches: BranchRow[] }>(`/api/t/${restaurantId}/branches`),
    enabled: Boolean(restaurantId),
  });

  const menuQuery = useQuery({
    queryKey: ['menu', restaurantId],
    queryFn: () =>
      apiFetch<{ categories: CategoryRow[]; products: ProductRow[] }>(`/api/t/${restaurantId}/menu`),
    enabled: Boolean(restaurantId),
  });

  const tablesQuery = useQuery({
    queryKey: ['tables', restaurantId, selectedBranchId],
    queryFn: () =>
      apiFetch<{ tables: TableRow[] }>(
        `/api/t/${restaurantId}/tables${selectedBranchId ? `?branchId=${selectedBranchId}` : ''}`
      ),
    enabled: Boolean(restaurantId),
  });

  const branches = branchesQuery.data?.branches ?? [];
  const categories = menuQuery.data?.categories ?? [];
  const products = menuQuery.data?.products ?? [];
  const tables = tablesQuery.data?.tables ?? [];
  const currency = activeTenant?.currency ?? 'PKR';

  const openNewProduct = () => {
    setEditingProd(null);
    setProdCatId(String(categories[0]?.id ?? ''));
    setProdName('');
    setProdDesc('');
    setProdImage('');
    setProdPrice('');
    setProdPromo('');
    setProdPrep('15');
    setProdSchedule('All day');
    setProdFeatured(false);
    setProdAvailable(true);
    setProdVars([]);
    setProdAddons([]);
    setProdModalOpen(true);
  };

  const openEditProduct = (p: ProductRow) => {
    setEditingProd(p);
    setProdCatId(String(p.categoryId));
    setProdName(p.name);
    setProdDesc(p.description);
    setProdImage(p.imageUrl);
    setProdPrice(p.price);
    setProdPromo(p.promoPrice ?? '');
    setProdPrep(String(p.prepTimeMinutes));
    setProdSchedule(p.availabilitySchedule || 'All day');
    setProdFeatured(p.isFeatured);
    setProdAvailable(p.isAvailable);
    setProdVars(p.variations.map((v) => ({ groupName: v.groupName, name: v.name, priceDelta: v.priceDelta })));
    setProdAddons(p.addons.map((a) => ({ name: a.name, price: a.price })));
    setProdModalOpen(true);
  };

  const handleUploadImage = async (file: File) => {
    if (!restaurantId) return;
    if (file.size > 3 * 1024 * 1024) {
      pushToast({ type: 'error', title: 'File too large', message: 'Images must be under 3MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch<{ url: string }>(`/api/t/${restaurantId}/uploads`, {
          method: 'POST',
          body: JSON.stringify({
            category: 'menu_image',
            originalName: file.name,
            mimeType: file.type,
            dataBase64: String(reader.result || ''),
          }),
        });
        setProdImage(res.url);
        pushToast({ type: 'success', title: 'Image uploaded' });
      } catch (err) {
        pushToast({ type: 'error', title: 'Upload failed', message: err instanceof Error ? err.message : '' });
      }
    };
    reader.readAsDataURL(file);
  };

  const saveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    setBusy(true);
    try {
      await apiFetch(`/api/t/${restaurantId}/categories`, {
        method: 'POST',
        body: JSON.stringify({ name: catName, description: catDesc, sortOrder: Number(catSort) || 0 }),
      });
      pushToast({ type: 'success', title: 'Category saved' });
      setCatModalOpen(false);
      setCatName('');
      setCatDesc('');
      qc.invalidateQueries({ queryKey: ['menu', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', message: err instanceof Error ? err.message : '' });
    } finally {
      setBusy(false);
    }
  };

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    setBusy(true);
    try {
      const payload = {
        categoryId: Number(prodCatId),
        name: prodName,
        description: prodDesc,
        imageUrl: prodImage,
        price: Number(prodPrice),
        promoPrice: prodPromo ? Number(prodPromo) : null,
        prepTimeMinutes: Number(prodPrep) || 15,
        availabilitySchedule: prodSchedule,
        isFeatured: prodFeatured,
        isAvailable: prodAvailable,
        variations: prodVars
          .filter((v) => v.name.trim())
          .map((v) => ({ groupName: v.groupName || 'Portion', name: v.name, priceDelta: Number(v.priceDelta) || 0 })),
        addons: prodAddons
          .filter((a) => a.name.trim())
          .map((a) => ({ name: a.name, price: Number(a.price) || 0 })),
      };
      if (editingProd) {
        await apiFetch(`/api/t/${restaurantId}/products/${editingProd.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch(`/api/t/${restaurantId}/products`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      pushToast({ type: 'success', title: editingProd ? 'Dish updated' : 'Dish created' });
      setProdModalOpen(false);
      qc.invalidateQueries({ queryKey: ['menu', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed to save dish', message: err instanceof Error ? err.message : '' });
    } finally {
      setBusy(false);
    }
  };

  const toggleProductAvailability = async (p: ProductRow) => {
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/products/${p.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isAvailable: !p.isAvailable }),
    });
    qc.invalidateQueries({ queryKey: ['menu', restaurantId] });
  };

  const saveTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    setBusy(true);
    try {
      await apiFetch(`/api/t/${restaurantId}/tables`, {
        method: 'POST',
        body: JSON.stringify({
          branchId: Number(tblBranchId || branches[0]?.id),
          tableNumber: tblNumber,
          tableName: tblName,
          capacity: Number(tblCapacity) || 4,
        }),
      });
      pushToast({ type: 'success', title: 'Table & QR created' });
      setTableModalOpen(false);
      setTblNumber('');
      setTblName('');
      qc.invalidateQueries({ queryKey: ['tables', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', message: err instanceof Error ? err.message : '' });
    } finally {
      setBusy(false);
    }
  };

  const updateTableStatus = async (tableId: number, status: TableRow['status']) => {
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/tables/${tableId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    qc.invalidateQueries({ queryKey: ['tables', restaurantId] });
  };

  const deleteTable = async (tableId: number) => {
    if (!restaurantId) return;
    try {
      await apiFetch(`/api/t/${restaurantId}/tables/${tableId}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Table deleted' });
      qc.invalidateQueries({ queryKey: ['tables', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Cannot delete table', message: err instanceof Error ? err.message : '' });
    }
  };

  const transferTableOrders = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId || !transferSource || !transferTargetId) return;
    try {
      await apiFetch(`/api/t/${restaurantId}/tables/${transferSource.id}/transfer`, {
        method: 'POST',
        body: JSON.stringify({ toTableId: Number(transferTargetId) }),
      });
      pushToast({ type: 'success', title: 'Orders transferred' });
      setTransferSource(null);
      setTransferTargetId('');
      qc.invalidateQueries({ queryKey: ['tables', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Transfer failed', message: err instanceof Error ? err.message : '' });
    }
  };

  const regenerateQr = async (tableId: number) => {
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/tables/${tableId}/qr/regenerate`, { method: 'POST' });
    pushToast({ type: 'success', title: 'QR token regenerated', message: 'Previous QR code is now invalid.' });
    setQrModalTable(null);
    qc.invalidateQueries({ queryKey: ['tables', restaurantId] });
  };

  const revokeQr = async (tableId: number) => {
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/tables/${tableId}/qr/revoke`, { method: 'POST' });
    pushToast({ type: 'info', title: 'QR token revoked' });
    setQrModalTable(null);
    qc.invalidateQueries({ queryKey: ['tables', restaurantId] });
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Menu Builder, Dining Tables & QR Codes"
          subtitle="Manage menu categories, dish variations, visual table floor state, and cryptographic per-table QR ordering."
          actions={
            <div className="flex items-center gap-2">
              <div className="flex bg-slate-100 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setTab('menu')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    tab === 'menu' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Menu Builder
                </button>
                <button
                  type="button"
                  onClick={() => setTab('tables')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    tab === 'tables' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Tables & QR Ordering
                </button>
              </div>
              {tab === 'menu' && hasPermission('menu:manage') && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setCatModalOpen(true)}>
                    <Plus className="w-4 h-4" /> Category
                  </Button>
                  <Button size="sm" onClick={openNewProduct} disabled={categories.length === 0}>
                    <Plus className="w-4 h-4" /> Add Dish
                  </Button>
                </>
              )}
              {tab === 'tables' && hasPermission('tables:manage') && (
                <Button
                  size="sm"
                  onClick={() => {
                    setTblBranchId(String(branches[0]?.id ?? ''));
                    setTableModalOpen(true);
                  }}
                >
                  <Plus className="w-4 h-4" /> Add Table
                </Button>
              )}
            </div>
          }
        />

        {tab === 'menu' ? (
          <div className="space-y-6">
            {categories.length === 0 ? (
              <EmptyState
                title="No menu categories yet"
                description="Create your first category such as Starters, Grills, or Beverages before adding dishes."
                action={
                  hasPermission('menu:manage') ? (
                    <Button size="sm" onClick={() => setCatModalOpen(true)}>
                      Create First Category
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              categories.map((cat) => {
                const catProducts = products.filter((p) => p.categoryId === cat.id);
                return (
                  <Card key={cat.id} className="overflow-hidden">
                    <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-4">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">{cat.name}</h3>
                        {cat.description && <p className="text-xs text-slate-500">{cat.description}</p>}
                      </div>
                      <span className="text-xs text-slate-500 font-mono tabular-nums">
                        {catProducts.length} items · Sort #{cat.sortOrder}
                      </span>
                    </div>
                    {catProducts.length === 0 ? (
                      <div className="p-5 text-xs text-slate-500">No items assigned to this category yet.</div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {catProducts.map((p) => (
                          <div key={p.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="flex items-start gap-3.5 min-w-0">
                              <DishImage
                                src={p.imageUrl}
                                alt={p.name}
                                className="w-16 h-16 rounded-lg shrink-0 border border-slate-200"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <p className="text-sm font-semibold text-slate-900">{p.name}</p>
                                  <StatusText
                                    status={p.isAvailable ? 'available' : 'closed'}
                                    label={p.isAvailable ? 'Available' : 'Unavailable'}
                                  />
                                  {p.isFeatured && (
                                    <span className="text-xs text-amber-700 font-medium">· Featured</span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500 line-clamp-1 mt-0.5">{p.description}</p>
                                <p className="text-xs text-slate-500 mt-1">
                                  Prep {p.prepTimeMinutes}m · {p.variations.length} variations · {p.addons.length} add-ons ·{' '}
                                  {p.availabilitySchedule}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-3 shrink-0">
                              <div className="text-right">
                                {p.promoPrice ? (
                                  <>
                                    <p className="text-sm font-semibold font-mono tabular-nums text-emerald-700">
                                      {formatMoney(p.promoPrice, currency)}
                                    </p>
                                    <p className="text-[11px] font-mono tabular-nums text-slate-400 line-through">
                                      {formatMoney(p.price, currency)}
                                    </p>
                                  </>
                                ) : (
                                  <p className="text-sm font-semibold font-mono tabular-nums text-slate-900">
                                    {formatMoney(p.price, currency)}
                                  </p>
                                )}
                              </div>
                              {hasPermission('menu:manage') && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => toggleProductAvailability(p)}
                                  >
                                    {p.isAvailable ? 'Disable' : 'Enable'}
                                  </Button>
                                  <Button size="sm" variant="outline" onClick={() => openEditProduct(p)}>
                                    Edit
                                  </Button>
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                );
              })
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="w-60">
                <Select
                  value={selectedBranchId}
                  onChange={(e) => setSelectedBranchId(e.target.value)}
                >
                  <option value="">All Branches</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </div>
              <p className="text-xs text-slate-500">
                Each table gets a signed cryptographic URL token with live scan tracking and revocation control.
              </p>
            </div>

            {tables.length === 0 ? (
              <EmptyState
                title="No tables configured"
                description="Add dining tables to track seating status, transfer orders, and generate scannable table QR codes."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {tables.map((t) => (
                  <Card key={t.id} className="p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-semibold text-slate-900">
                            Table {t.tableNumber} {t.tableName ? `· ${t.tableName}` : ''}
                          </h3>
                          <p className="text-xs text-slate-500">
                            Seats {t.capacity} · {branches.find((b) => b.id === t.branchId)?.name ?? 'Branch'}
                          </p>
                        </div>
                        <StatusText status={t.status} />
                      </div>

                      {t.activeOrders.length > 0 && (
                        <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                          <p className="font-medium text-slate-800">
                            Active Orders ({t.activeOrders.length})
                          </p>
                          {t.activeOrders.map((o) => (
                            <p key={o.id} className="font-mono text-slate-600 tabular-nums">
                              {o.orderNumber} · {formatMoney(o.totalAmount, currency)} ({o.status})
                            </p>
                          ))}
                        </div>
                      )}

                      {hasPermission('tables:manage') && (
                        <div className="grid grid-cols-4 gap-1.5">
                          {(['available', 'occupied', 'reserved', 'cleaning'] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => updateTableStatus(t.id, st)}
                              className={`py-1.5 rounded text-[11px] font-medium capitalize border cursor-pointer ${
                                t.status === st
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              {st}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="outline" onClick={() => setQrModalTable(t)}>
                          <QrCode className="w-3.5 h-3.5" /> QR Code
                        </Button>
                        {t.qrUrl && (
                          <Link
                            to={t.qrUrl}
                            target="_blank"
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
                          >
                            Test QR <ExternalLink className="w-3 h-3" />
                          </Link>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {t.activeOrders.length > 0 && hasPermission('tables:manage') && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setTransferSource(t);
                              setTransferTargetId('');
                            }}
                            title="Transfer orders"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        {hasPermission('tables:manage') && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => deleteTable(t.id)}
                            title="Delete table"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-red-600" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Category Modal */}
        <Modal open={catModalOpen} onClose={() => setCatModalOpen(false)} title="Create Menu Category">
          <form onSubmit={saveCategory} className="space-y-4">
            <Input
              label="Category Name"
              required
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="e.g. Wood-Fired Grills"
            />
            <Input
              label="Description"
              value={catDesc}
              onChange={(e) => setCatDesc(e.target.value)}
              placeholder="Short menu subtitle"
            />
            <Input
              label="Display Order"
              type="number"
              value={catSort}
              onChange={(e) => setCatSort(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCatModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Save Category
              </Button>
            </div>
          </form>
        </Modal>

        {/* Product Modal */}
        <Modal
          open={prodModalOpen}
          onClose={() => setProdModalOpen(false)}
          title={editingProd ? `Edit Dish · ${editingProd.name}` : 'Add Menu Dish'}
          maxWidth="max-w-2xl"
        >
          <form onSubmit={saveProduct} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Category"
                value={prodCatId}
                onChange={(e) => setProdCatId(e.target.value)}
                required
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Input
                label="Dish Name"
                required
                value={prodName}
                onChange={(e) => setProdName(e.target.value)}
              />
            </div>

            <Input
              label="Description"
              value={prodDesc}
              onChange={(e) => setProdDesc(e.target.value)}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label={`Price (${currency})`}
                type="number"
                step="0.01"
                required
                value={prodPrice}
                onChange={(e) => setProdPrice(e.target.value)}
              />
              <Input
                label="Promo Price (Optional)"
                type="number"
                step="0.01"
                value={prodPromo}
                onChange={(e) => setProdPromo(e.target.value)}
              />
              <Input
                label="Prep Time (Minutes)"
                type="number"
                value={prodPrep}
                onChange={(e) => setProdPrep(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <Input
                label="Dish Image URL"
                value={prodImage}
                onChange={(e) => setProdImage(e.target.value)}
                placeholder="/src/assets/images/... or uploaded URL"
              />
              <label className="inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer min-h-[40px]">
                <Upload className="w-3.5 h-3.5" />
                Upload Image (Max 3MB)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadImage(f);
                  }}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
              <Input
                label="Availability Schedule"
                value={prodSchedule}
                onChange={(e) => setProdSchedule(e.target.value)}
              />
              <label className="flex items-center gap-2 text-xs text-slate-700 pt-5">
                <input
                  type="checkbox"
                  checked={prodAvailable}
                  onChange={(e) => setProdAvailable(e.target.checked)}
                />
                Available for sale
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 pt-5">
                <input
                  type="checkbox"
                  checked={prodFeatured}
                  onChange={(e) => setProdFeatured(e.target.checked)}
                />
                Featured on storefront
              </label>
            </div>

            {/* Variations */}
            <div className="border-t border-slate-200 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-800">Variations (Size / Spice / Portion)</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setProdVars([...prodVars, { groupName: 'Portion', name: '', priceDelta: '0' }])}
                >
                  + Add Variation
                </Button>
              </div>
              {prodVars.map((v, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    className="col-span-4 px-2.5 py-1.5 text-xs border border-slate-200 rounded"
                    placeholder="Group"
                    value={v.groupName}
                    onChange={(e) => {
                      const copy = [...prodVars];
                      copy[idx].groupName = e.target.value;
                      setProdVars(copy);
                    }}
                  />
                  <input
                    className="col-span-4 px-2.5 py-1.5 text-xs border border-slate-200 rounded"
                    placeholder="Option name"
                    value={v.name}
                    onChange={(e) => {
                      const copy = [...prodVars];
                      copy[idx].name = e.target.value;
                      setProdVars(copy);
                    }}
                  />
                  <input
                    type="number"
                    step="0.01"
                    className="col-span-3 px-2.5 py-1.5 text-xs border border-slate-200 rounded"
                    placeholder="+/- Price"
                    value={v.priceDelta}
                    onChange={(e) => {
                      const copy = [...prodVars];
                      copy[idx].priceDelta = e.target.value;
                      setProdVars(copy);
                    }}
                  />
                  <button
                    type="button"
                    className="col-span-1 text-xs text-red-600 cursor-pointer"
                    onClick={() => setProdVars(prodVars.filter((_, i) => i !== idx))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            {/* Addons */}
            <div className="border-t border-slate-200 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-800">Paid Add-Ons</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setProdAddons([...prodAddons, { name: '', price: '0' }])}
                >
                  + Add Extra
                </Button>
              </div>
              {prodAddons.map((a, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    className="col-span-7 px-2.5 py-1.5 text-xs border border-slate-200 rounded"
                    placeholder="Add-on name (e.g. Extra Cheese)"
                    value={a.name}
                    onChange={(e) => {
                      const copy = [...prodAddons];
                      copy[idx].name = e.target.value;
                      setProdAddons(copy);
                    }}
                  />
                  <input
                    type="number"
                    step="0.01"
                    className="col-span-4 px-2.5 py-1.5 text-xs border border-slate-200 rounded"
                    placeholder="Price"
                    value={a.price}
                    onChange={(e) => {
                      const copy = [...prodAddons];
                      copy[idx].price = e.target.value;
                      setProdAddons(copy);
                    }}
                  />
                  <button
                    type="button"
                    className="col-span-1 text-xs text-red-600 cursor-pointer"
                    onClick={() => setProdAddons(prodAddons.filter((_, i) => i !== idx))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setProdModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving...' : 'Save Dish'}
              </Button>
            </div>
          </form>
        </Modal>

        {/* Add Table Modal */}
        <Modal open={tableModalOpen} onClose={() => setTableModalOpen(false)} title="Create Dining Table">
          <form onSubmit={saveTable} className="space-y-4">
            <Select
              label="Branch"
              value={tblBranchId}
              onChange={(e) => setTblBranchId(e.target.value)}
              required
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Table Number"
                required
                value={tblNumber}
                onChange={(e) => setTblNumber(e.target.value)}
                placeholder="e.g. T-10"
              />
              <Input
                label="Seat Capacity"
                type="number"
                min={1}
                value={tblCapacity}
                onChange={(e) => setTblCapacity(e.target.value)}
              />
            </div>
            <Input
              label="Area / Label"
              value={tblName}
              onChange={(e) => setTblName(e.target.value)}
              placeholder="e.g. Rooftop Corner"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setTableModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Create Table & QR
              </Button>
            </div>
          </form>
        </Modal>

        {/* Transfer Table Orders Modal */}
        <Modal
          open={Boolean(transferSource)}
          onClose={() => setTransferSource(null)}
          title={`Transfer Orders from Table ${transferSource?.tableNumber ?? ''}`}
        >
          <form onSubmit={transferTableOrders} className="space-y-4">
            <Select
              label="Destination Table"
              required
              value={transferTargetId}
              onChange={(e) => setTransferTargetId(e.target.value)}
            >
              <option value="">Select destination table</option>
              {tables
                .filter((t) => t.id !== transferSource?.id)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    Table {t.tableNumber} ({t.status})
                  </option>
                ))}
            </Select>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setTransferSource(null)}>
                Cancel
              </Button>
              <Button type="submit">Transfer Orders</Button>
            </div>
          </form>
        </Modal>

        {/* QR Code Modal */}
        <Modal
          open={Boolean(qrModalTable)}
          onClose={() => setQrModalTable(null)}
          title={`Table ${qrModalTable?.tableNumber ?? ''} QR Code`}
        >
          {qrModalTable && (
            <div className="space-y-4 text-center">
              <p className="text-xs text-slate-600">
                {activeTenant?.name} · {branches.find((b) => b.id === qrModalTable.branchId)?.name}
              </p>

              {qrModalTable.qrDataUrl ? (
                <div className="inline-block p-4 bg-white border border-slate-200 rounded-xl">
                  <img
                    src={qrModalTable.qrDataUrl}
                    alt={`QR for table ${qrModalTable.tableNumber}`}
                    className="w-48 h-48 mx-auto"
                  />
                  <p className="text-xs font-semibold text-slate-900 mt-2">
                    Table {qrModalTable.tableNumber} · Scan to Order
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                    Scans: {qrModalTable.qrToken?.scanCount ?? 0}
                  </p>
                </div>
              ) : (
                <p className="text-sm text-red-600 py-6">
                  This table QR token has been revoked. Click Regenerate to issue a new token.
                </p>
              )}

              <div className="flex flex-wrap justify-center gap-2 no-print">
                {qrModalTable.qrDataUrl && (
                  <>
                    <a
                      href={qrModalTable.qrDataUrl}
                      download={`table-${qrModalTable.tableNumber}-qr.png`}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" /> Download PNG
                    </a>
                    <Button size="sm" variant="outline" onClick={() => window.print()}>
                      <Printer className="w-3.5 h-3.5" /> Print Card
                    </Button>
                  </>
                )}
                {hasPermission('tables:manage') && (
                  <>
                    <Button size="sm" onClick={() => regenerateQr(qrModalTable.id)}>
                      <RefreshCw className="w-3.5 h-3.5" /> Regenerate
                    </Button>
                    {qrModalTable.qrToken && (
                      <Button size="sm" variant="danger" onClick={() => revokeQr(qrModalTable.id)}>
                        <ShieldOff className="w-3.5 h-3.5" /> Revoke
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </Modal>
      </div>
    </AppShell>
  );
}
