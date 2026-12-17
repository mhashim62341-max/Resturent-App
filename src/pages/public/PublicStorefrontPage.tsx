import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CalendarClock, CheckCircle2, MapPin, Minus, Phone, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { apiFetch, formatMoney } from '../../lib/api.ts';
import { useToast } from '../../context/ToastContext.tsx';
import {
  Button,
  Card,
  DishImage,
  ErrorBanner,
  Input,
  Modal,
  Select,
  StatusText,
} from '../../components/ui/Primitives.tsx';

interface PublicStorefrontPayload {
  restaurant: {
    id: number;
    name: string;
    slug: string;
    logoUrl: string;
    coverUrl: string;
    aboutText: string;
    phone: string;
    email: string;
    address: string;
    currency: string;
    taxRate: number;
    serviceChargeRate: number;
    taxInclusive: boolean;
    brandPrimaryColor: string;
    isDemo: boolean;
  };
  services: Record<string, boolean>;
  branches: Array<{ id: number; name: string; address: string; phone: string; openingHours: string }>;
  categories: Array<{ id: number; name: string; description: string }>;
  products: Array<{
    id: number;
    categoryId: number;
    name: string;
    description: string;
    imageUrl: string;
    price: string;
    promoPrice: string | null;
    variations: Array<{ id: number; groupName: string; name: string; priceDelta: string }>;
    addons: Array<{ id: number; name: string; price: string }>;
  }>;
  deliveryZones: Array<{ id: number; branchId: number; name: string; fee: string; minOrderAmount: string; estimatedMinutes: number }>;
}

interface CartItem {
  key: string;
  productId: number;
  name: string;
  unitPrice: number;
  quantity: number;
  variationId: number | null;
  addonIds: number[];
  notes: string;
}

