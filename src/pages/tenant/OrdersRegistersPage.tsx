import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { apiFetch, formatDateTime, formatMoney } from '../../lib/api.ts';
import { Button, Card, Input, Modal, PageHeader, Select, StatusText } from '../../components/ui/Primitives.tsx';

export function OrdersRegistersPage() {
  const { activeTenant } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'orders' | 'registers'>('orders');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [addPayAmount, setAddPayAmount] = useState(0);
  const [addPayMethod, setAddPayMethod] = useState('cash');
  const [refundAmount, setRefundAmount] = useState(0);
  const [refundReason, setRefundReason] = useState('');
  const [cancelReason, setCancelReason] = useState('');

  // Cash Register State
  const [openRegId, setOpenRegId] = useState<number>(0);
  const [openingCash, setOpeningCash] = useState<number>(10000);
  const [closingSessionId, setClosingSessionId] = useState<number | null>(null);
  const [actualClosing, setActualClosing] = useState<number>(0);

  const ordersQuery = useQuery({
    queryKey: ['orders', activeTenant?.restaurantId, statusFilter, typeFilter, search, page],
    queryFn: () =>
      apiFetch<{
        orders: Array<{
          order: { id: number; orderNumber: string; orderType: string; status: string; paymentStatus: string; totalAmount: string; paidAmount: string; createdAt: string };
          branchName: string;
          tableNumber: string | null;
          customerName: string | null;
        }>;
        total: number;
      }>(
        `/api/t/${activeTenant!.restaurantId}/orders?page=${page}&pageSize=15&status=${statusFilter}&orderType=${typeFilter}&search=${encodeURIComponent(search)}`
      ),
    enabled: Boolean(activeTenant),
  });

  const detailQuery = useQuery({
    queryKey: ['order-detail', activeTenant?.restaurantId, selectedOrderId],
    queryFn: () =>
      apiFetch<{
        order: { id: number; orderNumber: string; orderType: string; status: string; paymentStatus: string; subtotal: string; discountAmount: string; taxAmount: string; serviceChargeAmount: string; totalAmount: string; paidAmount: string; createdAt: string };
        items: Array<{ id: number; productNameSnapshot: string; quantity: number; lineTotal: string }>;
        payments: Array<{ id: number; amount: string; method: string; reference: string; paidAt: string }>;
        refunds: Array<{ id: number; amount: string; method: string; reason: string; createdAt: string }>;
        history: Array<{ entry: { id: number; fromStatus: string; toStatus: string; note: string; createdAt: string }; actorName: string | null }>;
      }>(`/api/t/${activeTenant!.restaurantId}/orders/${selectedOrderId}`),
    enabled: Boolean(activeTenant && selectedOrderId),
  });

  const registersQuery = useQuery({
    queryKey: ['registers', activeTenant?.restaurantId],
    queryFn: () =>
      apiFetch<{
        registers: Array<{ register: { id: number; name: string }; branchName: string }>;
        sessions: Array<{
          session: { id: number; openingCash: string; cashSalesTotal: string; cashExpensesTotal: string; cashRefundsTotal: string; expectedBalance: string; actualClosingBalance: string | null; cashDifference: string | null; status: string; openedAt: string; closedAt: string | null };
          registerName: string;
          openedByName: string;
        }>;
      }>(`/api/t/${activeTenant!.restaurantId}/registers`),
    enabled: Boolean(activeTenant),
  });

  React.useEffect(() => {
    const first = registersQuery.data?.registers[0];
    if (first && !openRegId) setOpenRegId(first.register.id);
  }, [registersQuery.data, openRegId]);

  if (!activeTenant) return null;
  const cur = activeTenant.currency;

  const openSession = (registersQuery.data?.sessions ?? []).find((s) => s.session.status === 'open');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Orders & Cash Registers"
        subtitle="Track order lifecycles, process split payments or refunds, print receipts, and reconcile register shifts."
      />

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setTab('orders')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
            tab === 'orders' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Order History & Refunds
        </button>
        <button
          type="button"
          onClick={() => setTab('registers')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
            tab === 'registers' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Cash Registers & Shifts
        </button>
      </div>

      {tab === 'orders' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Input
              placeholder="Search order # or note..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-60"
            />
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-44">
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="confirmed">Confirmed</option>
              <option value="preparing">Preparing</option>
              <option value="ready">Ready</option>
              <option value="out_for_delivery">Out for Delivery</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </Select>
            <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="w-40">
              <option value="all">All Types</option>
              <option value="dine_in">Dine-in</option>
              <option value="qr">QR Table</option>
              <option value="takeaway">Takeaway</option>
              <option value="delivery">Delivery</option>
              <option value="online">Online</option>
            </Select>
          </div>

          <Card className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                  <th className="py-3 px-4 font-medium">Order #</th>
                  <th className="py-3 px-4 font-medium">Type / Location</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Payment</th>
                  <th className="py-3 px-4 font-medium text-right">Total</th>
                  <th className="py-3 px-4 font-medium text-right">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(ordersQuery.data?.orders ?? []).map((row) => (
                  <tr
                    key={row.order.id}
                    onClick={() => setSelectedOrderId(row.order.id)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900">{row.order.orderNumber}</td>
                    <td className="py-3 px-4 text-xs text-slate-600 capitalize">
                      {row.order.orderType.replace('_', ' ')} · {row.branchName}
                      {row.tableNumber ? ` · ${row.tableNumber}` : ''}
                    </td>
                    <td className="py-3 px-4"><StatusText status={row.order.status} /></td>
                    <td className="py-3 px-4">
                      <StatusText status={row.order.paymentStatus} />
                      <span className="text-xs text-slate-500 font-mono ml-1.5">
                        ({formatMoney(row.order.paidAmount, cur)})
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                      {formatMoney(row.order.totalAmount, cur)}
                    </td>
                    <td className="py-3 px-4 text-right text-xs text-slate-500">
                      {formatDateTime(row.order.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>Total orders: {ordersQuery.data?.total ?? 0}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page * 15 >= (ordersQuery.data?.total ?? 0)}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </div>
      )}

      {tab === 'registers' && (
        <div className="space-y-6">
          <Card className="p-5 flex flex-col sm:flex-row items-start sm:items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-3">
              <Select label="Cash Register" value={openRegId} onChange={(e) => setOpenRegId(Number(e.target.value))}>
                {(registersQuery.data?.registers ?? []).map((r) => (
                  <option key={r.register.id} value={r.register.id}>
                    {r.register.name} ({r.branchName})
                  </option>
                ))}
              </Select>
              <Input
                label={`Opening Cash (${cur})`}
                type="number"
                min={0}
                value={openingCash}
                onChange={(e) => setOpeningCash(Number(e.target.value))}
              />
              <Button
                onClick={async () => {
                  try {
                    await apiFetch(`/api/t/${activeTenant.restaurantId}/registers/open`, {
                      method: 'POST',
                      body: JSON.stringify({ registerId: openRegId, openingCash }),
                    });
                    pushToast({ type: 'success', title: 'Cash register shift opened' });
                    qc.invalidateQueries({ queryKey: ['registers', activeTenant.restaurantId] });
                  } catch (err) {
                    pushToast({ type: 'error', title: 'Cannot open register', message: err instanceof Error ? err.message : 'Error' });
                  }
                }}
              >
                Open Register Shift
              </Button>
            </div>
          </Card>

          <Card className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                  <th className="py-3 px-4 font-medium">Register / Opened By</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Opening</th>
                  <th className="py-3 px-4 font-medium text-right">Cash Sales</th>
                  <th className="py-3 px-4 font-medium text-right">Cash Refunds/Exp</th>
                  <th className="py-3 px-4 font-medium text-right">Expected</th>
                  <th className="py-3 px-4 font-medium text-right">Variance</th>
                  <th className="py-3 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(registersQuery.data?.sessions ?? []).map(({ session, registerName, openedByName }) => (
                  <tr key={session.id}>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{registerName}</p>
                      <p className="text-xs text-slate-500">{openedByName} · {formatDateTime(session.openedAt)}</p>
                    </td>
                    <td className="py-3 px-4"><StatusText status={session.status} /></td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{formatMoney(session.openingCash, cur)}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{formatMoney(session.cashSalesTotal, cur)}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      -{formatMoney(Number(session.cashExpensesTotal) + Number(session.cashRefundsTotal), cur)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                      {formatMoney(session.expectedBalance, cur)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {session.cashDifference != null ? formatMoney(session.cashDifference, cur) : '—'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {session.status === 'open' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setActualClosing(Number(session.expectedBalance));
                            setClosingSessionId(session.id);
                          }}
                        >
                          Close Shift
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* Order Detail Modal (Receipt, Payment, Refund, Cancel) */}
      <Modal
        open={Boolean(selectedOrderId)}
        onClose={() => setSelectedOrderId(null)}
        title={`Order ${detailQuery.data?.order.orderNumber ?? ''}`}
        maxWidth="max-w-2xl"
      >
        {detailQuery.data && (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <StatusText status={detailQuery.data.order.status} />
                <span className="mx-2 text-slate-300">·</span>
                <StatusText status={detailQuery.data.order.paymentStatus} />
              </div>
              <Button size="sm" variant="outline" onClick={() => window.print()}>
                <Printer className="w-4 h-4" /> Print Receipt
              </Button>
            </div>

            <div className="space-y-1.5">
              {detailQuery.data.items.map((it) => (
                <div key={it.id} className="flex justify-between text-xs py-1 border-b border-slate-100">
                  <span>{it.quantity}× {it.productNameSnapshot}</span>
                  <span className="font-mono">{formatMoney(it.lineTotal, cur)}</span>
                </div>
              ))}
              <div className="flex justify-between font-semibold pt-2">
                <span>Total ({formatMoney(detailQuery.data.order.paidAmount, cur)} paid)</span>
                <span className="font-mono">{formatMoney(detailQuery.data.order.totalAmount, cur)}</span>
              </div>
            </div>

            {/* Record Additional Payment if unpaid/partial */}
            {Number(detailQuery.data.order.paidAmount) < Number(detailQuery.data.order.totalAmount) && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5 no-print">
                <p className="text-xs font-semibold text-slate-900">Record Payment</p>
                <div className="flex flex-wrap gap-2 items-end">
                  <Select value={addPayMethod} onChange={(e) => setAddPayMethod(e.target.value)}>
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="digital">Digital</option>
                  </Select>
                  <Input
                    type="number"
                    value={addPayAmount || Number(detailQuery.data.order.totalAmount) - Number(detailQuery.data.order.paidAmount)}
                    onChange={(e) => setAddPayAmount(Number(e.target.value))}
                  />
                  <Button
                    size="sm"
                    onClick={async () => {
                      const amt =
                        addPayAmount ||
                        Number(detailQuery.data!.order.totalAmount) - Number(detailQuery.data!.order.paidAmount);
                      await apiFetch(`/api/t/${activeTenant.restaurantId}/orders/${selectedOrderId}/payments`, {
                        method: 'POST',
                        body: JSON.stringify({
                          amount: amt,
                          method: addPayMethod,
                          idempotencyKey: `ordpay_${selectedOrderId}_${Date.now()}`,
                          registerSessionId: openSession?.session.id ?? null,
                        }),
                      });
                      pushToast({ type: 'success', title: 'Payment recorded' });
                      qc.invalidateQueries({ queryKey: ['order-detail', activeTenant.restaurantId, selectedOrderId] });
                      qc.invalidateQueries({ queryKey: ['orders', activeTenant.restaurantId] });
                    }}
                  >
                    Record Payment
                  </Button>
                </div>
              </div>
            )}

            {/* Issue Refund */}
            {Number(detailQuery.data.order.paidAmount) > 0 && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5 no-print">
                <p className="text-xs font-semibold text-slate-900">Issue Refund</p>
                <div className="flex flex-wrap gap-2 items-end">
                  <Input
                    placeholder="Amount"
                    type="number"
                    value={refundAmount}
                    onChange={(e) => setRefundAmount(Number(e.target.value))}
                    className="w-32"
                  />
                  <Input
                    placeholder="Reason for refund"
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                    className="flex-1"
                  />
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={async () => {
                      try {
                        await apiFetch(`/api/t/${activeTenant.restaurantId}/orders/${selectedOrderId}/refund`, {
                          method: 'POST',
                          body: JSON.stringify({
                            amount: refundAmount,
                            method: 'cash',
                            reason: refundReason,
                            registerSessionId: openSession?.session.id ?? null,
                          }),
                        });
                        pushToast({ type: 'success', title: 'Refund processed' });
                        setRefundAmount(0);
                        setRefundReason('');
                        qc.invalidateQueries({ queryKey: ['order-detail', activeTenant.restaurantId, selectedOrderId] });
                        qc.invalidateQueries({ queryKey: ['orders', activeTenant.restaurantId] });
                      } catch (err) {
                        pushToast({ type: 'error', title: 'Refund error', message: err instanceof Error ? err.message : 'Error' });
                      }
                    }}
                  >
                    Refund
                  </Button>
                </div>
              </div>
            )}

            {/* Cancel Order */}
            {detailQuery.data.order.status !== 'cancelled' && detailQuery.data.order.status !== 'completed' && (
              <div className="flex gap-2 items-end no-print">
                <Input
                  placeholder="Cancellation reason..."
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="flex-1"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await apiFetch(`/api/t/${activeTenant.restaurantId}/orders/${selectedOrderId}/status`, {
                      method: 'PATCH',
                      body: JSON.stringify({ status: 'cancelled', cancellationReason: cancelReason || 'Cancelled by staff' }),
                    });
                    pushToast({ type: 'info', title: 'Order cancelled' });
                    qc.invalidateQueries({ queryKey: ['order-detail', activeTenant.restaurantId, selectedOrderId] });
                    qc.invalidateQueries({ queryKey: ['orders', activeTenant.restaurantId] });
                  }}
                >
                  Cancel Order
                </Button>
              </div>
            )}

            {/* Status History */}
            <div className="space-y-1.5 pt-2 border-t border-slate-200 text-xs">
              <p className="font-semibold text-slate-900">Status History</p>
              {detailQuery.data.history.map((h) => (
                <div key={h.entry.id} className="flex justify-between text-slate-600">
                  <span>
                    {h.entry.fromStatus ? `${h.entry.fromStatus} -> ` : ''}
                    <strong>{h.entry.toStatus}</strong> {h.actorName ? `by ${h.actorName}` : ''}
                  </span>
                  <span className="font-mono text-slate-400">{formatDateTime(h.entry.createdAt)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      {/* Close Register Shift Modal */}
      <Modal
        open={Boolean(closingSessionId)}
        onClose={() => setClosingSessionId(null)}
        title="Close Register Shift"
      >
        <div className="space-y-4">
          <Input
            label={`Actual Counted Cash (${cur})`}
            type="number"
            min={0}
            value={actualClosing}
            onChange={(e) => setActualClosing(Number(e.target.value))}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setClosingSessionId(null)}>Cancel</Button>
            <Button
              onClick={async () => {
                await apiFetch(`/api/t/${activeTenant.restaurantId}/registers/sessions/${closingSessionId}/close`, {
                  method: 'POST',
                  body: JSON.stringify({ actualClosingBalance: actualClosing }),
                });
                pushToast({ type: 'success', title: 'Register closed and reconciled' });
                setClosingSessionId(null);
                qc.invalidateQueries({ queryKey: ['registers', activeTenant.restaurantId] });
              }}
            >
              Confirm Closure
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
