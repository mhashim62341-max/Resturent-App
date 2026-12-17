import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { apiFetch, resolveAuthToken } from '../../lib/api.ts';
import { Button, Card, EmptyState, PageHeader, StatusText } from '../../components/ui/Primitives.tsx';

interface KdsTicket {
  id: number;
  orderNumber: string;
  orderType: string;
  status: string;
  tableNumber: string | null;
  branchName: string;
  notes: string;
  createdAt: string;
  items: Array<{
    id: number;
    productNameSnapshot: string;
    quantity: number;
    variationSnapshotJson: { name: string } | null;
    addonsSnapshotJson: Array<{ name: string }>;
    notes: string;
  }>;
}

export function KitchenDisplayPage() {
  const { activeTenant } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [wsConnected, setWsConnected] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());
  const wsRef = useRef<WebSocket | null>(null);

  const kdsQuery = useQuery({
    queryKey: ['kds-tickets', activeTenant?.restaurantId],
    queryFn: () => apiFetch<{ tickets: KdsTicket[] }>(`/api/t/${activeTenant!.restaurantId}/kds`),
    enabled: Boolean(activeTenant),
  });

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!activeTenant) return;
    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      const token = await resolveAuthToken();
      if (!token || cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'subscribe_tenant', token, restaurantId: activeTenant.restaurantId }));
        setWsConnected(true);
        // Resync state on reconnect
        qc.invalidateQueries({ queryKey: ['kds-tickets', activeTenant.restaurantId] });
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as { type?: string };
          if (msg.type === 'order:created' || msg.type === 'order:updated' || msg.type === 'kds:status_changed') {
            qc.invalidateQueries({ queryKey: ['kds-tickets', activeTenant.restaurantId] });
          }
        } catch {
          // Ignore
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!cancelled) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
    };

    connect();
    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [activeTenant, qc]);

  if (!activeTenant) return null;

  const advanceStatus = async (orderId: number, nextStatus: string) => {
    try {
      await apiFetch(`/api/t/${activeTenant.restaurantId}/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      qc.invalidateQueries({ queryKey: ['kds-tickets', activeTenant.restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Update failed', message: err instanceof Error ? err.message : 'Error' });
    }
  };

  const tickets = kdsQuery.data?.tickets ?? [];

  const nextActionFor = (status: string): { label: string; next: string } | null => {
    if (status === 'pending') return { label: 'Confirm Order', next: 'confirmed' };
    if (status === 'confirmed') return { label: 'Start Preparing', next: 'preparing' };
    if (status === 'preparing') return { label: 'Mark Ready', next: 'ready' };
    if (status === 'ready') return { label: 'Complete & Serve', next: 'completed' };
    return null;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Kitchen Display System"
        subtitle="Live prep queue synchronized across POS, QR tables, and online orders."
        actions={
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
              <span
                className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-500' : 'bg-amber-500'}`}
              />
              {wsConnected ? 'Live WebSocket Connected' : 'Reconnecting...'}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => qc.invalidateQueries({ queryKey: ['kds-tickets', activeTenant.restaurantId] })}
            >
              <RefreshCw className="w-3.5 h-3.5" /> Sync
            </Button>
          </div>
        }
      />

      {tickets.length === 0 ? (
        <EmptyState
          title="Kitchen queue is clear"
          description="New dine-in, takeaway, delivery, and table QR orders will appear here automatically."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {tickets.map((t) => {
            const elapsedMins = Math.max(0, Math.floor((nowTick - new Date(t.createdAt).getTime()) / 60000));
            const action = nextActionFor(t.status);
            return (
              <Card key={t.id} className="p-4 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <div>
                      <p className="text-base font-bold font-mono text-slate-900">{t.orderNumber}</p>
                      <p className="text-xs text-slate-500 capitalize">
                        {t.orderType.replace('_', ' ')} {t.tableNumber ? `· Table ${t.tableNumber}` : ''} · {t.branchName}
                      </p>
                    </div>
                    <div className="text-right">
                      <StatusText status={t.status} />
                      <p className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">{elapsedMins} min ago</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {t.items.map((it) => (
                      <div key={it.id} className="text-sm">
                        <p className="font-semibold text-slate-900">
                          <span className="font-mono mr-1.5">{it.quantity}×</span>
                          {it.productNameSnapshot}
                        </p>
                        {it.variationSnapshotJson && (
                          <p className="text-xs text-slate-500 ml-6">{it.variationSnapshotJson.name}</p>
                        )}
                        {it.addonsSnapshotJson?.length > 0 && (
                          <p className="text-xs text-slate-500 ml-6">
                            + {it.addonsSnapshotJson.map((a) => a.name).join(', ')}
                          </p>
                        )}
                        {it.notes && <p className="text-xs text-amber-700 ml-6">{it.notes}</p>}
                      </div>
                    ))}
                  </div>

                  {t.notes && (
                    <div className="p-2.5 bg-slate-50 rounded-lg text-xs text-slate-700 border border-slate-200">
                      Note: {t.notes}
                    </div>
                  )}
                </div>

                {action && (
                  <Button
                    size="lg"
                    className="w-full"
                    onClick={() => advanceStatus(t.id, action.next)}
                  >
                    {action.label}
                  </Button>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
