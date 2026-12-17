import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Plus, Search, Tag, Truck, Users } from 'lucide-react';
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

export function CrmReservationsDeliveryPage() {
  const { activeTenant, hasPermission, hasService } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const restaurantId = activeTenant?.restaurantId;
  const currency = activeTenant?.currency ?? 'PKR';

  const [tab, setTab] = useState<'customers' | 'reservations' | 'delivery' | 'loyalty'>('reservations');
  const [search, setSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);

  // Modals
  const [custModal, setCustModal] = useState(false);
  const [resModal, setResModal] = useState(false);
  const [zoneModal, setZoneModal] = useState(false);
  const [couponModal, setCouponModal] = useState(false);

  // Customer form
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cAddr, setCAddr] = useState('');

  // Reservation form
  const [rBranchId, setRBranchId] = useState('');
  const [rTableId, setRTableId] = useState('');
  const [rName, setRName] = useState('');
  const [rPhone, setRPhone] = useState('');
  const [rGuests, setRGuests] = useState('4');
  const [rTime, setRTime] = useState(() => new Date(Date.now() + 3600_000).toISOString().slice(0, 16));
  const [rWalkIn, setRWalkIn] = useState(false);
  const [rReq, setRReq] = useState('');

  // Zone form
  const [zBranchId, setZBranchId] = useState('');
  const [zName, setZName] = useState('');
  const [zFee, setZFee] = useState('150');
  const [zMin, setZMin] = useState('500');
  const [zMins, setZMins] = useState('40');

  // Coupon form
  const [cpCode, setCpCode] = useState('');
  const [cpType, setCpType] = useState<'percentage' | 'fixed'>('percentage');
  const [cpValue, setCpValue] = useState('10');
  const [cpMin, setCpMin] = useState('0');

  const branchesQuery = useQuery({
    queryKey: ['branches', restaurantId],
    queryFn: () => apiFetch<{ branches: Array<{ id: number; name: string }> }>(`/api/t/${restaurantId}/branches`),
    enabled: Boolean(restaurantId),
  });

  const tablesQuery = useQuery({
    queryKey: ['tables', restaurantId],
    queryFn: () => apiFetch<{ tables: Array<{ id: number; tableNumber: string; capacity: number }> }>(`/api/t/${restaurantId}/tables`),
    enabled: Boolean(restaurantId),
  });

  const customersQuery = useQuery({
    queryKey: ['customers', restaurantId, search],
    queryFn: () =>
      apiFetch<{
        customers: Array<{
          id: number;
          name: string;
          phone: string;
          email: string;
          address: string;
          totalOrders: number;
          totalSpent: string;
          lastVisitAt: string | null;
        }>;
      }>(`/api/t/${restaurantId}/customers?search=${encodeURIComponent(search)}`),
    enabled: Boolean(restaurantId && tab === 'customers' && hasService('customers')),
  });

  const customerOrdersQuery = useQuery({
    queryKey: ['customer-orders', restaurantId, selectedCustomerId],
    queryFn: () =>
      apiFetch<{ orders: Array<{ id: number; orderNumber: string; orderType: string; totalAmount: string; status: string; createdAt: string }> }>(
        `/api/t/${restaurantId}/customers/${selectedCustomerId}/orders`
      ),
    enabled: Boolean(restaurantId && selectedCustomerId),
  });

  const reservationsQuery = useQuery({
    queryKey: ['reservations', restaurantId],
    queryFn: () =>
      apiFetch<{
        reservations: Array<{
          reservation: {
            id: number;
            customerName: string;
            customerPhone: string;
            guestCount: number;
            reservationTime: string;
            status: string;
            isWalkIn: boolean;
            specialRequests: string;
          };
          tableNumber: string | null;
        }>;
      }>(`/api/t/${restaurantId}/reservations`),
    enabled: Boolean(restaurantId && tab === 'reservations' && hasService('reservations')),
  });

  const zonesQuery = useQuery({
    queryKey: ['delivery-zones', restaurantId],
    queryFn: () =>
      apiFetch<{ zones: Array<{ id: number; name: string; fee: string; minOrderAmount: string; estimatedMinutes: number }> }>(
        `/api/t/${restaurantId}/delivery-zones`
      ),
    enabled: Boolean(restaurantId && tab === 'delivery' && hasService('delivery')),
  });

  const deliveriesQuery = useQuery({
    queryKey: ['deliveries', restaurantId],
    queryFn: () =>
      apiFetch<{
        deliveries: Array<{
          delivery: {
            id: number;
            customerName: string;
            customerPhone: string;
            deliveryAddress: string;
            driverName: string;
            driverPhone: string;
            status: string;
            estimatedMinutes: number;
          };
          orderNumber: string;
          totalAmount: string;
          zoneName: string | null;
        }>;
      }>(`/api/t/${restaurantId}/deliveries`),
    enabled: Boolean(restaurantId && tab === 'delivery' && hasService('delivery')),
  });

  const loyaltyQuery = useQuery({
    queryKey: ['loyalty', restaurantId],
    queryFn: () =>
      apiFetch<{
        accounts: Array<{ account: { id: number; pointsBalance: number; lifetimeEarned: number }; customerName: string; customerPhone: string }>;
        coupons: Array<{ id: number; code: string; discountType: string; discountValue: string; minOrderAmount: string; currentUses: number; isActive: boolean }>;
      }>(`/api/t/${restaurantId}/loyalty`),
    enabled: Boolean(restaurantId && tab === 'loyalty' && hasService('loyalty')),
  });

  const branches = branchesQuery.data?.branches ?? [];
  const tables = tablesQuery.data?.tables ?? [];

  const saveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    try {
      await apiFetch(`/api/t/${restaurantId}/customers`, {
        method: 'POST',
        body: JSON.stringify({ name: cName, phone: cPhone, email: cEmail, address: cAddr }),
      });
      pushToast({ type: 'success', title: 'Customer saved' });
      setCustModal(false);
      setCName('');
      setCPhone('');
      setCEmail('');
      setCAddr('');
      qc.invalidateQueries({ queryKey: ['customers', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', message: err instanceof Error ? err.message : '' });
    }
  };

  const saveReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    try {
      await apiFetch(`/api/t/${restaurantId}/reservations`, {
        method: 'POST',
        body: JSON.stringify({
          branchId: Number(rBranchId || branches[0]?.id),
          tableId: rTableId ? Number(rTableId) : null,
          customerName: rName,
          customerPhone: rPhone,
          guestCount: Number(rGuests),
          reservationTime: new Date(rTime).toISOString(),
          isWalkIn: rWalkIn,
          specialRequests: rReq,
        }),
      });
      pushToast({ type: 'success', title: rWalkIn ? 'Walk-in seated' : 'Reservation confirmed' });
      setResModal(false);
      setRName('');
      setRPhone('');
      setRReq('');
      qc.invalidateQueries({ queryKey: ['reservations', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Conflict or error', message: err instanceof Error ? err.message : '' });
    }
  };

  const updateResStatus = async (resId: number, status: string) => {
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/reservations/${resId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    qc.invalidateQueries({ queryKey: ['reservations', restaurantId] });
  };

  const saveZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/delivery-zones`, {
      method: 'POST',
      body: JSON.stringify({
        branchId: Number(zBranchId || branches[0]?.id),
        name: zName,
        fee: Number(zFee),
        minOrderAmount: Number(zMin),
        estimatedMinutes: Number(zMins),
      }),
    });
    pushToast({ type: 'success', title: 'Delivery zone created' });
    setZoneModal(false);
    setZName('');
    qc.invalidateQueries({ queryKey: ['delivery-zones', restaurantId] });
  };

  const updateDeliveryStatus = async (deliveryId: number, status: string, driverName?: string) => {
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/deliveries/${deliveryId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, ...(driverName !== undefined ? { driverName } : {}) }),
    });
    pushToast({ type: 'success', title: 'Delivery updated' });
    qc.invalidateQueries({ queryKey: ['deliveries', restaurantId] });
  };

  const saveCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/coupons`, {
      method: 'POST',
      body: JSON.stringify({
        code: cpCode,
        discountType: cpType,
        discountValue: Number(cpValue),
        minOrderAmount: Number(cpMin),
      }),
    });
    pushToast({ type: 'success', title: 'Coupon created' });
    setCouponModal(false);
    setCpCode('');
    qc.invalidateQueries({ queryKey: ['loyalty', restaurantId] });
  };

  const toggleCoupon = async (couponId: number, isActive: boolean) => {
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/coupons/${couponId}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    });
    qc.invalidateQueries({ queryKey: ['loyalty', restaurantId] });
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="CRM, Reservations, Delivery & Loyalty"
          subtitle="Manage guest history, conflict-checked table bookings, dispatch drivers, and promo coupons."
          actions={
            <div className="flex bg-slate-100 p-1 rounded-lg flex-wrap">
              {[
                { key: 'reservations', label: 'Reservations', icon: CalendarClock },
                { key: 'delivery', label: 'Delivery', icon: Truck },
                { key: 'customers', label: 'Customers CRM', icon: Users },
                { key: 'loyalty', label: 'Loyalty & Coupons', icon: Tag },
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

        {/* RESERVATIONS TAB */}
        {tab === 'reservations' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              {hasPermission('reservations:manage') && (
                <Button
                  size="sm"
                  onClick={() => {
                    setRBranchId(String(branches[0]?.id ?? ''));
                    setResModal(true);
                  }}
                >
                  <Plus className="w-4 h-4" /> New Reservation / Walk-in
                </Button>
              )}
            </div>

            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3 font-medium">Guest</th>
                      <th className="text-left px-4 py-3 font-medium">Time</th>
                      <th className="text-left px-4 py-3 font-medium">Party & Table</th>
                      <th className="text-left px-4 py-3 font-medium">Status</th>
                      <th className="text-right px-4 py-3 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(reservationsQuery.data?.reservations ?? []).map(({ reservation, tableNumber }) => (
                      <tr key={reservation.id}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{reservation.customerName}</p>
                          <p className="text-xs text-slate-500">{reservation.customerPhone}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {formatDateTime(reservation.reservationTime)}
                          {reservation.isWalkIn && <span className="ml-2 text-slate-500">· Walk-in</span>}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {reservation.guestCount} guests · {tableNumber ? `Table ${tableNumber}` : 'Unassigned'}
                        </td>
                        <td className="px-4 py-3">
                          <StatusText status={reservation.status} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex gap-1.5">
                            {reservation.status === 'pending' && (
                              <Button size="sm" variant="outline" onClick={() => updateResStatus(reservation.id, 'confirmed')}>
                                Confirm
                              </Button>
                            )}
                            {(reservation.status === 'confirmed' || reservation.status === 'pending') && (
                              <Button size="sm" onClick={() => updateResStatus(reservation.id, 'seated')}>
                                Seat
                              </Button>
                            )}
                            {reservation.status === 'seated' && (
                              <Button size="sm" variant="outline" onClick={() => updateResStatus(reservation.id, 'completed')}>
                                Complete
                              </Button>
                            )}
                            {['pending', 'confirmed'].includes(reservation.status) && (
                              <Button size="sm" variant="outline" onClick={() => updateResStatus(reservation.id, 'cancelled')}>
                                Cancel
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        )}

        {/* DELIVERY TAB */}
        {tab === 'delivery' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-4 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Delivery Zones</h3>
                {hasPermission('delivery:manage') && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setZBranchId(String(branches[0]?.id ?? ''));
                      setZoneModal(true);
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Zone
                  </Button>
                )}
              </div>
              <div className="divide-y divide-slate-100">
                {(zonesQuery.data?.zones ?? []).map((z) => (
                  <div key={z.id} className="py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-medium text-slate-900">{z.name}</p>
                      <p className="text-slate-500">
                        Min {formatMoney(z.minOrderAmount, currency)} · ~{z.estimatedMinutes}m
                      </p>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-slate-900">
                      {formatMoney(z.fee, currency)}
                    </span>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="lg:col-span-8 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Active & Recent Deliveries</h3>
              </div>
              {(deliveriesQuery.data?.deliveries ?? []).length === 0 ? (
                <div className="p-6 text-xs text-slate-500">No delivery dispatches recorded yet.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {(deliveriesQuery.data?.deliveries ?? []).map((row) => (
                    <div key={row.delivery.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-900">{row.orderNumber}</span>
                          <StatusText status={row.delivery.status} />
                          <span className="text-xs text-slate-500">· {row.zoneName || 'Standard'}</span>
                        </div>
                        <p className="text-xs text-slate-700">
                          {row.delivery.customerName} ({row.delivery.customerPhone}) — {row.delivery.deliveryAddress}
                        </p>
                        <p className="text-xs text-slate-500">
                          Driver: {row.delivery.driverName || 'Unassigned'} · Total {formatMoney(row.totalAmount, currency)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {row.delivery.status === 'pending' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => updateDeliveryStatus(row.delivery.id, 'assigned', 'Rider Rashid')}
                          >
                            Assign Rider
                          </Button>
                        )}
                        {['pending', 'assigned', 'ready'].includes(row.delivery.status) && (
                          <Button
                            size="sm"
                            onClick={() => updateDeliveryStatus(row.delivery.id, 'out_for_delivery')}
                          >
                            Dispatch
                          </Button>
                        )}
                        {row.delivery.status === 'out_for_delivery' && (
                          <Button
                            size="sm"
                            onClick={() => updateDeliveryStatus(row.delivery.id, 'delivered')}
                          >
                            Mark Delivered
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}

        {/* CUSTOMERS CRM TAB */}
        {tab === 'customers' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, phone, email..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                />
              </div>
              {hasPermission('customers:manage') && (
                <Button size="sm" onClick={() => setCustModal(true)}>
                  <Plus className="w-4 h-4" /> Add Customer
                </Button>
              )}
            </div>

            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3 font-medium">Customer</th>
                      <th className="text-left px-4 py-3 font-medium">Contact</th>
                      <th className="text-right px-4 py-3 font-medium">Orders</th>
                      <th className="text-right px-4 py-3 font-medium">Lifetime Spend</th>
                      <th className="text-right px-4 py-3 font-medium">History</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(customersQuery.data?.customers ?? []).map((c) => (
                      <tr key={c.id}>
                        <td className="px-4 py-3 font-medium text-slate-900">{c.name}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {c.phone || '—'} · {c.email || '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{c.totalOrders}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">
                          {formatMoney(c.totalSpent, currency)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button size="sm" variant="outline" onClick={() => setSelectedCustomerId(c.id)}>
                            View Orders
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        )}

        {/* LOYALTY & COUPONS TAB */}
        {tab === 'loyalty' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-6 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Promo Coupons</h3>
                {hasPermission('loyalty:manage') && (
                  <Button size="sm" onClick={() => setCouponModal(true)}>
                    <Plus className="w-4 h-4" /> Create Coupon
                  </Button>
                )}
              </div>
              <div className="divide-y divide-slate-100">
                {(loyaltyQuery.data?.coupons ?? []).map((cp) => (
                  <div key={cp.id} className="py-3 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-mono font-bold text-slate-900">{cp.code}</p>
                      <p className="text-slate-500">
                        {cp.discountType === 'percentage'
                          ? `${cp.discountValue}% off`
                          : `${formatMoney(cp.discountValue, currency)} off`}{' '}
                        · Min {formatMoney(cp.minOrderAmount, currency)} · Used {cp.currentUses}x
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => toggleCoupon(cp.id, !cp.isActive)}
                    >
                      {cp.isActive ? 'Disable' : 'Activate'}
                    </Button>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="lg:col-span-6 p-5 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">Customer Loyalty Points</h3>
              {(loyaltyQuery.data?.accounts ?? []).length === 0 ? (
                <EmptyState
                  title="No loyalty balances yet"
                  description="Points accrue automatically as customers complete orders."
                />
              ) : (
                <div className="divide-y divide-slate-100">
                  {(loyaltyQuery.data?.accounts ?? []).map((a) => (
                    <div key={a.account.id} className="py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-medium text-slate-900">{a.customerName}</p>
                        <p className="text-slate-500">{a.customerPhone}</p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="font-semibold text-slate-900">{a.account.pointsBalance} pts</p>
                        <p className="text-slate-400">Earned {a.account.lifetimeEarned}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}

        {/* Modals */}
        <Modal open={custModal} onClose={() => setCustModal(false)} title="Add Customer">
          <form onSubmit={saveCustomer} className="space-y-3">
            <Input label="Name" required value={cName} onChange={(e) => setCName(e.target.value)} />
            <Input label="Phone" value={cPhone} onChange={(e) => setCPhone(e.target.value)} />
            <Input label="Email" type="email" value={cEmail} onChange={(e) => setCEmail(e.target.value)} />
            <Input label="Address" value={cAddr} onChange={(e) => setCAddr(e.target.value)} />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setCustModal(false)}>Cancel</Button>
              <Button type="submit">Save Customer</Button>
            </div>
          </form>
        </Modal>

        <Modal open={Boolean(selectedCustomerId)} onClose={() => setSelectedCustomerId(null)} title="Customer Order History">
          <div className="divide-y divide-slate-100">
            {(customerOrdersQuery.data?.orders ?? []).map((o) => (
              <div key={o.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <p className="font-mono font-semibold text-slate-900">{o.orderNumber}</p>
                  <p className="text-slate-500">{formatDateTime(o.createdAt)} · {o.orderType}</p>
                </div>
                <div className="text-right">
                  <p className="font-mono font-semibold">{formatMoney(o.totalAmount, currency)}</p>
                  <StatusText status={o.status} />
                </div>
              </div>
            ))}
          </div>
        </Modal>

        <Modal open={resModal} onClose={() => setResModal(false)} title="Create Reservation">
          <form onSubmit={saveReservation} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Select label="Branch" value={rBranchId} onChange={(e) => setRBranchId(e.target.value)}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
              <Select label="Assign Table (Optional)" value={rTableId} onChange={(e) => setRTableId(e.target.value)}>
                <option value="">Auto / Assign later</option>
                {tables.map((t) => <option key={t.id} value={t.id}>Table {t.tableNumber} ({t.capacity} seats)</option>)}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Guest Name" required value={rName} onChange={(e) => setRName(e.target.value)} />
              <Input label="Phone" required value={rPhone} onChange={(e) => setRPhone(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Party Size" type="number" min={1} value={rGuests} onChange={(e) => setRGuests(e.target.value)} />
              <Input label="Date & Time" type="datetime-local" value={rTime} onChange={(e) => setRTime(e.target.value)} />
            </div>
            <Input label="Special Requests" value={rReq} onChange={(e) => setRReq(e.target.value)} />
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={rWalkIn} onChange={(e) => setRWalkIn(e.target.checked)} />
              Seat immediately as Walk-in
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setResModal(false)}>Cancel</Button>
              <Button type="submit">Save Reservation</Button>
            </div>
          </form>
        </Modal>

        <Modal open={zoneModal} onClose={() => setZoneModal(false)} title="Add Delivery Zone">
          <form onSubmit={saveZone} className="space-y-3">
            <Select label="Branch" value={zBranchId} onChange={(e) => setZBranchId(e.target.value)}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
            <Input label="Zone Name" required value={zName} onChange={(e) => setZName(e.target.value)} />
            <div className="grid grid-cols-3 gap-2">
              <Input label="Fee" type="number" value={zFee} onChange={(e) => setZFee(e.target.value)} />
              <Input label="Min Order" type="number" value={zMin} onChange={(e) => setZMin(e.target.value)} />
              <Input label="ETA (min)" type="number" value={zMins} onChange={(e) => setZMins(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setZoneModal(false)}>Cancel</Button>
              <Button type="submit">Save Zone</Button>
            </div>
          </form>
        </Modal>

        <Modal open={couponModal} onClose={() => setCouponModal(false)} title="Create Promo Coupon">
          <form onSubmit={saveCoupon} className="space-y-3">
            <Input label="Coupon Code" required value={cpCode} onChange={(e) => setCpCode(e.target.value)} placeholder="e.g. WELCOME15" />
            <div className="grid grid-cols-3 gap-2">
              <Select label="Type" value={cpType} onChange={(e) => setCpType(e.target.value as 'percentage' | 'fixed')}>
                <option value="percentage">% Discount</option>
                <option value="fixed">Fixed Amount</option>
              </Select>
              <Input label="Value" type="number" value={cpValue} onChange={(e) => setCpValue(e.target.value)} />
              <Input label="Min Order" type="number" value={cpMin} onChange={(e) => setCpMin(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setCouponModal(false)}>Cancel</Button>
              <Button type="submit">Create Coupon</Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}