export function PublicStorefrontPage() {
  const { slug } = useParams<{ slug: string }>();
  const { pushToast } = useToast();

  const [data, setData] = useState<PublicStorefrontPayload | null>(null);
  const [error, setError] = useState('');
  const [selectedBranchId, setSelectedBranchId] = useState<number>(0);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | 'all'>('all');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [orderType, setOrderType] = useState<'takeaway' | 'delivery'>('takeaway');
  const [zoneId, setZoneId] = useState('');
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [trackingToken, setTrackingToken] = useState<string | null>(null);
  const [placedOrderNumber, setPlacedOrderNumber] = useState<string | null>(null);
  const [trackedStatus, setTrackedStatus] = useState<string>('pending');

  const [resModal, setResModal] = useState(false);
  const [resName, setResName] = useState('');
  const [resPhone, setResPhone] = useState('');
  const [resGuests, setResGuests] = useState('4');
  const [resTime, setResTime] = useState(() => new Date(Date.now() + 7200_000).toISOString().slice(0, 16));

  useEffect(() => {
    if (!slug) return;
    apiFetch<PublicStorefrontPayload>(`/api/public/restaurants/${slug}`, {}, { skipAuth: true })
      .then((res) => {
        setData(res);
        setSelectedBranchId(res.branches[0]?.id ?? 0);
        setZoneId(String(res.deliveryZones[0]?.id ?? ''));
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Storefront unavailable'));
  }, [slug]);

  useEffect(() => {
    if (!trackingToken) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'subscribe_tracking', trackingToken }));
    };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data) as { type?: string; payload?: { status?: string } };
        if (msg.type === 'tracking:updated' && msg.payload?.status) {
          setTrackedStatus(msg.payload.status);
        }
      } catch {
        // Ignore
      }
    };
    return () => ws.close();
  }, [trackingToken]);

  if (error) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full space-y-4">
          <ErrorBanner message={error} />
          <Link to="/" className="text-sm font-medium text-slate-900 underline block text-center">
            Return to RestoForge
          </Link>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="min-h-screen bg-slate-50 p-10 text-center text-sm text-slate-500">Loading menu...</div>;
  }

  const currency = data.restaurant.currency;
  const visibleProducts = data.products.filter(
    (p) => selectedCategoryId === 'all' || p.categoryId === selectedCategoryId
  );

  const addSimpleToCart = (p: PublicStorefrontPayload['products'][number]) => {
    const price = Number(p.promoPrice ?? p.price);
    const key = `${p.id}-base`;
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [...prev, { key, productId: p.id, name: p.name, unitPrice: price, quantity: 1, variationId: null, addonIds: [], notes: '' }];
    });
  };

  const cartSubtotal = cart.reduce((acc, i) => acc + i.unitPrice * i.quantity, 0);
  const selectedZone = data.deliveryZones.find((z) => z.id === Number(zoneId));
  const deliveryFee = orderType === 'delivery' ? Number(selectedZone?.fee ?? 0) : 0;

  const submitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cart.length) return;
    setSubmitting(true);
    try {
      const res = await apiFetch<{ orderNumber: string; status: string; trackingToken: string }>(
        '/api/public/orders',
        {
          method: 'POST',
          body: JSON.stringify({
            restaurantSlug: data.restaurant.slug,
            branchId: selectedBranchId,
            orderType,
            customerName: custName,
            customerPhone: custPhone,
            deliveryZoneId: orderType === 'delivery' && zoneId ? Number(zoneId) : null,
            deliveryAddress: orderType === 'delivery' ? custAddress : undefined,
            couponCode: couponCode.trim() || null,
            lines: cart.map((c) => ({
              productId: c.productId,
              quantity: c.quantity,
              variationId: c.variationId,
              addonIds: c.addonIds,
            })),
          }),
        },
        { skipAuth: true }
      );
      setCart([]);
      setPlacedOrderNumber(res.orderNumber);
      setTrackingToken(res.trackingToken);
      setTrackedStatus(res.status);
      pushToast({ type: 'success', title: `Order ${res.orderNumber} submitted` });
    } catch (err) {
      pushToast({ type: 'error', title: 'Order failed', message: err instanceof Error ? err.message : '' });
    } finally {
      setSubmitting(false);
    }
  };

  const submitReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(
        '/api/public/reservations',
        {
          method: 'POST',
          body: JSON.stringify({
            restaurantSlug: data.restaurant.slug,
            branchId: selectedBranchId,
            customerName: resName,
            customerPhone: resPhone,
            guestCount: Number(resGuests),
            reservationTime: new Date(resTime).toISOString(),
          }),
        },
        { skipAuth: true }
      );
      pushToast({ type: 'success', title: 'Reservation request sent', message: 'The restaurant will confirm shortly.' });
      setResModal(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', message: err instanceof Error ? err.message : '' });
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Restaurant Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1280px] mx-auto px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className="w-9 h-9 rounded-lg text-white flex items-center justify-center font-display font-bold text-sm"
              style={{ backgroundColor: data.restaurant.brandPrimaryColor || '#0F172A' }}
            >
              {data.restaurant.name.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <h1 className="text-base font-semibold text-slate-900">{data.restaurant.name}</h1>
              <p className="text-xs text-slate-500">
                {data.restaurant.address} {data.restaurant.isDemo ? '· Demo Storefront' : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {data.services['reservations'] !== false && (
              <Button size="sm" variant="outline" onClick={() => setResModal(true)}>
                <CalendarClock className="w-4 h-4" /> Reserve Table
              </Button>
            )}
            <Link to="/" className="text-xs font-medium text-slate-600 hover:text-slate-900">
              Staff Login
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Cover Banner */}
      <div className="max-w-[1280px] mx-auto px-6 pt-6">
        <div className="rounded-xl overflow-hidden border border-slate-200 bg-white">
          <img
            src={data.restaurant.coverUrl || '/src/assets/images/hero_restaurant_cover_1797438842697.jpg'}
            alt={data.restaurant.name}
            className="w-full h-56 sm:h-72 object-cover"
          />
          <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="max-w-2xl">
              <h2 className="text-2xl font-semibold text-slate-900">{data.restaurant.name}</h2>
              <p className="text-sm text-slate-600 mt-1">{data.restaurant.aboutText}</p>
            </div>
            <div className="text-xs text-slate-600 space-y-1 shrink-0">
              <p className="flex items-center gap-1.5"><Phone className="w-3.5 h-3.5" /> {data.restaurant.phone}</p>
              <p className="flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5" /> {data.branches.length} Branch(es)</p>
            </div>
          </div>
        </div>
      </div>

      {/* Live Order Tracker Banner */}
      {trackingToken && (
        <div className="max-w-[1280px] mx-auto px-6 pt-6">
          <Card className="p-5 bg-emerald-50 border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Order {placedOrderNumber} received · Live Status: <StatusText status={trackedStatus} />
                </p>
                <p className="text-xs text-slate-600">
                  Real-time updates stream directly from the kitchen display.
                </p>
              </div>
            </div>
            <Link to={`/track/${trackingToken}`} className="text-xs font-semibold text-slate-900 underline">
              Open Dedicated Tracker Page
            </Link>
          </Card>
        </div>
      )}

      {/* Main Content: Menu + Cart */}
      <main className="max-w-[1280px] mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedCategoryId('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  selectedCategoryId === 'all' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                All Menu
              </button>
              {data.categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCategoryId(c.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    selectedCategoryId === c.id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700'
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>

            {data.branches.length > 1 && (
              <select
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(Number(e.target.value))}
                className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                {data.branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {visibleProducts.map((p) => {
              const price = Number(p.promoPrice ?? p.price);
              return (
                <Card key={p.id} className="overflow-hidden flex flex-col justify-between">
                  <div>
                    <DishImage src={p.imageUrl} alt={p.name} className="w-full h-44" />
                    <div className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">{p.name}</h3>
                        <span className="font-mono text-sm font-semibold tabular-nums text-slate-900 shrink-0">
                          {formatMoney(price, currency)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1 line-clamp-2">{p.description}</p>
                    </div>
                  </div>
                  <div className="px-4 pb-4">
                    <Button size="sm" variant="outline" className="w-full" onClick={() => addSimpleToCart(p)}>
                      <Plus className="w-3.5 h-3.5" /> Add to Order
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>

        {/* Storefront Checkout Sidebar */}
        <Card className="lg:col-span-4 p-5 space-y-4 sticky top-24">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4" /> Your Order ({cart.reduce((s, c) => s + c.quantity, 0)})
            </h3>
            <div className="flex bg-slate-100 p-0.5 rounded-md text-xs">
              <button
                type="button"
                onClick={() => setOrderType('takeaway')}
                className={`px-2.5 py-1 rounded cursor-pointer ${orderType === 'takeaway' ? 'bg-white font-medium' : 'text-slate-600'}`}
              >
                Pickup
              </button>
              <button
                type="button"
                onClick={() => setOrderType('delivery')}
                className={`px-2.5 py-1 rounded cursor-pointer ${orderType === 'delivery' ? 'bg-white font-medium' : 'text-slate-600'}`}
              >
                Delivery
              </button>
            </div>
          </div>

          {cart.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">Select dishes from the menu to place an order.</p>
          ) : (
            <form onSubmit={submitOrder} className="space-y-3">
              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {cart.map((item) => (
                  <div key={item.key} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">{item.name}</p>
                      <p className="font-mono text-slate-500 tabular-nums">{formatMoney(item.unitPrice, currency)}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev
                              .map((c) => (c.key === item.key ? { ...c, quantity: c.quantity - 1 } : c))
                              .filter((c) => c.quantity > 0)
                          )
                        }
                        className="p-1 border border-slate-200 rounded"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="font-mono w-5 text-center">{item.quantity}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((c) => (c.key === item.key ? { ...c, quantity: c.quantity + 1 } : c))
                          )
                        }
                        className="p-1 border border-slate-200 rounded"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => prev.filter((c) => c.key !== item.key))}
                        className="p-1 text-red-600"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-slate-100 pt-2 text-xs space-y-1">
                <div className="flex justify-between text-slate-600">
                  <span>Items Subtotal</span>
                  <span className="font-mono tabular-nums">{formatMoney(cartSubtotal, currency)}</span>
                </div>
                {deliveryFee > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Delivery Fee</span>
                    <span className="font-mono tabular-nums">{formatMoney(deliveryFee, currency)}</span>
                  </div>
                )}
              </div>

              <Input label="Your Name" required value={custName} onChange={(e) => setCustName(e.target.value)} />
              <Input label="Phone Number" required value={custPhone} onChange={(e) => setCustPhone(e.target.value)} />

              {orderType === 'delivery' && (
                <>
                  {data.deliveryZones.length > 0 && (
                    <Select label="Delivery Area" value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                      {data.deliveryZones.map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.name} (+{formatMoney(z.fee, currency)})
                        </option>
                      ))}
                    </Select>
                  )}
                  <Input
                    label="Delivery Address"
                    required
                    value={custAddress}
                    onChange={(e) => setCustAddress(e.target.value)}
                  />
                </>
              )}

              <Input
                label="Coupon Code (Optional)"
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value)}
                placeholder="e.g. WELCOME10"
              />

              <Button type="submit" disabled={submitting} className="w-full">
                {submitting ? 'Submitting Order...' : 'Place Online Order'}
              </Button>
            </form>
          )}
        </Card>
      </main>

      <Modal open={resModal} onClose={() => setResModal(false)} title={`Book a Table · ${data.restaurant.name}`}>
        <form onSubmit={submitReservation} className="space-y-3">
          <Input label="Your Name" required value={resName} onChange={(e) => setResName(e.target.value)} />
          <Input label="Phone" required value={resPhone} onChange={(e) => setResPhone(e.target.value)} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Guests" type="number" min={1} value={resGuests} onChange={(e) => setResGuests(e.target.value)} />
            <Input label="Date & Time" type="datetime-local" value={resTime} onChange={(e) => setResTime(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setResModal(false)}>Cancel</Button>
            <Button type="submit">Request Booking</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
