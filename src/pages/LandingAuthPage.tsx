import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, ExternalLink } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import { apiFetch } from '../lib/api.ts';
import { Button, Card, ErrorBanner, Input } from '../components/ui/Primitives.tsx';

interface BootstrapData {
  ok: boolean;
  demoMode: boolean;
  demoAccounts: Array<{ label: string; email: string; role: string }>;
}

export function LandingAuthPage() {
  const { user, tenants, loginWithEmail, registerAccount, loginWithGooglePopup, loginDemoPersona } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [restaurantName, setRestaurantName] = useState('');

  useEffect(() => {
    apiFetch<BootstrapData>('/api/bootstrap', {}, { skipAuth: true })
      .then(setBootstrap)
      .catch(() => {
        setBootstrap({ ok: false, demoMode: false, demoAccounts: [] });
      });
  }, []);

  useEffect(() => {
    if (user) {
      if (user.platformRole === 'super_admin' && tenants.length === 0) {
        navigate('/admin');
      } else if (user.platformRole === 'super_admin') {
        navigate('/admin');
      } else {
        navigate('/app/dashboard');
      }
    }
  }, [user, tenants, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'login') {
        await loginWithEmail(email, password);
        pushToast({ type: 'success', title: 'Signed in to RestoForge' });
      } else if (mode === 'register') {
        await registerAccount({ fullName, email, password, phone, restaurantName });
        pushToast({ type: 'success', title: 'Workspace created' });
      } else {
        const res = await apiFetch<{ message: string }>(
          '/api/auth/forgot-password',
          { method: 'POST', body: JSON.stringify({ email }) },
          { skipAuth: true }
        );
        pushToast({ type: 'info', title: 'Password reset requested', message: res.message });
        setMode('login');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    setError('');
    setBusy(true);
    try {
      await loginWithGooglePopup();
      pushToast({ type: 'success', title: 'Signed in with Google' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDemo = async (demoEmail: string) => {
    setError('');
    setBusy(true);
    try {
      await loginDemoPersona(demoEmail);
      pushToast({ type: 'success', title: 'Demo session started', message: `Signed in as ${demoEmail}` });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Clean 3-zone Top Bar */}
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-8">
        <span className="font-display font-bold text-lg tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          RestoForge
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <a href="#platform" className="hover:text-slate-900 whitespace-nowrap shrink-0">Platform</a>
          <Link to="/r/saffron-hearth" className="hover:text-slate-900 whitespace-nowrap shrink-0">
            Live Storefront Demo
          </Link>
          <a href="#demo-access" className="hover:text-slate-900 whitespace-nowrap shrink-0">Demo Roles</a>
        </nav>
        <div className="shrink-0">
          <Button size="sm" onClick={() => setMode(mode === 'register' ? 'login' : 'register')}>
            {mode === 'register' ? 'Sign In' : 'Create Restaurant'}
          </Button>
        </div>
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        {/* Left Editorial Overview */}
        <div id="platform" className="lg:col-span-7 space-y-6">
          <div className="space-y-3">
            <p className="text-xs font-medium text-slate-500">Multi-Tenant Hospitality Operating System</p>
            <h1 className="text-3xl sm:text-4xl font-semibold text-slate-900 tracking-tight text-balance">
              Run every dining room, kitchen screen, QR table, and ledger from one isolated platform.
            </h1>
            <p className="text-base text-slate-600 max-w-2xl leading-relaxed">
              RestoForge connects Super Admin SaaS billing, branch POS registers, real-time WebSocket kitchen displays, recipe food costing, supplier purchasing, and public restaurant websites on PostgreSQL.
            </p>
          </div>

          <div className="rounded-xl overflow-hidden border border-slate-200 bg-white">
            <img
              src="/src/assets/images/hero_restaurant_cover_1797438842697.jpg"
              alt="Contemporary restaurant dining room and open kitchen"
              className="w-full h-64 object-cover"
            />
            <div className="p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-200">
              <div>
                <p className="text-xs text-slate-500">Strict Tenant Isolation</p>
                <p className="text-sm font-semibold text-slate-900 mt-0.5">Row-scoped PostgreSQL APIs</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Touchscreen POS & KDS</p>
                <p className="text-sm font-semibold text-slate-900 mt-0.5">Live WebSocket ticket sync</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Storefront & Table QR</p>
                <p className="text-sm font-semibold text-slate-900 mt-0.5">Cryptographic per-table tokens</p>
              </div>
            </div>
          </div>

          {/* Public Storefront Quick Access */}
          <div className="flex flex-wrap items-center gap-4 pt-1">
            <Link
              to="/r/saffron-hearth"
              className="inline-flex items-center gap-2 text-sm font-medium text-slate-900 hover:underline"
            >
              Preview Saffron & Hearth Storefront <ExternalLink className="w-4 h-4" />
            </Link>
            <span className="text-slate-300">·</span>
            <Link
              to="/r/lahore-terrace"
              className="inline-flex items-center gap-2 text-sm font-medium text-slate-700 hover:underline"
            >
              Preview Lahore Terrace Bistro <ExternalLink className="w-4 h-4" />
            </Link>
          </div>
        </div>

        {/* Right Auth & Demo Card */}
        <div className="lg:col-span-5 space-y-5">
          <Card className="p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-semibold text-slate-900">
                {mode === 'login' && 'Sign in to RestoForge'}
                {mode === 'register' && 'Register Restaurant Account'}
                {mode === 'forgot' && 'Reset Password'}
              </h2>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Login
                </button>
                <button
                  type="button"
                  onClick={() => setMode('register')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Register
                </button>
              </div>
            </div>

            {error && <ErrorBanner message={error} />}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === 'register' && (
                <>
                  <Input
                    label="Full Name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Tariq Mahmood"
                  />
                  <Input
                    label="Restaurant Name"
                    required
                    value={restaurantName}
                    onChange={(e) => setRestaurantName(e.target.value)}
                    placeholder="e.g. Karakoram Grill"
                  />
                  <Input
                    label="Phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+92 300 0000000"
                  />
                </>
              )}

              <Input
                label="Email Address"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@restaurant.com"
              />

              {mode !== 'forgot' && (
                <Input
                  label="Password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                />
              )}

              <Button type="submit" disabled={busy} className="w-full">
                {busy
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                      ? 'Create Workspace'
                      : 'Request Reset'}
                <ArrowRight className="w-4 h-4" />
              </Button>
            </form>

            {mode === 'login' && (
              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => setMode('forgot')}
                  className="text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
            )}

            <div className="relative py-1">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-2 text-slate-400">or continue with Google</span>
              </div>
            </div>

            <Button type="button" variant="outline" onClick={handleGoogle} disabled={busy} className="w-full">
              Sign in with Google
            </Button>
          </Card>

          {bootstrap?.demoMode && (
            <Card id="demo-access" className="p-5 space-y-3">
              <div>
                <p className="text-xs font-semibold text-slate-900">Development Demo Mode</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Explore live seeded data across two independent restaurants. Demo password:{' '}
                  <span className="font-mono">DemoPass123!</span>
                </p>
              </div>
              <div className="space-y-2">
                {bootstrap.demoAccounts.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    disabled={busy}
                    onClick={() => handleDemo(acc.email)}
                    className="w-full px-3 py-2 text-left border border-slate-200 rounded-lg hover:bg-slate-50 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900">{acc.label}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {acc.email} · {acc.role}
                      </p>
                    </div>
                    <Check className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </Card>
          )}
        </div>
      </main>
    </div>
  );
}
