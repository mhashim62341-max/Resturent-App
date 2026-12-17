import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ToastProvider } from './context/ToastContext.tsx';
import { LandingAuthPage } from './pages/LandingAuthPage.tsx';
import { SuperAdminConsole } from './pages/admin/SuperAdminConsole.tsx';
import { RestaurantDashboard } from './pages/tenant/RestaurantDashboard.tsx';
import { PosTerminalPage } from './pages/tenant/PosTerminalPage.tsx';
import { KitchenDisplayPage } from './pages/tenant/KitchenDisplayPage.tsx';
import { OrdersRegistersPage } from './pages/tenant/OrdersRegistersPage.tsx';
import { MenuTablesPage } from './pages/tenant/MenuTablesPage.tsx';
import { CrmReservationsDeliveryPage } from './pages/tenant/CrmReservationsDeliveryPage.tsx';
import { InventoryFinancePage } from './pages/tenant/InventoryFinancePage.tsx';
import { OrgSettingsIntegrationsPage } from './pages/tenant/OrgSettingsIntegrationsPage.tsx';
import { PublicStorefrontPage } from './pages/public/PublicStorefrontPage.tsx';
import { OrderTrackingPage, QrOrderingPage } from './pages/public/QrOrderingPage.tsx';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
    },
  },
});

function RequireAuthenticated({
  children,
  adminOnly = false,
}: {
  children: React.ReactNode;
  adminOnly?: boolean;
}) {
  const { loading, user, activeTenant } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        Loading workspace...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/" replace />;
  }
  if (adminOnly && user.platformRole !== 'super_admin') {
    return <Navigate to="/app/dashboard" replace />;
  }
  if (!adminOnly && !activeTenant && user.platformRole === 'super_admin') {
    return <Navigate to="/admin" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              {/* Public Routes */}
              <Route path="/" element={<LandingAuthPage />} />
              <Route path="/r/:slug" element={<PublicStorefrontPage />} />
              <Route path="/qr/:token" element={<QrOrderingPage />} />
              <Route path="/track/:trackingToken" element={<OrderTrackingPage />} />

              {/* Super Admin Console */}
              <Route
                path="/admin"
                element={
                  <RequireAuthenticated adminOnly>
                    <SuperAdminConsole />
                  </RequireAuthenticated>
                }
              />

              {/* Restaurant Tenant Workspace */}
              <Route
                path="/app/dashboard"
                element={
                  <RequireAuthenticated>
                    <RestaurantDashboard />
                  </RequireAuthenticated>
                }
              />
              <Route
                path="/app/pos"
                element={
                  <RequireAuthenticated>
                    <PosTerminalPage />
                  </RequireAuthenticated>
                }
              />
              <Route
                path="/app/kds"
                element={
                  <RequireAuthenticated>
                    <KitchenDisplayPage />
                  </RequireAuthenticated>
                }
              />
              <Route
                path="/app/orders"
                element={
                  <RequireAuthenticated>
                    <OrdersRegistersPage />
                  </RequireAuthenticated>
                }
              />
              <Route
                path="/app/menu-tables"
                element={
                  <RequireAuthenticated>
                    <MenuTablesPage />
                  </RequireAuthenticated>
                }
              />
              <Route
                path="/app/operations"
                element={
                  <RequireAuthenticated>
                    <CrmReservationsDeliveryPage />
                  </RequireAuthenticated>
                }
              />
              <Route
                path="/app/inventory-finance"
                element={
                  <RequireAuthenticated>
                    <InventoryFinancePage />
                  </RequireAuthenticated>
                }
              />
              <Route
                path="/app/organization"
                element={
                  <RequireAuthenticated>
                    <OrgSettingsIntegrationsPage />
                  </RequireAuthenticated>
                }
              />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
