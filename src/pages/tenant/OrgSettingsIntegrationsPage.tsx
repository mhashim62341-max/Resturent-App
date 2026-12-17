import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  Clock,
  Download,
  Globe,
  HelpCircle,
  MessageSquare,
  Plus,
  Settings,
  Shield,
  Upload,
  Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { useToast } from '../../context/ToastContext.tsx';
import { apiFetch, formatDateTime } from '../../lib/api.ts';
import { AppShell } from '../../components/layout/AppShell.tsx';
import {
  Button,
  Card,
  Input,
  Modal,
  PageHeader,
  Select,
  StatusText,
} from '../../components/ui/Primitives.tsx';

export function OrgSettingsIntegrationsPage() {
  const { activeTenant, hasPermission, refreshProfile } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const restaurantId = activeTenant?.restaurantId;

  const [tab, setTab] = useState<'settings' | 'branches' | 'staff' | 'shifts' | 'integrations' | 'support' | 'audit'>(
    'settings'
  );

  // Settings state
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [currency, setCurrency] = useState('PKR');
  const [timezone, setTimezone] = useState('Asia/Karachi');
  const [taxRate, setTaxRate] = useState('16');
  const [serviceChargeRate, setServiceChargeRate] = useState('5');
  const [taxInclusive, setTaxInclusive] = useState(false);
  const [brandColor, setBrandColor] = useState('#0F172A');
  const [coverUrl, setCoverUrl] = useState('');
  const [aboutText, setAboutText] = useState('');
  const [receiptHeader, setReceiptHeader] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');
  const [onboardingStep, setOnboardingStep] = useState(10);

  // Modals
  const [branchModal, setBranchModal] = useState(false);
  const [staffModal, setStaffModal] = useState(false);
  const [shiftModal, setShiftModal] = useState(false);
  const [ticketModal, setTicketModal] = useState(false);
  const [activeTicketId, setActiveTicketId] = useState<number | null>(null);

  // Branch form
  const [bName, setBName] = useState('');
  const [bCode, setBCode] = useState('BR2');
  const [bAddr, setBAddr] = useState('');
  const [bPhone, setBPhone] = useState('');

  // Staff form
  const [sName, setSName] = useState('');
  const [sEmail, setSEmail] = useState('');
  const [sPass, setSPass] = useState('StaffPass123!');
  const [sBaseRole, setSBaseRole] = useState<'manager' | 'staff'>('staff');
  const [sRoleId, setSRoleId] = useState('');
  const [sBranchId, setSBranchId] = useState('');

  // Shift form
  const [shBranchId, setShBranchId] = useState('');
  const [shUserId, setShUserId] = useState('');
  const [shDate, setShDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [shStart, setShStart] = useState('10:00');
  const [shEnd, setShEnd] = useState('18:00');
  const [shRoleLabel, setShRoleLabel] = useState('Cashier');

  // Domain & WhatsApp
  const [customDomain, setCustomDomain] = useState('');
  const [waPhoneId, setWaPhoneId] = useState('');
  const [waBizId, setWaBizId] = useState('');
  const [waToken, setWaToken] = useState('');

  // Support ticket
  const [tkSubject, setTkSubject] = useState('');
  const [tkMessage, setTkMessage] = useState('');
  const [tkReply, setTkReply] = useState('');

  const settingsQuery = useQuery({
    queryKey: ['settings', restaurantId],
    queryFn: () =>
      apiFetch<{
        restaurant: {
          name: string;
          phone: string;
          address: string;
          currency: string;
          timezone: string;
          taxRate: string;
          serviceChargeRate: string;
          taxInclusive: boolean;
          brandPrimaryColor: string;
          coverUrl: string;
          aboutText: string;
          receiptHeader: string;
          receiptFooter: string;
          onboardingStep: number;
          onboardingCompleted: boolean;
        };
        subscription: { plan: { name: string; maxBranches: number; maxStaff: number }; sub: { status: string; expiresAt: string | null } } | null;
      }>(`/api/t/${restaurantId}/settings`),
    enabled: Boolean(restaurantId),
  });

  useEffect(() => {
    const r = settingsQuery.data?.restaurant;
    if (r) {
      setName(r.name);
      setPhone(r.phone);
      setAddress(r.address);
      setCurrency(r.currency);
      setTimezone(r.timezone);
      setTaxRate(String(r.taxRate));
      setServiceChargeRate(String(r.serviceChargeRate));
      setTaxInclusive(r.taxInclusive);
      setBrandColor(r.brandPrimaryColor);
      setCoverUrl(r.coverUrl);
      setAboutText(r.aboutText);
      setReceiptHeader(r.receiptHeader);
      setReceiptFooter(r.receiptFooter);
      setOnboardingStep(r.onboardingStep);
    }
  }, [settingsQuery.data]);

  const branchesQuery = useQuery({
    queryKey: ['branches', restaurantId],
    queryFn: () =>
      apiFetch<{ branches: Array<{ id: number; name: string; code: string; address: string; phone: string; openingHours: string; status: string }> }>(
        `/api/t/${restaurantId}/branches`
      ),
    enabled: Boolean(restaurantId),
  });

  const rolesQuery = useQuery({
    queryKey: ['roles', restaurantId],
    queryFn: () =>
      apiFetch<{ roles: Array<{ id: number; name: string; description: string; permissionsJson: string[] }> }>(
        `/api/t/${restaurantId}/roles`
      ),
    enabled: Boolean(restaurantId && tab === 'staff'),
  });

  const staffQuery = useQuery({
    queryKey: ['staff', restaurantId],
    queryFn: () =>
      apiFetch<{
        staff: Array<{
          membership: { id: number; status: string; baseRole: string };
          user: { id: number; email: string; fullName: string; phone: string };
          roleName: string | null;
          branchName: string | null;
        }>;
      }>(`/api/t/${restaurantId}/staff`),
    enabled: Boolean(restaurantId && (tab === 'staff' || tab === 'shifts')),
  });

  const shiftsQuery = useQuery({
    queryKey: ['shifts', restaurantId],
    queryFn: () =>
      apiFetch<{
        shifts: Array<{ shift: { id: number; shiftDate: string; startTime: string; endTime: string; roleLabel: string }; userName: string; branchName: string }>;
        attendance: Array<{ log: { id: number; status: string; clockInAt: string; clockOutAt: string | null; totalBreakMinutes: number }; userName: string; branchName: string }>;
      }>(`/api/t/${restaurantId}/shifts`),
    enabled: Boolean(restaurantId && tab === 'shifts'),
  });

  const domainsQuery = useQuery({
    queryKey: ['domains', restaurantId],
    queryFn: () =>
      apiFetch<{ domains: Array<{ id: number; customDomain: string; verificationTxtToken: string; status: string; httpsReady: boolean }> }>(
        `/api/t/${restaurantId}/domains`
      ),
    enabled: Boolean(restaurantId && tab === 'integrations'),
  });

  const whatsappQuery = useQuery({
    queryKey: ['whatsapp', restaurantId],
    queryFn: () =>
      apiFetch<{
        settings: { providerName: string; phoneNumberId: string; businessAccountId: string; isConfigured: boolean; connectionStatus: string } | null;
        templates: Array<{ id: number; eventKey: string; label: string; bodyTemplate: string; isActive: boolean }>;
      }>(`/api/t/${restaurantId}/whatsapp`),
    enabled: Boolean(restaurantId && tab === 'integrations'),
  });

  useEffect(() => {
    const wa = whatsappQuery.data?.settings;
    if (wa) {
      setWaPhoneId(wa.phoneNumberId || '');
      setWaBizId(wa.businessAccountId || '');
    }
  }, [whatsappQuery.data]);

  const supportQuery = useQuery({
    queryKey: ['support', restaurantId],
    queryFn: () =>
      apiFetch<{ tickets: Array<{ id: number; subject: string; category: string; priority: string; status: string; updatedAt: string }> }>(
        `/api/t/${restaurantId}/support`
      ),
    enabled: Boolean(restaurantId && tab === 'support'),
  });

  const ticketThreadQuery = useQuery({
    queryKey: ['support-thread', restaurantId, activeTicketId],
    queryFn: () =>
      apiFetch<{ messages: Array<{ msg: { id: number; message: string; createdAt: string }; senderName: string }> }>(
        `/api/t/${restaurantId}/support/${activeTicketId}/messages`
      ),
    enabled: Boolean(restaurantId && activeTicketId),
  });

  const auditQuery = useQuery({
    queryKey: ['audit-logs', restaurantId],
    queryFn: () =>
      apiFetch<{ logs: Array<{ log: { id: number; action: string; entityType: string; createdAt: string }; actorName: string | null; actorEmail: string | null }> }>(
        `/api/t/${restaurantId}/audit-logs`
      ),
    enabled: Boolean(restaurantId && tab === 'audit'),
  });

  const branches = branchesQuery.data?.branches ?? [];

  const saveSettings = async (e: React.FormEvent, completeOnboarding = false) => {
    e.preventDefault();
    if (!restaurantId) return;
    try {
      await apiFetch(`/api/t/${restaurantId}/settings`, {
        method: 'PUT',
        body: JSON.stringify({
          name,
          phone,
          address,
          currency,
          timezone,
          taxRate: Number(taxRate),
          serviceChargeRate: Number(serviceChargeRate),
          taxInclusive,
          brandPrimaryColor: brandColor,
          coverUrl,
          aboutText,
          receiptHeader,
          receiptFooter,
          onboardingStep: completeOnboarding ? 10 : onboardingStep,
          onboardingCompleted: completeOnboarding ? true : undefined,
        }),
      });
      pushToast({ type: 'success', title: 'Restaurant settings saved' });
      await refreshProfile();
      qc.invalidateQueries({ queryKey: ['settings', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Save failed', message: err instanceof Error ? err.message : '' });
    }
  };

  const uploadCover = (file: File) => {
    if (!restaurantId) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch<{ url: string }>(`/api/t/${restaurantId}/uploads`, {
          method: 'POST',
          body: JSON.stringify({
            category: 'cover',
            originalName: file.name,
            mimeType: file.type,
            dataBase64: String(reader.result || ''),
          }),
        });
        setCoverUrl(res.url);
        pushToast({ type: 'success', title: 'Cover uploaded' });
      } catch (err) {
        pushToast({ type: 'error', title: 'Upload failed', message: err instanceof Error ? err.message : '' });
      }
    };
    reader.readAsDataURL(file);
  };

  const saveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    try {
      await apiFetch(`/api/t/${restaurantId}/branches`, {
        method: 'POST',
        body: JSON.stringify({ name: bName, code: bCode, address: bAddr, phone: bPhone }),
      });
      pushToast({ type: 'success', title: 'Branch created' });
      setBranchModal(false);
      setBName('');
      qc.invalidateQueries({ queryKey: ['branches', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Limit or error', message: err instanceof Error ? err.message : '' });
    }
  };

  const saveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    try {
      await apiFetch(`/api/t/${restaurantId}/staff`, {
        method: 'POST',
        body: JSON.stringify({
          fullName: sName,
          email: sEmail,
          password: sPass,
          baseRole: sBaseRole,
          roleId: Number(sRoleId || rolesQuery.data?.roles[0]?.id),
          defaultBranchId: sBranchId ? Number(sBranchId) : branches[0]?.id ?? null,
        }),
      });
      pushToast({ type: 'success', title: 'Staff account added' });
      setStaffModal(false);
      setSName('');
      setSEmail('');
      qc.invalidateQueries({ queryKey: ['staff', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', message: err instanceof Error ? err.message : '' });
    }
  };

  const toggleStaffStatus = async (membershipId: number, currentStatus: string) => {
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/staff/${membershipId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: currentStatus === 'active' ? 'suspended' : 'active' }),
    });
    qc.invalidateQueries({ queryKey: ['staff', restaurantId] });
  };

  const saveShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/shifts`, {
      method: 'POST',
      body: JSON.stringify({
        branchId: Number(shBranchId || branches[0]?.id),
        userId: Number(shUserId || staffQuery.data?.staff[0]?.user.id),
        shiftDate: shDate,
        startTime: shStart,
        endTime: shEnd,
        roleLabel: shRoleLabel,
      }),
    });
    pushToast({ type: 'success', title: 'Shift scheduled' });
    setShiftModal(false);
    qc.invalidateQueries({ queryKey: ['shifts', restaurantId] });
  };

  const attendanceAction = async (action: 'clock_in' | 'start_break' | 'end_break' | 'clock_out') => {
    if (!restaurantId) return;
    try {
      await apiFetch(`/api/t/${restaurantId}/attendance/action`, {
        method: 'POST',
        body: JSON.stringify({ action, branchId: activeTenant?.defaultBranchId || branches[0]?.id }),
      });
      pushToast({ type: 'success', title: `Attendance updated (${action.replace('_', ' ')})` });
      qc.invalidateQueries({ queryKey: ['shifts', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Attendance error', message: err instanceof Error ? err.message : '' });
    }
  };

  const addDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    try {
      await apiFetch(`/api/t/${restaurantId}/domains`, {
        method: 'POST',
        body: JSON.stringify({ customDomain }),
      });
      pushToast({ type: 'success', title: 'Domain TXT verification generated' });
      setCustomDomain('');
      qc.invalidateQueries({ queryKey: ['domains', restaurantId] });
    } catch (err) {
      pushToast({ type: 'error', title: 'Invalid domain', message: err instanceof Error ? err.message : '' });
    }
  };

  const saveWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/whatsapp`, {
      method: 'PUT',
      body: JSON.stringify({
        phoneNumberId: waPhoneId,
        businessAccountId: waBizId,
        ...(waToken.trim() ? { accessToken: waToken } : {}),
      }),
    });
    setWaToken('');
    pushToast({ type: 'success', title: 'WhatsApp settings saved' });
    qc.invalidateQueries({ queryKey: ['whatsapp', restaurantId] });
  };

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId) return;
    await apiFetch(`/api/t/${restaurantId}/support`, {
      method: 'POST',
      body: JSON.stringify({ subject: tkSubject, message: tkMessage }),
    });
    pushToast({ type: 'success', title: 'Support ticket submitted' });
    setTicketModal(false);
    setTkSubject('');
    setTkMessage('');
    qc.invalidateQueries({ queryKey: ['support', restaurantId] });
  };

  const replyTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId || !activeTicketId) return;
    await apiFetch(`/api/t/${restaurantId}/support/${activeTicketId}/reply`, {
      method: 'POST',
      body: JSON.stringify({ message: tkReply }),
    });
    setTkReply('');
    qc.invalidateQueries({ queryKey: ['support-thread', restaurantId, activeTicketId] });
  };

  const downloadDataExport = async () => {
    if (!restaurantId) return;
    const data = await apiFetch(`/api/t/${restaurantId}/export`);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${activeTenant?.slug || 'restaurant'}-export.json`;
    a.click();
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Organization, Staff, Integrations & Support"
          subtitle="Configure restaurant settings, branches, staff roles, attendance, custom domains, WhatsApp templates, and exports."
          actions={
            <div className="flex bg-slate-100 p-1 rounded-lg flex-wrap">
              {[
                { key: 'settings', label: 'Settings', icon: Settings },
                { key: 'branches', label: 'Branches', icon: Building2 },
                { key: 'staff', label: 'Staff & Roles', icon: Users },
                { key: 'shifts', label: 'Shifts & Clock', icon: Clock },
                { key: 'integrations', label: 'Domains & WhatsApp', icon: Globe },
                { key: 'support', label: 'Support', icon: HelpCircle },
                { key: 'audit', label: 'Audit Logs', icon: Shield },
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

        {/* SETTINGS */}
        {tab === 'settings' && (
          <form onSubmit={(e) => saveSettings(e, true)} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-8 p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">Restaurant Profile, Taxes & Receipt Setup</h3>
                  <p className="text-xs text-slate-500">
                    Onboarding Status:{' '}
                    {settingsQuery.data?.restaurant.onboardingCompleted
                      ? 'Completed (10/10)'
                      : `Step ${onboardingStep}/10`}
                  </p>
                </div>
                {hasPermission('reports:view') && (
                  <Button type="button" size="sm" variant="outline" onClick={downloadDataExport}>
                    <Download className="w-3.5 h-3.5" /> Export JSON Backup
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="Restaurant Name" value={name} onChange={(e) => setName(e.target.value)} required />
                <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
              <Input label="Primary Address" value={address} onChange={(e) => setAddress(e.target.value)} />

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Input label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} />
                <Input label="Timezone" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
                <Input label="Tax %" type="number" step="0.01" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} />
                <Input
                  label="Service Charge %"
                  type="number"
                  step="0.01"
                  value={serviceChargeRate}
                  onChange={(e) => setServiceChargeRate(e.target.value)}
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={taxInclusive}
                  onChange={(e) => setTaxInclusive(e.target.checked)}
                />
                Menu prices are tax-inclusive
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <Input label="Storefront Cover URL" value={coverUrl} onChange={(e) => setCoverUrl(e.target.value)} />
                <label className="inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer min-h-[40px]">
                  <Upload className="w-3.5 h-3.5" /> Upload Cover Image
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) uploadCover(f);
                    }}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input label="Brand Color Hex" value={brandColor} onChange={(e) => setBrandColor(e.target.value)} />
                <Input label="Receipt Header" value={receiptHeader} onChange={(e) => setReceiptHeader(e.target.value)} />
              </div>
              <Input label="Receipt Footer" value={receiptFooter} onChange={(e) => setReceiptFooter(e.target.value)} />
              <label className="block space-y-1.5">
                <span className="block text-xs font-medium text-slate-700">About Story (Public Website)</span>
                <textarea
                  rows={3}
                  value={aboutText}
                  onChange={(e) => setAboutText(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </label>

              {hasPermission('settings:manage') && (
                <div className="flex justify-end">
                  <Button type="submit">Save Settings & Complete Setup</Button>
                </div>
              )}
            </Card>

            <Card className="lg:col-span-4 p-6 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">Active Subscription Plan</h3>
              {settingsQuery.data?.subscription ? (
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Plan Tier</span>
                    <span className="font-semibold text-slate-900">{settingsQuery.data.subscription.plan.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Status</span>
                    <StatusText status={settingsQuery.data.subscription.sub.status} />
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Branch Limit</span>
                    <span className="font-mono">{settingsQuery.data.subscription.plan.maxBranches}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Staff Limit</span>
                    <span className="font-mono">{settingsQuery.data.subscription.plan.maxStaff}</span>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">Standard workspace plan active.</p>
              )}
            </Card>
          </form>
        )}

        {/* BRANCHES */}
        {tab === 'branches' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              {hasPermission('settings:manage') && (
                <Button size="sm" onClick={() => setBranchModal(true)}>
                  <Plus className="w-4 h-4" /> Add Branch
                </Button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {branches.map((b) => (
                <Card key={b.id} className="p-5 space-y-2">
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">{b.name}</h3>
                      <p className="text-xs font-mono text-slate-500">Code: {b.code}</p>
                    </div>
                    <StatusText status={b.status} />
                  </div>
                  <p className="text-xs text-slate-600">{b.address || 'No address set'}</p>
                  <p className="text-xs text-slate-500">{b.phone} · {b.openingHours}</p>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* STAFF & ROLES */}
        {tab === 'staff' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-8 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Staff Memberships</h3>
                {hasPermission('staff:manage') && (
                  <Button size="sm" onClick={() => setStaffModal(true)}>
                    <Plus className="w-4 h-4" /> Invite / Add Staff
                  </Button>
                )}
              </div>
              <div className="divide-y divide-slate-100">
                {(staffQuery.data?.staff ?? []).map((row) => (
                  <div key={row.membership.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">{row.user.fullName}</p>
                      <p className="text-slate-500">
                        {row.user.email} · {row.roleName || row.membership.baseRole} · {row.branchName || 'All Branches'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusText status={row.membership.status} />
                      {hasPermission('staff:manage') && row.membership.baseRole !== 'owner' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => toggleStaffStatus(row.membership.id, row.membership.status)}
                        >
                          {row.membership.status === 'active' ? 'Suspend' : 'Activate'}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="lg:col-span-4 p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Granular Roles</h3>
              <div className="divide-y divide-slate-100">
                {(rolesQuery.data?.roles ?? []).map((r) => (
                  <div key={r.id} className="py-2.5 text-xs">
                    <p className="font-semibold text-slate-900">{r.name}</p>
                    <p className="text-slate-500">{r.description}</p>
                    <p className="text-[11px] font-mono text-slate-400 mt-1">
                      {r.permissionsJson.length} permissions enabled
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}

        {/* SHIFTS & ATTENDANCE */}
        {tab === 'shifts' && (
          <div className="space-y-5">
            <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Staff Time Clock</h3>
                <p className="text-xs text-slate-500">Log your own clock-in, break intervals, and clock-out timestamps.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => attendanceAction('clock_in')}>Clock In</Button>
                <Button size="sm" variant="outline" onClick={() => attendanceAction('start_break')}>Start Break</Button>
                <Button size="sm" variant="outline" onClick={() => attendanceAction('end_break')}>End Break</Button>
                <Button size="sm" variant="outline" onClick={() => attendanceAction('clock_out')}>Clock Out</Button>
              </div>
            </Card>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">Scheduled Shifts</h3>
                  {hasPermission('staff:manage') && (
                    <Button size="sm" variant="outline" onClick={() => setShiftModal(true)}>
                      <Plus className="w-3.5 h-3.5" /> Add Shift
                    </Button>
                  )}
                </div>
                <div className="divide-y divide-slate-100">
                  {(shiftsQuery.data?.shifts ?? []).map((s) => (
                    <div key={s.shift.id} className="py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-semibold text-slate-900">{s.userName} · {s.shift.roleLabel}</p>
                        <p className="text-slate-500">{s.branchName}</p>
                      </div>
                      <span className="font-mono text-slate-700">
                        {s.shift.shiftDate} ({s.shift.startTime}–{s.shift.endTime})
                      </span>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">Attendance Logs</h3>
                <div className="divide-y divide-slate-100">
                  {(shiftsQuery.data?.attendance ?? []).map((a) => (
                    <div key={a.log.id} className="py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-semibold text-slate-900">{a.userName}</p>
                        <p className="text-slate-500">In: {formatDateTime(a.log.clockInAt)}</p>
                      </div>
                      <div className="text-right">
                        <StatusText status={a.log.status} />
                        <p className="text-[11px] text-slate-400">Break {a.log.totalBreakMinutes}m</p>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </div>
        )}

        {/* DOMAINS & WHATSAPP */}
        {tab === 'integrations' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Custom Storefront Domain & DNS</h3>
                <p className="text-xs text-slate-500">
                  Subdomains must point to your platform proxy with CNAME + DNS TXT verification before TLS certificates issue.
                </p>
              </div>
              <form onSubmit={addDomain} className="flex gap-2">
                <input
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                  placeholder="order.myrestaurant.com"
                  className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  required
                />
                <Button type="submit" size="sm">Add Domain</Button>
              </form>
              <div className="divide-y divide-slate-100">
                {(domainsQuery.data?.domains ?? []).map((d) => (
                  <div key={d.id} className="py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">{d.customDomain}</span>
                      <StatusText status={d.status} />
                    </div>
                    <p className="font-mono text-[11px] bg-slate-50 p-2 rounded border border-slate-200">
                      TXT Record: {d.verificationTxtToken}
                    </p>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">WhatsApp Business Cloud API</h3>
                  <p className="text-xs text-slate-500">
                    Access tokens are stored server-side and never sent back to browser clients.
                  </p>
                </div>
                <StatusText status={whatsappQuery.data?.settings?.connectionStatus || 'disconnected'} />
              </div>

              <form onSubmit={saveWhatsApp} className="space-y-3">
                <Input label="Meta Phone Number ID" value={waPhoneId} onChange={(e) => setWaPhoneId(e.target.value)} />
                <Input label="Business Account ID" value={waBizId} onChange={(e) => setWaBizId(e.target.value)} />
                <Input
                  label="Access Token (Leave blank to keep stored)"
                  type="password"
                  value={waToken}
                  onChange={(e) => setWaToken(e.target.value)}
                  placeholder="EAAG..."
                />
                <Button type="submit" size="sm">Save WhatsApp Config</Button>
              </form>

              <div className="border-t border-slate-100 pt-3 space-y-2">
                <p className="text-xs font-semibold text-slate-800">Notification Templates</p>
                {(whatsappQuery.data?.templates ?? []).map((tpl) => (
                  <div key={tpl.id} className="p-2.5 bg-slate-50 rounded border border-slate-200 text-xs">
                    <p className="font-medium text-slate-900">{tpl.label}</p>
                    <p className="text-slate-600 mt-0.5">{tpl.bodyTemplate}</p>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}

        {/* SUPPORT TICKETS */}
        {tab === 'support' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-5 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Support Tickets</h3>
                <Button size="sm" onClick={() => setTicketModal(true)}>
                  <Plus className="w-4 h-4" /> New Ticket
                </Button>
              </div>
              <div className="divide-y divide-slate-100">
                {(supportQuery.data?.tickets ?? []).map((tk) => (
                  <button
                    key={tk.id}
                    type="button"
                    onClick={() => setActiveTicketId(tk.id)}
                    className={`w-full py-3 text-left flex items-center justify-between text-xs cursor-pointer ${
                      activeTicketId === tk.id ? 'bg-slate-50 px-2 rounded' : ''
                    }`}
                  >
                    <div>
                      <p className="font-semibold text-slate-900">{tk.subject}</p>
                      <p className="text-slate-500">{tk.category} · {formatDateTime(tk.updatedAt)}</p>
                    </div>
                    <StatusText status={tk.status} />
                  </button>
                ))}
              </div>
            </Card>

            <Card className="lg:col-span-7 p-5 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">Conversation Thread</h3>
              {!activeTicketId ? (
                <p className="text-xs text-slate-500">Select a support ticket to read and reply.</p>
              ) : (
                <>
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {(ticketThreadQuery.data?.messages ?? []).map((m) => (
                      <div key={m.msg.id} className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                        <p className="font-semibold text-slate-900">
                          {m.senderName} · <span className="font-normal text-slate-400">{formatDateTime(m.msg.createdAt)}</span>
                        </p>
                        <p className="text-slate-700 mt-1">{m.msg.message}</p>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={replyTicket} className="flex gap-2">
                    <input
                      value={tkReply}
                      onChange={(e) => setTkReply(e.target.value)}
                      required
                      placeholder="Write a reply..."
                      className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                    <Button type="submit" size="sm">
                      <MessageSquare className="w-3.5 h-3.5" /> Reply
                    </Button>
                  </form>
                </>
              )}
            </Card>
          </div>
        )}

        {/* AUDIT LOGS */}
        {tab === 'audit' && (
          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Restaurant Security & Activity Audit Log</h3>
            <div className="divide-y divide-slate-100">
              {(auditQuery.data?.logs ?? []).map((entry) => (
                <div key={entry.log.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-mono font-medium text-slate-900">{entry.log.action}</p>
                    <p className="text-slate-500">
                      {entry.actorName || 'System'} ({entry.actorEmail || 'system'}) · {entry.log.entityType}
                    </p>
                  </div>
                  <span className="text-slate-400">{formatDateTime(entry.log.createdAt)}</span>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Modals */}
        <Modal open={branchModal} onClose={() => setBranchModal(false)} title="Create Restaurant Branch">
          <form onSubmit={saveBranch} className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <Input label="Branch Name" required value={bName} onChange={(e) => setBName(e.target.value)} />
              </div>
              <Input label="Code" required value={bCode} onChange={(e) => setBCode(e.target.value)} />
            </div>
            <Input label="Address" value={bAddr} onChange={(e) => setBAddr(e.target.value)} />
            <Input label="Phone" value={bPhone} onChange={(e) => setBPhone(e.target.value)} />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setBranchModal(false)}>Cancel</Button>
              <Button type="submit">Create Branch</Button>
            </div>
          </form>
        </Modal>

        <Modal open={staffModal} onClose={() => setStaffModal(false)} title="Add Staff Member">
          <form onSubmit={saveStaff} className="space-y-3">
            <Input label="Full Name" required value={sName} onChange={(e) => setSName(e.target.value)} />
            <Input label="Email" type="email" required value={sEmail} onChange={(e) => setSEmail(e.target.value)} />
            <Input label="Initial Password" type="password" value={sPass} onChange={(e) => setSPass(e.target.value)} />
            <div className="grid grid-cols-3 gap-2">
              <Select label="Base Role" value={sBaseRole} onChange={(e) => setSBaseRole(e.target.value as 'manager' | 'staff')}>
                <option value="staff">Staff</option>
                <option value="manager">Manager</option>
              </Select>
              <Select label="Permission Role" value={sRoleId} onChange={(e) => setSRoleId(e.target.value)}>
                {(rolesQuery.data?.roles ?? []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
              <Select label="Branch" value={sBranchId} onChange={(e) => setSBranchId(e.target.value)}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setStaffModal(false)}>Cancel</Button>
              <Button type="submit">Save Staff</Button>
            </div>
          </form>
        </Modal>

        <Modal open={shiftModal} onClose={() => setShiftModal(false)} title="Schedule Staff Shift">
          <form onSubmit={saveShift} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Select label="Branch" value={shBranchId} onChange={(e) => setShBranchId(e.target.value)}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
              <Select label="Staff Member" value={shUserId} onChange={(e) => setShUserId(e.target.value)}>
                {(staffQuery.data?.staff ?? []).map((s) => <option key={s.user.id} value={s.user.id}>{s.user.fullName}</option>)}
              </Select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Input label="Date" type="date" value={shDate} onChange={(e) => setShDate(e.target.value)} />
              <Input label="Start" type="time" value={shStart} onChange={(e) => setShStart(e.target.value)} />
              <Input label="End" type="time" value={shEnd} onChange={(e) => setShEnd(e.target.value)} />
            </div>
            <Input label="Shift Role" value={shRoleLabel} onChange={(e) => setShRoleLabel(e.target.value)} />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShiftModal(false)}>Cancel</Button>
              <Button type="submit">Save Shift</Button>
            </div>
          </form>
        </Modal>

        <Modal open={ticketModal} onClose={() => setTicketModal(false)} title="Create Support Ticket">
          <form onSubmit={createTicket} className="space-y-3">
            <Input label="Subject" required value={tkSubject} onChange={(e) => setTkSubject(e.target.value)} />
            <label className="block space-y-1.5">
              <span className="block text-xs font-medium text-slate-700">Message</span>
              <textarea
                rows={4}
                required
                value={tkMessage}
                onChange={(e) => setTkMessage(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setTicketModal(false)}>Cancel</Button>
              <Button type="submit">Submit Ticket</Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}
