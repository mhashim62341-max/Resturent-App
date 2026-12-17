import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Plus,
  ChefHat,
  UtensilsCrossed,
  Users,
  Wallet,
  Receipt,
  CalendarClock,
  Grid,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, formatMoney } from '../../lib/api.ts';
import {
  Button,
  Card,
  ErrorBanner,
  PageHeader,
  Select,
  SimpleBarChart,
} from '../../components/ui/Primitives.tsx';

export function RestaurantDashboard() {
  const { activeTenant, hasService } = useAuth();
  const navigate = useNavigate();
  const [branchId, setBranchId] = useState<string>('');
  const [days, setDays] = useState<number>(14);

  const branchesQuery = useQuery({
    queryKey: ['branches', activeTenant?.restaurantId],
    queryFn: () => apiFetch<{ branches: Array<{ id: number; name: string }> }>(`/api/t/${activeTenant!.restaurantId}/branches`),
    enabled: Boolean(activeTenant),
  });

  const dashQuery = useQuery({
    queryKey: ['tenant-dashboard', activeTenant?.restaurantId, branchId, days],
    queryFn: () =>
      apiFetch<{
        kpis: Record<string, number>;
        charts: {
          dailySales: Array<{ date: string; sales: number; orders: number }>;
          popularItems: Array<{ name: string; qty: number; revenue: number }>;
          paymentMethods: Array<{ method: string; amount: number }>;
          branchPerformance: Array<{ branchId: number; branchName: string; orders: number; revenue: number }>;
        };
      }>(`/api/t/${activeTenant!.restaurantId}/dashboard?days=${days}${branchId ? `&branchId=${branchId}` : ''}`),
    enabled: Boolean(activeTenant),
  });

  if (!activeTenant) {
    return (
      <Card className="p-8 text-center">
        <p className="text-sm font-semibold text-slate-900">No active restaurant workspace selected.</p>
        <p className="text-xs text-slate-500 mt-1">Create or select a restaurant from your account.</p>
      </Card>
    );
  }

  const k = dashQuery.data?.kpis ?? {};
  const c = dashQuery.data?.charts;
  const cur = activeTenant.currency;

  return (
    <div className="space-y-6">
      <PageHeader
        title={activeTenant.name}
        subtitle={`Real-time operational & financial overview · Currency ${cur} · Tax ${activeTenant.taxRate}%`}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="w-44">
              <option value="">All Branches</option>
              {(branchesQuery.data?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
            <Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-36">
              <option value={7}>Last 7 Days</option>
              <option value={14}>Last 14 Days</option>
              <option value={30}>Last 30 Days</option>
            </Select>
          </div>
        }
      />

      {!activeTenant.onboardingCompleted && (
        <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-slate-900 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Complete your restaurant setup ({activeTenant.onboardingStep}/10)
              </p>
              <p className="text-xs text-slate-600 mt-0.5">
                Configure your branding, receipt templates, localization, and tax preferences.
              </p>
            </div>
          </div>
          <Button size="sm" onClick={() => navigate('/app/organization')}>
            Finish Setup
          </Button>
        </Card>
      )}

      {dashQuery.isError && <ErrorBanner message="Unable to load restaurant dashboard metrics." />}

      {/* Quick Actions Bar */}
      <div className="flex flex-wrap gap-2">
        {hasService('pos') && (
          <Button size="sm" onClick={() => navigate('/app/pos')}>
            <Plus className="w-3.5 h-3.5" /> New Order
          </Button>
        )}
        {hasService('menu') && (
          <Button size="sm" variant="outline" onClick={() => navigate('/app/menu-tables')}>
            <UtensilsCrossed className="w-3.5 h-3.5" /> Add Product
          </Button>
        )}
        {hasService('customers') && (
          <Button size="sm" variant="outline" onClick={() => navigate('/app/operations')}>
            <Users className="w-3.5 h-3.5" /> Customers
          </Button>
        )}
        {hasService('expenses') && (
          <Button size="sm" variant="outline" onClick={() => navigate('/app/inventory-finance')}>
            <Receipt className="w-3.5 h-3.5" /> Add Expense
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => navigate('/app/orders')}>
          <Wallet className="w-3.5 h-3.5" /> Open Cash Register
        </Button>
        {hasService('tables') && (
          <Button size="sm" variant="outline" onClick={() => navigate('/app/menu-tables')}>
            <Grid className="w-3.5 h-3.5" /> Manage Tables
          </Button>
        )}
        {hasService('kds') && (
          <Button size="sm" variant="outline" onClick={() => navigate('/app/kds')}>
            <ChefHat className="w-3.5 h-3.5" /> View Kitchen
          </Button>
        )}
        {hasService('reservations') && (
          <Button size="sm" variant="outline" onClick={() => navigate('/app/operations')}>
            <CalendarClock className="w-3.5 h-3.5" /> Add Reservation
          </Button>
        )}
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {[
          ["Today's Gross Sales", formatMoney(k['todayGrossSales'] ?? 0, cur)],
          ["Today's Net Sales", formatMoney(k['todayNetSales'] ?? 0, cur)],
          ['Discounts', formatMoney(k['todayDiscounts'] ?? 0, cur)],
          ['Refunds', formatMoney(k['todayRefunds'] ?? 0, cur)],
          ['Estimated Gross Profit', formatMoney(k['estimatedGrossProfit'] ?? 0, cur)],
          ['Orders Today', k['todayOrders'] ?? 0],
          ['Pending / Active Orders', k['pendingOrders'] ?? 0],
          ['Completed Orders', k['completedOrders'] ?? 0],
          ['Active Tables', `${k['activeTables'] ?? 0} / ${k['totalTables'] ?? 0}`],
          ['Reservations Upcoming', k['upcomingReservations'] ?? 0],
          ['Customers', k['customersCount'] ?? 0],
          ['Low-Stock Ingredients', k['lowStockCount'] ?? 0],
          ['Monthly Expenses', formatMoney(k['monthlyExpenses'] ?? 0, cur)],
          ['Cost of Goods Sold (Today)', formatMoney(k['todayCogs'] ?? 0, cur)],
        ].map(([label, val]) => (
          <Card key={String(label)} className="p-4">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-1 truncate">{val}</p>
          </Card>
        ))}
      </div>

      {/* Charts & Breakdown Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Daily Sales Trend</h2>
            <span className="text-xs text-slate-500">Last {days} days</span>
          </div>
          <SimpleBarChart
            data={(c?.dailySales ?? []).map((d) => ({ label: d.date.slice(5), value: d.sales }))}
            valueFormatter={(v) => formatMoney(v, cur)}
          />
        </Card>

        <Card className="lg:col-span-5 p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Popular Menu Items</h2>
          <div className="divide-y divide-slate-100">
            {(c?.popularItems ?? []).length === 0 ? (
              <p className="text-xs text-slate-500 py-4">No item sales recorded yet.</p>
            ) : (
              (c?.popularItems ?? []).map((item) => (
                <div key={item.name} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">{item.name}</p>
                    <p className="text-slate-500">{item.qty} sold</p>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatMoney(item.revenue, cur)}
                  </span>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Payment Methods</h2>
          <div className="divide-y divide-slate-100">
            {(c?.paymentMethods ?? []).length === 0 ? (
              <p className="text-xs text-slate-500 py-3">No payments recorded yet.</p>
            ) : (
              (c?.paymentMethods ?? []).map((pm) => (
                <div key={pm.method} className="py-2 flex items-center justify-between text-xs">
                  <span className="capitalize font-medium text-slate-700">{pm.method.replace('_', ' ')}</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatMoney(pm.amount, cur)}
                  </span>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Branch Performance</h2>
          <div className="divide-y divide-slate-100">
            {(c?.branchPerformance ?? []).map((bp) => (
              <div key={bp.branchId} className="py-2 flex items-center justify-between text-xs">
                <div>
                  <p className="font-medium text-slate-900">{bp.branchName}</p>
                  <p className="text-slate-500">{bp.orders} orders</p>
                </div>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {formatMoney(bp.revenue, cur)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
