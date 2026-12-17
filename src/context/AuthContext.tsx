import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, logOutFirebase, signInWithGoogle } from '../lib/firebase.ts';
import { apiFetch, setInMemorySessionToken } from '../lib/api.ts';

export interface UserProfile {
  id: number;
  email: string;
  fullName: string;
  phone: string;
  platformRole: string;
  status: string;
  emailVerified: boolean;
  isDemo: boolean;
}

export interface TenantMembershipSummary {
  restaurantId: number;
  name: string;
  slug: string;
  status: string;
  currency: string;
  timezone: string;
  taxRate: number;
  serviceChargeRate: number;
  taxInclusive: boolean;
  onboardingCompleted: boolean;
  onboardingStep: number;
  isDemo: boolean;
  baseRole: string;
  defaultBranchId: number | null;
  roleName: string;
  permissions: string[];
  services: Record<string, boolean>;
}

interface AuthResponsePayload {
  token?: string;
  user: UserProfile;
  tenants: TenantMembershipSummary[];
}

interface AuthContextValue {
  loading: boolean;
  user: UserProfile | null;
  tenants: TenantMembershipSummary[];
  activeTenant: TenantMembershipSummary | null;
  setActiveTenantId: (id: number) => void;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerAccount: (payload: {
    fullName: string;
    email: string;
    password: string;
    phone?: string;
    restaurantName?: string;
  }) => Promise<void>;
  loginWithGooglePopup: () => Promise<void>;
  loginDemoPersona: (demoEmail: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  hasPermission: (perm: string) => boolean;
  hasService: (svc: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tenants, setTenants] = useState<TenantMembershipSummary[]>([]);
  const [activeTenantId, setActiveTenantIdState] = useState<number | null>(null);

  const applyProfile = useCallback((data: AuthResponsePayload) => {
    if (data.token) {
      setInMemorySessionToken(data.token);
    }
    setUser(data.user);
    setTenants(data.tenants);
    setActiveTenantIdState((prev) => {
      if (prev && data.tenants.some((t) => t.restaurantId === prev)) {
        return prev;
      }
      return data.tenants[0]?.restaurantId ?? null;
    });
  }, []);

  const refreshProfile = useCallback(async () => {
    try {
      const data = await apiFetch<AuthResponsePayload>('/api/auth/me');
      applyProfile(data);
    } catch {
      setUser(null);
      setTenants([]);
      setActiveTenantIdState(null);
    }
  }, [applyProfile]);

  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (fbUser) {
        try {
          setInMemorySessionToken(null);
          const idToken = await fbUser.getIdToken();
          const data = await apiFetch<AuthResponsePayload>(
            '/api/auth/firebase-sync',
            {
              method: 'POST',
              headers: { Authorization: `Bearer ${idToken}` },
            },
            { skipAuth: true }
          );
          if (active) applyProfile(data);
        } catch {
          if (active) setUser(null);
        }
      }
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [applyProfile]);

  const loginWithEmail = async (email: string, password: string) => {
    const data = await apiFetch<AuthResponsePayload>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      { skipAuth: true }
    );
    applyProfile(data);
  };

  const registerAccount = async (payload: {
    fullName: string;
    email: string;
    password: string;
    phone?: string;
    restaurantName?: string;
  }) => {
    const data = await apiFetch<AuthResponsePayload>(
      '/api/auth/register',
      { method: 'POST', body: JSON.stringify(payload) },
      { skipAuth: true }
    );
    applyProfile(data);
  };

  const loginWithGooglePopup = async () => {
    setInMemorySessionToken(null);
    const cred = await signInWithGoogle();
    const idToken = await cred.user.getIdToken();
    const data = await apiFetch<AuthResponsePayload>(
      '/api/auth/firebase-sync',
      { method: 'POST', headers: { Authorization: `Bearer ${idToken}` } },
      { skipAuth: true }
    );
    applyProfile(data);
  };

  const loginDemoPersona = async (demoEmail: string) => {
    const data = await apiFetch<AuthResponsePayload>(
      '/api/auth/demo-login',
      { method: 'POST', body: JSON.stringify({ demoEmail }) },
      { skipAuth: true }
    );
    applyProfile(data);
  };

  const logout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors on logout
    }
    setInMemorySessionToken(null);
    try {
      await logOutFirebase();
    } catch {
      // Ignore if not signed into Firebase
    }
    setUser(null);
    setTenants([]);
    setActiveTenantIdState(null);
  };

  const activeTenant = tenants.find((t) => t.restaurantId === activeTenantId) ?? tenants[0] ?? null;

  const hasPermission = useCallback(
    (perm: string) => {
      if (!activeTenant) return false;
      return activeTenant.permissions.includes('*') || activeTenant.permissions.includes(perm);
    },
    [activeTenant]
  );

  const hasService = useCallback(
    (svc: string) => {
      if (!activeTenant) return false;
      return activeTenant.services[svc] !== false;
    },
    [activeTenant]
  );

  return (
    <AuthContext.Provider
      value={{
        loading,
        user,
        tenants,
        activeTenant,
        setActiveTenantId: setActiveTenantIdState,
        loginWithEmail,
        registerAccount,
        loginWithGooglePopup,
        loginDemoPersona,
        logout,
        refreshProfile,
        hasPermission,
        hasService,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
