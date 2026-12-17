import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard,
  Store,
  CreditCard,
  MonitorSmartphone,
  ChefHat,
  ClipboardList,
  UtensilsCrossed,
  QrCode,
  Users,
  CalendarClock,
  Truck,
  Package,
  BarChart3,
  Settings,
  ShieldCheck,
  Bell,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  ExternalLink,
  Menu,
  X,
  KeyRound,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch, formatDateTime } from '../../lib/api.ts';
import { Button, Modal } from '../ui/Primitives.tsx';
import { useToast } from '../../context/ToastContext.tsx';

interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  serviceKey?: string;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, tenants, activeTenant, setActiveTenantId, logout, hasService } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast } = useToast();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);

  const isAdminRoute = location.pathname.startsWith('/admin');

  const notifQuery = useQuery({
    queryKey: ['notifications', activeTenant?.restaurantId],
    queryFn: () =>
      apiFetch<{ notifications: Array<{ id: number; title: string; message: string; isRead: boolean; createdAt: string }> }>(
        `/api/t/${activeTenant!.restaurantId}/notifications`
      ),
    enabled: Boolean(activeTenant && !isAdminRoute),
    refetchInterval: 30_000,
  });

  const sessionsQuery = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: () =>
      apiFetch<{
        sessions: Array<{ id: number; ipAddress: string; userAgent: string; expiresAt: string; revokedAt: string | null; createdAt: string }>;
        currentSessionId: number | null;
      }>('/api/auth/sessions'),
    enabled: sessionsOpen,
  });

  const unreadCount = (notifQuery.data?.notifications ?? []).filter((n) => !n.isRead).length;

  const tenantNav: NavItem[] = [
    { label: 'Dashboard', to: '/app/dashboard', icon: LayoutDashboard },
    { label: 'POS Terminal', to: '/app/pos', icon: MonitorSmartphone, serviceKey: 'pos' },
    { label: 'Kitchen Display', to: '/app/kds', icon: ChefHat, serviceKey: 'kds' },
    { label: 'Orders & Cash', to: '/app/orders', icon: ClipboardList, serviceKey: 'orders' },
    { label: 'Menu & Tables', to: '/app/menu-tables', icon: UtensilsCrossed, serviceKey: 'menu' },
    { label: 'CRM, Bookings & Delivery', to: '/app/operations', icon: CalendarClock },
    { label: 'Inventory & Finance', to: '/app/inventory-finance', icon: Package },
    { label: 'Branches, Staff & Setup', to: '/app/organization', icon: Settings },
  ].filter((item) => !item.serviceKey || hasService(item.serviceKey));

  const adminNav: NavItem[] = [
    { label: 'Platform Console', to: '/admin', icon: ShieldCheck },
    ...(activeTenant ? [{ label: 'Open Restaurant Workspace', to: '/app/dashboard', icon: Store }] : []),
  ];

  const activeItems = (isAdminRoute ? adminNav : tenantNav).filter((i) =>
    !searchQuery.trim() ? true : i.label.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const breadcrumb = isAdminRoute
    ? 'Platform Administration'
    : `${activeTenant?.name ?? 'Workspace'} / ${
        tenantNav.find((i) => location.pathname.startsWith(i.to))?.label ?? 'Overview'
      }`;

  const markAllNotificationsRead = async () => {
    if (!activeTenant) return;
    await apiFetch(`/api/t/${activeTenant.restaurantId}/notifications/read-all`, { method: 'POST' });
    qc.invalidateQueries({ queryKey: ['notifications', activeTenant.restaurantId] });
  };

  const revokeSession = async (sessionId: number) => {
    await apiFetch(`/api/auth/sessions/${sessionId}/revoke`, { method: 'POST' });
    pushToast({ type: 'success', title: 'Session revoked' });
    qc.invalidateQueries({ queryKey: ['auth-sessions'] });
  };

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200">
        <Link to={isAdminRoute ? '/admin' : '/app/dashboard'} className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center font-display font-bold text-sm shrink-0">
            RF
          </div>
          {!collapsed && (
            <span className="font-display font-semibold text-base tracking-tight text-slate-900 truncate">
              RestoForge
            </span>
          )}
        </Link>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="hidden lg:inline-flex p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
          aria-label="Toggle sidebar"
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      {!collapsed && !isAdminRoute && tenants.length > 0 && (
        <div className="p-3 border-b border-slate-100">
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Active Restaurant</label>
          <select
            value={activeTenant?.restaurantId ?? ''}
            onChange={(e) => {
              setActiveTenantId(Number(e.target.value));
              qc.invalidateQueries();
            }}
            className="w-full px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none"
          >
            {tenants.map((t) => (
              <option key={t.restaurantId} value={t.restaurantId}>
                {t.name} ({t.roleName})
              </option>
            ))}
          </select>
        </div>
      )}

      {!collapsed && (
        <div className="px-3 pt-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter modules..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-400"
            />
          </div>
        </div>
      )}

      <nav className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto">
        {activeItems.map((item) => {
          const Icon = item.icon;
          const active = location.pathname === item.to || location.pathname.startsWith(item.to + '/');
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
              title={collapsed ? item.label : undefined}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </Link>
          );
        })}

        {user?.platformRole === 'super_admin' && !isAdminRoute && (
          <div className="pt-3 mt-3 border-t border-slate-100">
            <Link
              to="/admin"
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              {!collapsed && <span>Super Admin Console</span>}
            </Link>
          </div>
        )}
      </nav>

      <div className="p-3 border-t border-slate-200 space-y-2">
        {!collapsed && activeTenant && !isAdminRoute && hasService('public_website') && (
          <a
            href={`/r/${activeTenant.slug}`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg"
          >
            <span className="truncate">Public Website</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </a>
        )}
        <div className="flex items-center justify-between gap-2 px-1">
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">{user?.fullName}</p>
              <p className="text-[11px] text-slate-500 truncate">{user?.email}</p>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSessionsOpen(true)}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
            title="Active sessions"
          >
            <KeyRound className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={async () => {
              await logout();
              navigate('/');
            }}
            className="p-1.5 text-slate-500 hover:text-red-600 rounded-md cursor-pointer"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-150 no-print ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div className="sticky top-0 h-screen">{SidebarContent}</div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-72 h-full bg-white shadow-xl">{SidebarContent}</div>
          <div className="flex-1 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-md"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <p className="text-xs sm:text-sm text-slate-600 truncate font-medium">{breadcrumb}</p>
            {activeTenant?.isDemo && (
              <span className="text-xs text-amber-700 font-medium whitespace-nowrap hidden sm:inline">
                · Demo Workspace
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!isAdminRoute && activeTenant && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((o) => !o)}
                  className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 relative cursor-pointer"
                  aria-label="Notifications"
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 bg-red-600 text-white text-[10px] font-mono font-semibold w-4 h-4 rounded-full flex items-center justify-center">
                      {unreadCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-lg z-40">
                    <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-900">Notifications</span>
                      <button
                        type="button"
                        onClick={markAllNotificationsRead}
                        className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Mark all read
                      </button>
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                      {(notifQuery.data?.notifications ?? []).length === 0 ? (
                        <p className="p-4 text-xs text-slate-500 text-center">No recent notifications.</p>
                      ) : (
                        (notifQuery.data?.notifications ?? []).map((n) => (
                          <div key={n.id} className={`p-3 text-xs ${n.isRead ? 'bg-white' : 'bg-slate-50'}`}>
                            <p className="font-semibold text-slate-900">{n.title}</p>
                            <p className="text-slate-600 mt-0.5">{n.message}</p>
                            <p className="text-[11px] text-slate-400 mt-1">{formatDateTime(n.createdAt)}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {!isAdminRoute && activeTenant && hasService('pos') && (
              <Button size="sm" onClick={() => navigate('/app/pos')}>
                Open POS
              </Button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>

      <Modal open={sessionsOpen} onClose={() => setSessionsOpen(false)} title="Active Sessions & Security">
        <div className="space-y-3">
          <p className="text-xs text-slate-600">
            Review active database-backed sessions for your account and revoke any device immediately.
          </p>
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
            {(sessionsQuery.data?.sessions ?? []).map((s) => (
              <div key={s.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 truncate">
                    {s.userAgent || 'Browser Session'} {sessionsQuery.data?.currentSessionId === s.id ? '(Current)' : ''}
                  </p>
                  <p className="text-slate-500 mt-0.5">
                    IP: {s.ipAddress || '—'} · Created {formatDateTime(s.createdAt)}
                  </p>
                </div>
                {s.revokedAt ? (
                  <span className="text-slate-400 font-medium">Revoked</span>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => revokeSession(s.id)}>
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
}
