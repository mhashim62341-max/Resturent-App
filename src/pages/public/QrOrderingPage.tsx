import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, Minus, Plus, ShoppingBag } from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../../lib/api.ts';
import { useToast } from '../../context/ToastContext.tsx';
import { Button, Card, DishImage, ErrorBanner, Input, StatusText } from '../../components/ui/Primitives.tsx';

interface QrContextPayload {
  context: {
    restaurantId: number;
    restaurantName: string;
    restaurantSlug: string;
    currency: string;
    branchId: number;
    branchName: string;
    tableId: number;
    tableNumber: string;
    tableName: string;
  };
  categories: Array<{ id: number; name: string }>;
  products: Array<{
    id: number;
    categoryId: number;
    name: string;
    description: string;
    imageUrl: string;
    price: string;
    promoPrice: string | null;
  }>;
}

export function QrOrderingPage() {
  const { token } = useParams<{ token: string }>();
  const { pushToast } = useToast();
  const [data, setData] = useState<QrContextPayload | null>(null);
  const [error, setError] = useState('');
  const [cart, setCart] = useState<Array<{ productId: number; name: string; price: number; qty: number }>>([]);
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [orderTracking, setOrderTracking] = useState<{ orderNumber: string; trackingToken: string; status: string } | null>(
    null
  );

  useEffect(() => {
    if (!token) return;
    apiFetch<QrContextPayload>(`/api/public/qr/${token}`, {}, { skipAuth: true })
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Invalid QR code'));
  }, [token]);

  useEffect(() => {
    if (!orderTracking?.trackingToken) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'subscribe_tracking', trackingToken: orderTracking.trackingToken }));
    };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data) as { type?: string; payload?: { status?: string } };
        if (msg.type === 'tracking:updated' && msg.payload?.status) {
          setOrderTracking((prev) => (prev ? { ...prev, status: msg.payload!.status! } : prev));
        }
      } catch {
        // Ignore
      }
    };
    return () => ws.close();
  }, [orderTracking?.trackingToken]);

  if (error) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full space-y-4">
          <ErrorBanner message={error} />
          <Link to="/" className="block text-center text-sm font-medium text-slate-900 underline">
            Return Home
          </Link>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="min-h-screen bg-slate-50 p-10 text-center text-sm text-slate-500">Loading table menu...</div>;
  }

  const currency = data.context.currency;
  const subtotal = cart.reduce((s, c) => s + c.price * c.qty, 0);

  const addItem = (p: QrContextPayload['products'][number]) => {
    const price = Number(p.promoPrice ?? p.price);
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === p.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], qty: copy[idx].qty + 1 };
        return copy;
      }
      return [...prev, { productId: p.id, name: p.name, price, qty: 1 }];
    });
  };

  const submitQrOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cart.length || !token) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ orderNumber: string; status: string; trackingToken: string }>(
        '/api/public/orders',
        {
          method: 'POST',
          body: JSON.stringify({
            qrToken: token,
            orderType: 'qr',
            customerName: guestName,
            customerPhone: guestPhone,
            notes,
            lines: cart.map((c) => ({ productId: c.productId, quantity: c.qty })),
          }),
        },
        { skipAuth: true }
      );
      setCart([]);
      setOrderTracking({ orderNumber: res.orderNumber, status: res.status, trackingToken: res.trackingToken });
      pushToast({ type: 'success', title: `Sent to kitchen (${res.orderNumber})` });
    } catch (err) {
      pushToast({ type: 'error', title: 'Order failed', message: err instanceof Error ? err.message : '' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      <header className="bg-white border-b border-slate-200 px-5 py-4 sticky top-0 z-30">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-base font-semibold text-slate-900">{data.context.restaurantName}</h1>
            <p className="text-xs text-slate-600">
              {data.context.branchName} · <span className="font-semibold text-slate-900">Table {data.context.tableNumber}</span>
            </p>
          </div>
          <Link to={`/r/${data.context.restaurantSlug}`} className="text-xs text-slate-600 underline">
            Storefront
          </Link>
        </div>
      </header>

      <main className="max-w-3xl mx-auto p-5 space-y-6">
        {orderTracking && (
          <Card className="p-5 bg-emerald-50 border-emerald-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Order {orderTracking.orderNumber} · Status: <StatusText status={orderTracking.status} />
                </p>
                <p className="text-xs text-slate-600">Live kitchen progress updates automatically here.</p>
              </div>
            </div>
            <Link to={`/track/${orderTracking.trackingToken}`} className="text-xs font-semibold underline">
              Receipt & Tracker
            </Link>
          </Card>
        )}

        <div className="space-y-3">
          {data.categories.map((cat) => {
            const catItems = data.products.filter((p) => p.categoryId === cat.id);
            if (!catItems.length) return null;
            return (
              <div key={cat.id} className="space-y-2.5">
                <h2 className="text-sm font-semibold text-slate-900 pt-2">{cat.name}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {catItems.map((p) => (
                    <Card key={p.id} className="p-3 flex items-center gap-3">
                      <DishImage src={p.imageUrl} alt={p.name} className="w-16 h-16 rounded-lg shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">{p.name}</p>
                        <p className="text-xs font-mono text-slate-700 tabular-nums mt-0.5">
                          {formatMoney(p.promoPrice ?? p.price, currency)}
                        </p>
                        <Button size="sm" variant="outline" className="mt-2" onClick={() => addItem(p)}>
                          <Plus className="w-3 h-3" /> Add
                        </Button>
                      </div>
                    </Card>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {cart.length > 0 && (
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <ShoppingBag className="w-4 h-4" /> Table {data.context.tableNumber} Tray
              </h3>
              <span className="font-mono text-sm font-semibold tabular-nums">{formatMoney(subtotal, currency)}</span>
            </div>
            <div className="divide-y divide-slate-100">
              {cart.map((c) => (
                <div key={c.productId} className="py-2 flex items-center justify-between text-xs">
                  <span>{c.name}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="p-1 border rounded"
                      onClick={() =>
                        setCart((prev) =>
                          prev
                            .map((i) => (i.productId === c.productId ? { ...i, qty: i.qty - 1 } : i))
                            .filter((i) => i.qty > 0)
                        )
                      }
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="font-mono">{c.qty}</span>
                    <button
                      type="button"
                      className="p-1 border rounded"
                      onClick={() =>
                        setCart((prev) =>
                          prev.map((i) => (i.productId === c.productId ? { ...i, qty: i.qty + 1 } : i))
                        )
                      }
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <form onSubmit={submitQrOrder} className="space-y-3 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="Your Name" required value={guestName} onChange={(e) => setGuestName(e.target.value)} />
                <Input label="Phone" required value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} />
              </div>
              <Input label="Kitchen Notes (Optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
              <Button type="submit" disabled={busy} className="w-full">
                {busy ? 'Sending...' : `Send Order to Table ${data.context.tableNumber}`}
              </Button>
            </form>
          </Card>
        )}
      </main>
    </div>
  );
}

export function OrderTrackingPage() {
  const { trackingToken } = useParams<{ trackingToken: string }>();
  const [order, setOrder] = useState<{
    orderNumber: string;
    orderType: string;
    status: string;
    paymentStatus: string;
    totalAmount: string;
    createdAt: string;
    restaurantName: string;
    currency: string;
    items: Array<{ productNameSnapshot: string; quantity: number; lineTotal: string }>;
  } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!trackingToken) return;
    apiFetch<{ order: NonNullable<typeof order> }>(`/api/public/orders/track/${trackingToken}`, {}, { skipAuth: true })
      .then((res) => setOrder(res.order))
      .catch((err) => setError(err instanceof Error ? err.message : 'Order not found'));

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'subscribe_tracking', trackingToken }));
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data) as { type?: string; payload?: { status?: string } };
        if (msg.type === 'tracking:updated' && msg.payload?.status) {
          setOrder((prev) => (prev ? { ...prev, status: msg.payload!.status! } : prev));
        }
      } catch {
        // Ignore
      }
    };
    return () => ws.close();
  }, [trackingToken]);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <Card className="max-w-md w-full p-6 space-y-4">
        {error ? (
          <ErrorBanner message={error} />
        ) : !order ? (
          <p className="text-sm text-slate-500 text-center">Loading order status...</p>
        ) : (
          <>
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <p className="text-xs text-slate-500">{order.restaurantName}</p>
                <h1 className="text-xl font-semibold font-mono text-slate-900">{order.orderNumber}</h1>
                <p className="text-xs text-slate-500 mt-0.5">{formatDateTime(order.createdAt)}</p>
              </div>
              <StatusText status={order.status} />
            </div>

            <div className="divide-y divide-slate-100 text-xs">
              {order.items.map((i, idx) => (
                <div key={idx} className="py-2 flex justify-between">
                  <span>{i.quantity}x {i.productNameSnapshot}</span>
                  <span className="font-mono tabular-nums">{formatMoney(i.lineTotal, order.currency)}</span>
                </div>
              ))}
            </div>

            <div className="border-t border-slate-200 pt-3 flex justify-between text-sm font-semibold">
              <span>Total ({order.paymentStatus})</span>
              <span className="font-mono tabular-nums">{formatMoney(order.totalAmount, order.currency)}</span>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
