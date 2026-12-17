import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw, Shield, CreditCard, MessageSquare, Settings, Activity } from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../../lib/api.ts';
import { ALL_SERVICES } from '../../server/constants.ts';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  Modal,
  PageHeader,
  Select,
  StatusText,
} from '../../components/ui/Primitives.tsx';
import { useToast } from '../../context/ToastContext.tsx';

type AdminTab = 'overview' | 'restaurants' | 'plans' | 'billing' | 'support' | 'settings' | 'audit';

export function SuperAdminConsole() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Modals
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState(1);
  const [servicesModalRest, setServicesModalRest] = useState<{
    id: number;
    name: string;
    services: Array<{ serviceKey: string; enabled: boolean }>;
  } | null>(null);
  const [planModalRest, setPlanModalRest] = useState<{ id: number; name: string } | null>(null);
  const [payInvoice, setPayInvoice] = useState<{ id: number; invoiceNumber: string; amount: string } | null>(null);
  const [activeTicketId, setActiveTicketId] = useState<number | null>(null);

  // Onboarding Wizard State (10 Steps)
  const [wiz, setWiz] = useState({
    name: '',
    slug: '',
    ownerName: '',
    ownerEmail: '',
    ownerPassword: '',
    phone: '',
    address: '',
    logoUrl: '',
    coverUrl: '/src/assets/images/hero_restaurant_cover_1797438842697.jpg',
    firstBranchName: 'Main Flagship Branch',
    currency: 'PKR',
    timezone: 'Asia/Karachi',
    taxRate: 16,
    planId: 3,
    trialDays: 14,
    enabledServices: ALL_SERVICES.map((s) => s.key) as string[],
  });

  // Plan assign state
  const [assignPlanId, setAssignPlanId] = useState(3);
  const [assignCycle, setAssignCycle] = useState<'monthly' | 'annual'>('monthly');
  const [assignStatus, setAssignStatus] = useState<'trial' | 'active'>('active');

  // Manual payment state
  const [payMethod, setPayMethod] = useState('bank_transfer');
  const [payRef, setPayRef] = useState('');

  // Support reply state
  const [replyText, setReplyText] = useState('');
  const [replyStatus, setReplyStatus] = useState('in_progress');

  // Queries
  const overviewQuery = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () =>
      apiFetch<{
        metrics: Record<string, number>;
        recentActivity: Array<{
          id: number;
          action: string;
          entityType: string;
          reference: string;
          actorName: string | null;
          createdAt: string;
        }>;
      }>('/api/admin/overview'),
  });

  const restaurantsQuery = useQuery({
    queryKey: ['admin-restaurants', search, statusFilter],
    queryFn: () =>
      apiFetch<{
        restaurants: Array<{
          id: number;
          name: string;
          slug: string;
          email: string;
          status: string;
          currency: string;
          branchCount: number;
          staffCount: number;
          plan: { id: number; name: string } | null;
          subscription: { status: string; currentPeriodEnd: string } | null;
          services: Array<{ serviceKey: string; enabled: boolean }>;
          isDemo: boolean;
        }>;
      }>(`/api/admin/restaurants?search=${encodeURIComponent(search)}&status=${encodeURIComponent(statusFilter)}`),
  });

  const plansQuery = useQuery({
    queryKey: ['admin-plans'],
    queryFn: () =>
      apiFetch<{
        plans: Array<{
          id: number;
          code: string;
          name: string;
          description: string;
          monthlyPrice: string;
          annualPrice: string;
          trialDays: number;
          maxBranches: number;
          maxStaff: number;
          storageLimitMb: number;
          isActive: boolean;
        }>;
      }>('/api/admin/plans'),
  });

  const billingQuery = useQuery({
    queryKey: ['admin-billing'],
    queryFn: () =>
      apiFetch<{
        invoices: Array<{
          invoice: { id: number; invoiceNumber: string; amount: string; currency: string; status: string; dueDate: string; notes: string };
          restaurantName: string;
        }>;
      }>('/api/admin/billing'),
    enabled: tab === 'billing',
  });

  const supportQuery = useQuery({
    queryKey: ['admin-support'],
    queryFn: () =>
      apiFetch<{
        tickets: Array<{
          ticket: { id: number; subject: string; category: string; priority: string; status: string; updatedAt: string };
          restaurantName: string | null;
          creatorName: string;
        }>;
      }>('/api/admin/support'),
    enabled: tab === 'support',
  });

  const ticketMsgsQuery = useQuery({
    queryKey: ['admin-ticket-msgs', activeTicketId],
    queryFn: () =>
      apiFetch<{
        messages: Array<{ msg: { id: number; message: string; isInternalNote: boolean; createdAt: string }; senderName: string }>;
      }>(`/api/admin/support/${activeTicketId}`),
    enabled: Boolean(activeTicketId),
  });

  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () =>
      apiFetch<{
        settings: {
          platformName: string;
          defaultCurrency: string;
          defaultTimezone: string;
          supportEmail: string;
          supportPhone: string;
          defaultTrialDays: number;
          maintenanceMode: boolean;
          backupNote: string;
        };
      }>('/api/admin/settings'),
    enabled: tab === 'settings',
  });

  const auditQuery = useQuery({
    queryKey: ['admin-audit'],
    queryFn: () =>
      apiFetch<{
        logs: Array<{
          log: { id: number; action: string; entityType: string; entityId: string; reference: string; createdAt: string };
          actorName: string | null;
          actorEmail: string | null;
        }>;
      }>('/api/admin/audit-logs'),
    enabled: tab === 'audit',
  });

  const [platForm, setPlatForm] = useState({
    platformName: 'RestoForge',
    defaultCurrency: 'PKR',
    defaultTimezone: 'Asia/Karachi',
    supportEmail: 'support@restoforge.app',
    supportPhone: '',
    defaultTrialDays: 14,
    maintenanceMode: false,
    backupNote: '',
  });

  React.useEffect(() => {
    if (settingsQuery.data?.settings) {
      setPlatForm(settingsQuery.data.settings);
    }
  }, [settingsQuery.data]);

  const handleCreateRestaurant = async () => {
    try {
      await apiFetch('/api/admin/restaurants', {
        method: 'POST',
        body: JSON.stringify(wiz),
      });
      pushToast({ type: 'success', title: 'Restaurant onboarded', message: `${wiz.name} is ready.` });
      setWizardOpen(false);
      setWizardStep(1);
      qc.invalidateQueries({ queryKey: ['admin-restaurants'] });
      qc.invalidateQueries({ queryKey: ['admin-overview'] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Onboarding failed', message: err instanceof Error ? err.message : 'Error' });
    }
  };

  const handleStatusChange = async (id: number, status: 'active' | 'suspended' | 'archived') => {
    await apiFetch(`/api/admin/restaurants/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    pushToast({ type: 'success', title: `Restaurant marked ${status}` });
    qc.invalidateQueries({ queryKey: ['admin-restaurants'] });
    qc.invalidateQueries({ queryKey: ['admin-overview'] });
  };

  const handleSaveServices = async () => {
    if (!servicesModalRest) return;
    await apiFetch(`/api/admin/restaurants/${servicesModalRest.id}/services`, {
      method: 'PUT',
      body: JSON.stringify({ services: servicesModalRest.services }),
    });
    pushToast({ type: 'success', title: 'Services updated' });
    setServicesModalRest(null);
    qc.invalidateQueries({ queryKey: ['admin-restaurants'] });
  };

  const handleAssignPlan = async () => {
    if (!planModalRest) return;
    await apiFetch(`/api/admin/restaurants/${planModalRest.id}/subscription`, {
      method: 'POST',
      body: JSON.stringify({
        planId: assignPlanId,
        billingCycle: assignCycle,
        status: assignStatus,
      }),
    });
    pushToast({ type: 'success', title: 'Subscription plan assigned' });
    setPlanModalRest(null);
    qc.invalidateQueries({ queryKey: ['admin-restaurants'] });
    qc.invalidateQueries({ queryKey: ['admin-billing'] });
  };

  const handleRecordInvoicePayment = async () => {
    if (!payInvoice) return;
    await apiFetch(`/api/admin/billing/invoices/${payInvoice.id}/pay`, {
      method: 'POST',
      body: JSON.stringify({
        amount: Number(payInvoice.amount),
        method: payMethod,
        reference: payRef,
        status: 'verified',
      }),
    });
    pushToast({ type: 'success', title: 'Payment verified & recorded' });
    setPayInvoice(null);
    setPayRef('');
    qc.invalidateQueries({ queryKey: ['admin-billing'] });
    qc.invalidateQueries({ queryKey: ['admin-overview'] });
  };

  const handleResetDemo = async () => {
    await apiFetch('/api/admin/demo/reset', { method: 'POST' });
    pushToast({ type: 'success', title: 'Demo data reset cleanly (production records untouched)' });
    qc.invalidateQueries();
  };

  const m = overviewQuery.data?.metrics ?? {};

  return (
    <div className="space-y-6">
      <PageHeader
        title="Super Admin Console"
        subtitle="Manage multi-tenant restaurants, subscription billing, service entitlements, and platform health."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={handleResetDemo}>
              <RefreshCw className="w-3.5 h-3.5" /> Reset Demo Data
            </Button>
            <Button size="sm" onClick={() => setWizardOpen(true)}>
              <Plus className="w-4 h-4" /> Onboard Restaurant
            </Button>
          </>
        }
      />

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
        {(
          [
            ['overview', 'Overview'],
            ['restaurants', 'Restaurants'],
            ['plans', 'Plans'],
            ['billing', 'Billing & Invoices'],
            ['support', 'Support Tickets'],
            ['settings', 'Platform Settings'],
            ['audit', 'Audit Logs'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
              tab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {overviewQuery.isError && <ErrorBanner message="Failed to load Super Admin metrics." />}

      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              ['Total Restaurants', m['totalRestaurants'] ?? 0],
              ['Active Tenants', m['activeRestaurants'] ?? 0],
              ['Trial Tenants', m['trialRestaurants'] ?? 0],
              ['Suspended', m['suspendedRestaurants'] ?? 0],
              ['Total Branches', m['totalBranches'] ?? 0],
              ['Platform Users', m['totalUsers'] ?? 0],
              ['MRR (Monthly Recurring)', formatMoney(m['mrr'] ?? 0)],
              ['Subscription Revenue', formatMoney(m['subscriptionRevenue'] ?? 0)],
            ].map(([label, val]) => (
              <Card key={String(label)} className="p-4">
                <p className="text-xs text-slate-500">{label}</p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">{val}</p>
              </Card>
            ))}
          </div>

          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">Recent Platform Activity</h2>
            <div className="divide-y divide-slate-100">
              {(overviewQuery.data?.recentActivity ?? []).map((act) => (
                <div key={act.id} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                  <div>
                    <span className="font-semibold text-slate-900">{act.action}</span>
                    <span className="text-slate-500"> · {act.actorName || 'System'}</span>
                    {act.reference && <span className="text-slate-500"> · {act.reference}</span>}
                  </div>
                  <span className="text-slate-400 font-mono tabular-nums whitespace-nowrap">
                    {formatDateTime(act.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === 'restaurants' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <Input
              placeholder="Search restaurants by name, slug, or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="sm:w-80"
            />
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="sm:w-44">
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="trial">Trial</option>
              <option value="suspended">Suspended</option>
            </Select>
          </div>

          <Card className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500 bg-slate-50">
                  <th className="py-3 px-4 font-medium">Restaurant</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Plan</th>
                  <th className="py-3 px-4 font-medium text-right">Branches</th>
                  <th className="py-3 px-4 font-medium text-right">Staff</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(restaurantsQuery.data?.restaurants ?? []).map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">
                        {r.name} {r.isDemo && <span className="text-xs font-normal text-amber-700">· Demo</span>}
                      </p>
                      <p className="text-xs text-slate-500">
                        /r/{r.slug} · {r.email}
                      </p>
                    </td>
                    <td className="py-3 px-4">
                      <StatusText status={r.status} />
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {r.plan?.name ?? 'Unassigned'} · {r.subscription?.status ?? 'none'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.branchCount}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.staffCount}</td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setServicesModalRest({ id: r.id, name: r.name, services: r.services })}
                        >
                          Services
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setAssignPlanId(r.plan?.id ?? 3);
                            setPlanModalRest({ id: r.id, name: r.name });
                          }}
                        >
                          Plan
                        </Button>
                        {r.status === 'suspended' ? (
                          <Button size="sm" variant="secondary" onClick={() => handleStatusChange(r.id, 'active')}>
                            Activate
                          </Button>
                        ) : (
                          <Button size="sm" variant="ghost" onClick={() => handleStatusChange(r.id, 'suspended')}>
                            Suspend
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {tab === 'plans' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {(plansQuery.data?.plans ?? []).map((p) => (
            <Card key={p.id} className="p-5 flex flex-col justify-between space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-slate-900">{p.name}</h3>
                  <StatusText status={p.isActive ? 'active' : 'suspended'} label={p.isActive ? 'Active' : 'Inactive'} />
                </div>
                <p className="text-xs text-slate-500 mt-1">{p.description}</p>
                <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-4">
                  {formatMoney(p.monthlyPrice)}
                  <span className="text-xs font-sans font-normal text-slate-500"> / mo</span>
                </p>
                <p className="text-xs font-mono tabular-nums text-slate-500">
                  {formatMoney(p.annualPrice)} / year
                </p>
              </div>
              <div className="pt-3 border-t border-slate-100 text-xs text-slate-600 space-y-1">
                <p>Max Branches: <span className="font-mono font-semibold">{p.maxBranches}</span></p>
                <p>Max Staff: <span className="font-mono font-semibold">{p.maxStaff}</span></p>
                <p>Storage: <span className="font-mono font-semibold">{p.storageLimitMb} MB</span></p>
                <p>Trial: <span className="font-mono font-semibold">{p.trialDays} days</span></p>
              </div>
            </Card>
          ))}
        </div>
      )}

      {tab === 'billing' && (
        <Card className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500 bg-slate-50">
                <th className="py-3 px-4 font-medium">Invoice #</th>
                <th className="py-3 px-4 font-medium">Restaurant</th>
                <th className="py-3 px-4 font-medium">Amount</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Due Date</th>
                <th className="py-3 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(billingQuery.data?.invoices ?? []).map(({ invoice, restaurantName }) => (
                <tr key={invoice.id}>
                  <td className="py-3 px-4 font-mono text-xs">{invoice.invoiceNumber}</td>
                  <td className="py-3 px-4 font-medium">{restaurantName}</td>
                  <td className="py-3 px-4 font-mono tabular-nums">{formatMoney(invoice.amount, invoice.currency)}</td>
                  <td className="py-3 px-4"><StatusText status={invoice.status} /></td>
                  <td className="py-3 px-4 text-xs text-slate-500">{formatDateTime(invoice.dueDate)}</td>
                  <td className="py-3 px-4 text-right">
                    {invoice.status !== 'paid' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPayInvoice({ id: invoice.id, invoiceNumber: invoice.invoiceNumber, amount: invoice.amount })}
                      >
                        Record Payment
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-5 divide-y divide-slate-100">
            {(supportQuery.data?.tickets ?? []).length === 0 ? (
              <div className="p-6 text-xs text-slate-500">No support tickets yet.</div>
            ) : (
              (supportQuery.data?.tickets ?? []).map(({ ticket, restaurantName, creatorName }) => (
                <button
                  key={ticket.id}
                  type="button"
                  onClick={() => setActiveTicketId(ticket.id)}
                  className={`w-full text-left p-4 hover:bg-slate-50 cursor-pointer ${
                    activeTicketId === ticket.id ? 'bg-slate-50' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900 truncate">{ticket.subject}</p>
                    <StatusText status={ticket.status} />
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {restaurantName || 'Platform'} · {creatorName} · Priority: {ticket.priority}
                  </p>
                </button>
              ))
            )}
          </Card>

          <Card className="lg:col-span-7 p-5">
            {!activeTicketId ? (
              <EmptyState title="Select a support ticket" description="Choose a ticket from the left to view conversation history and reply." />
            ) : (
              <div className="space-y-4">
                <div className="space-y-2.5 max-h-80 overflow-y-auto">
                  {(ticketMsgsQuery.data?.messages ?? []).map((m) => (
                    <div key={m.msg.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                      <div className="flex items-center justify-between text-slate-500 mb-1">
                        <span className="font-semibold text-slate-800">{m.senderName}</span>
                        <span>{formatDateTime(m.msg.createdAt)}</span>
                      </div>
                      <p className="text-slate-800">{m.msg.message}</p>
                    </div>
                  ))}
                </div>
                <div className="space-y-2 pt-3 border-t border-slate-200">
                  <textarea
                    rows={3}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write Super Admin response..."
                    className="w-full p-3 text-sm border border-slate-200 rounded-lg"
                  />
                  <div className="flex items-center justify-between gap-3">
                    <Select value={replyStatus} onChange={(e) => setReplyStatus(e.target.value)}>
                      <option value="in_progress">In Progress</option>
                      <option value="waiting">Waiting on Restaurant</option>
                      <option value="resolved">Resolved</option>
                      <option value="closed">Closed</option>
                    </Select>
                    <Button
                      onClick={async () => {
                        await apiFetch(`/api/admin/support/${activeTicketId}/reply`, {
                          method: 'POST',
                          body: JSON.stringify({ message: replyText, status: replyStatus }),
                        });
                        setReplyText('');
                        qc.invalidateQueries({ queryKey: ['admin-ticket-msgs', activeTicketId] });
                        qc.invalidateQueries({ queryKey: ['admin-support'] });
                        pushToast({ type: 'success', title: 'Support reply sent' });
                      }}
                    >
                      Send Reply
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'settings' && (
        <Card className="p-6 max-w-2xl space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Platform Configuration & Backups</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Platform Name"
              value={platForm.platformName}
              onChange={(e) => setPlatForm({ ...platForm, platformName: e.target.value })}
            />
            <Input
              label="Default Currency"
              value={platForm.defaultCurrency}
              onChange={(e) => setPlatForm({ ...platForm, defaultCurrency: e.target.value })}
            />
            <Input
              label="Default Timezone"
              value={platForm.defaultTimezone}
              onChange={(e) => setPlatForm({ ...platForm, defaultTimezone: e.target.value })}
            />
            <Input
              label="Support Email"
              value={platForm.supportEmail}
              onChange={(e) => setPlatForm({ ...platForm, supportEmail: e.target.value })}
            />
            <Input
              label="Support Phone"
              value={platForm.supportPhone || ''}
              onChange={(e) => setPlatForm({ ...platForm, supportPhone: e.target.value })}
            />
            <Input
              label="Default Trial Days"
              type="number"
              value={platForm.defaultTrialDays}
              onChange={(e) => setPlatForm({ ...platForm, defaultTrialDays: Number(e.target.value) })}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={platForm.maintenanceMode}
              onChange={(e) => setPlatForm({ ...platForm, maintenanceMode: e.target.checked })}
            />
            Enable Platform Maintenance Mode
          </label>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
            <p className="font-semibold text-slate-800">Backup & Recovery Posture</p>
            <p className="mt-1">{platForm.backupNote}</p>
          </div>
          <Button
            onClick={async () => {
              await apiFetch('/api/admin/settings', {
                method: 'PUT',
                body: JSON.stringify(platForm),
              });
              pushToast({ type: 'success', title: 'Platform settings saved' });
            }}
          >
            Save Platform Settings
          </Button>
        </Card>
      )}

      {tab === 'audit' && (
        <Card className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4 font-medium">Timestamp</th>
                <th className="py-2.5 px-4 font-medium">Actor</th>
                <th className="py-2.5 px-4 font-medium">Action</th>
                <th className="py-2.5 px-4 font-medium">Entity</th>
                <th className="py-2.5 px-4 font-medium">Reference</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(auditQuery.data?.logs ?? []).map((row) => (
                <tr key={row.log.id}>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500">{formatDateTime(row.log.createdAt)}</td>
                  <td className="py-2.5 px-4">{row.actorName || row.actorEmail || 'System'}</td>
                  <td className="py-2.5 px-4 font-semibold text-slate-900">{row.log.action}</td>
                  <td className="py-2.5 px-4">{row.log.entityType} #{row.log.entityId}</td>
                  <td className="py-2.5 px-4 text-slate-500">{row.log.reference || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* 10-Step Restaurant Onboarding Wizard Modal */}
      <Modal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        title={`Restaurant Onboarding — Step ${wizardStep} of 10`}
        maxWidth="max-w-xl"
      >
        <div className="space-y-4">
          <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
            <div className="bg-slate-900 h-full transition-all" style={{ width: `${wizardStep * 10}%` }} />
          </div>

          {wizardStep === 1 && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">1. Restaurant Information</p>
              <Input label="Restaurant Name" value={wiz.name} onChange={(e) => setWiz({ ...wiz, name: e.target.value })} />
              <Input label="Public Slug (/r/slug)" value={wiz.slug} onChange={(e) => setWiz({ ...wiz, slug: e.target.value })} placeholder="auto-generated if blank" />
            </div>
          )}
          {wizardStep === 2 && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">2. Owner Information</p>
              <Input label="Owner Full Name" value={wiz.ownerName} onChange={(e) => setWiz({ ...wiz, ownerName: e.target.value })} />
              <Input label="Owner Email" type="email" value={wiz.ownerEmail} onChange={(e) => setWiz({ ...wiz, ownerEmail: e.target.value })} />
              <Input label="Initial Password (optional)" type="password" value={wiz.ownerPassword} onChange={(e) => setWiz({ ...wiz, ownerPassword: e.target.value })} />
            </div>
          )}
          {wizardStep === 3 && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">3. Contact Details</p>
              <Input label="Phone" value={wiz.phone} onChange={(e) => setWiz({ ...wiz, phone: e.target.value })} />
              <Input label="Street Address" value={wiz.address} onChange={(e) => setWiz({ ...wiz, address: e.target.value })} />
            </div>
          )}
          {wizardStep === 4 && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">4. Logo & Cover Media</p>
              <Input label="Logo URL (optional)" value={wiz.logoUrl} onChange={(e) => setWiz({ ...wiz, logoUrl: e.target.value })} />
              <Input label="Cover Image URL" value={wiz.coverUrl} onChange={(e) => setWiz({ ...wiz, coverUrl: e.target.value })} />
            </div>
          )}
          {wizardStep === 5 && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">5. First Branch</p>
              <Input label="Branch Name" value={wiz.firstBranchName} onChange={(e) => setWiz({ ...wiz, firstBranchName: e.target.value })} />
            </div>
          )}
          {wizardStep === 6 && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">6. Currency & Timezone</p>
              <Input label="Currency Code" value={wiz.currency} onChange={(e) => setWiz({ ...wiz, currency: e.target.value })} />
              <Input label="Timezone" value={wiz.timezone} onChange={(e) => setWiz({ ...wiz, timezone: e.target.value })} />
            </div>
          )}
          {wizardStep === 7 && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">7. Tax Settings</p>
              <Input label="Sales Tax Rate (%)" type="number" value={wiz.taxRate} onChange={(e) => setWiz({ ...wiz, taxRate: Number(e.target.value) })} />
            </div>
          )}
          {wizardStep === 8 && (
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">8. Subscription Plan</p>
              <Select label="Plan" value={wiz.planId} onChange={(e) => setWiz({ ...wiz, planId: Number(e.target.value) })}>
                {(plansQuery.data?.plans ?? []).map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({formatMoney(p.monthlyPrice)}/mo)</option>
                ))}
              </Select>
              <Input label="Trial Days" type="number" value={wiz.trialDays} onChange={(e) => setWiz({ ...wiz, trialDays: Number(e.target.value) })} />
            </div>
          )}
          {wizardStep === 9 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700">9. Enabled Services</p>
              <div className="grid grid-cols-2 gap-2 max-h-56 overflow-y-auto p-1">
                {ALL_SERVICES.map((svc) => {
                  const checked = wiz.enabledServices.includes(svc.key);
                  return (
                    <label key={svc.key} className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setWiz({
                            ...wiz,
                            enabledServices: checked
                              ? wiz.enabledServices.filter((k) => k !== svc.key)
                              : [...wiz.enabledServices, svc.key],
                          });
                        }}
                      />
                      {svc.label}
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          {wizardStep === 10 && (
            <div className="space-y-2 text-xs text-slate-700 bg-slate-50 p-4 rounded-lg border border-slate-200">
              <p className="font-semibold text-slate-900">10. Confirm & Provision Tenant</p>
              <p>Restaurant: <strong>{wiz.name}</strong></p>
              <p>Owner: {wiz.ownerName} ({wiz.ownerEmail})</p>
              <p>First Branch: {wiz.firstBranchName}</p>
              <p>Locale: {wiz.currency} · {wiz.timezone} · Tax {wiz.taxRate}%</p>
              <p>Enabled Services: {wiz.enabledServices.length} of {ALL_SERVICES.length}</p>
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-slate-200">
            <Button variant="outline" size="sm" disabled={wizardStep === 1} onClick={() => setWizardStep((s) => s - 1)}>
              Previous
            </Button>
            {wizardStep < 10 ? (
              <Button size="sm" onClick={() => setWizardStep((s) => s + 1)}>
                Next Step
              </Button>
            ) : (
              <Button size="sm" onClick={handleCreateRestaurant}>
                Complete Onboarding
              </Button>
            )}
          </div>
        </div>
      </Modal>

      {/* Services Toggle Modal */}
      <Modal
        open={Boolean(servicesModalRest)}
        onClose={() => setServicesModalRest(null)}
        title={`Service Entitlements — ${servicesModalRest?.name ?? ''}`}
      >
        {servicesModalRest && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5 max-h-80 overflow-y-auto">
              {ALL_SERVICES.map((svc) => {
                const entry = servicesModalRest.services.find((s) => s.serviceKey === svc.key);
                const enabled = entry?.enabled ?? true;
                return (
                  <label key={svc.key} className="flex items-center gap-2 text-xs text-slate-800">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => {
                        const next = servicesModalRest.services.filter((s) => s.serviceKey !== svc.key);
                        next.push({ serviceKey: svc.key, enabled: e.target.checked });
                        setServicesModalRest({ ...servicesModalRest, services: next });
                      }}
                    />
                    {svc.label}
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <Button variant="outline" onClick={() => setServicesModalRest(null)}>Cancel</Button>
              <Button onClick={handleSaveServices}>Save Entitlements</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Plan Assignment Modal */}
      <Modal
        open={Boolean(planModalRest)}
        onClose={() => setPlanModalRest(null)}
        title={`Assign Subscription — ${planModalRest?.name ?? ''}`}
      >
        <div className="space-y-4">
          <Select label="Plan" value={assignPlanId} onChange={(e) => setAssignPlanId(Number(e.target.value))}>
            {(plansQuery.data?.plans ?? []).map((p) => (
              <option key={p.id} value={p.id}>{p.name} ({formatMoney(p.monthlyPrice)}/mo)</option>
            ))}
          </Select>
          <Select label="Billing Cycle" value={assignCycle} onChange={(e) => setAssignCycle(e.target.value as 'monthly' | 'annual')}>
            <option value="monthly">Monthly</option>
            <option value="annual">Annual</option>
          </Select>
          <Select label="Subscription Status" value={assignStatus} onChange={(e) => setAssignStatus(e.target.value as 'trial' | 'active')}>
            <option value="active">Active</option>
            <option value="trial">Trial</option>
          </Select>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setPlanModalRest(null)}>Cancel</Button>
            <Button onClick={handleAssignPlan}>Assign Plan</Button>
          </div>
        </div>
      </Modal>

      {/* Manual Invoice Payment Modal */}
      <Modal
        open={Boolean(payInvoice)}
        onClose={() => setPayInvoice(null)}
        title={`Record Payment — ${payInvoice?.invoiceNumber ?? ''}`}
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            Invoice Amount: <strong className="font-mono">{formatMoney(payInvoice?.amount)}</strong>
          </p>
          <Select label="Payment Method" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="digital">Digital Wallet</option>
          </Select>
          <Input label="Transaction Reference" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="e.g. TXN-99104" />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPayInvoice(null)}>Cancel</Button>
            <Button onClick={handleRecordInvoicePayment}>Verify & Mark Paid</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
