/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useState } from 'react';
import { useTheme } from './components/ThemeToggle';
import { api } from './lib/api';
import { AuthPage } from './pages/AuthPage';
import { CustomerOrderPage } from './pages/CustomerOrderPage';
import { CustomerUploadPage } from './pages/CustomerUploadPage';
import { DashboardPage } from './pages/DashboardPage';
import { LandingPage } from './pages/LandingPage';
import type { ShopProfile, ShopkeeperUser } from './types';

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');
  const [user, setUser] = useState<ShopkeeperUser | null>(null);
  const [shop, setShop] = useState<ShopProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const navigate = useCallback((nextPath: string) => {
    const clean = nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
    if (window.location.pathname !== clean) {
      window.history.pushState({}, '', clean);
    }
    setPathname(clean);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname || '/');
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Keep page <title> synchronized per route
  useEffect(() => {
    if (pathname === '/dashboard') {
      document.title = 'QUICK | Shop Dashboard';
    } else if (pathname === '/login' || pathname === '/register') {
      document.title = 'QUICK | Shopkeeper Login';
    } else if (/^\/(?:s|shop)\//.test(pathname)) {
      document.title = 'QUICK | Print Upload';
    } else if (/^\/order\//.test(pathname)) {
      document.title = 'QUICK | Order Status';
    } else {
      document.title = 'QUICK — Quick prints. No queue chaos.';
    }
  }, [pathname]);

  useEffect(() => {
    api
      .me()
      .then((res) => {
        setUser(res.user);
        setShop(res.shop);
      })
      .catch(() => {
        setUser(null);
        setShop(null);
      })
      .finally(() => {
        setAuthChecked(true);
      });
  }, []);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setUser(null);
    setShop(null);
    navigate('/');
  };

  // Match /s/:code or /shop/:code
  const shopMatch = /^\/(?:s|shop)\/([A-Za-z0-9_-]+)\/?$/.exec(pathname);
  if (shopMatch) {
    return (
      <CustomerUploadPage
        shopCode={shopMatch[1].toUpperCase()}
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigate={navigate}
      />
    );
  }

  // Match /order/:token
  const orderMatch = /^\/order\/([a-fA-F0-9]+)\/?$/.exec(pathname);
  if (orderMatch) {
    return (
      <CustomerOrderPage
        token={orderMatch[1]}
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigate={navigate}
      />
    );
  }

  // Match /login or /register
  if (pathname === '/login' || pathname === '/register') {
    if (authChecked && user && shop) {
      return (
        <DashboardPage
          user={user}
          shop={shop}
          theme={theme}
          onToggleTheme={toggleTheme}
          onShopUpdated={setShop}
          onLogout={handleLogout}
          onNavigate={navigate}
        />
      );
    }
    return (
      <AuthPage
        initialMode={pathname === '/register' ? 'register' : 'login'}
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthSuccess={(u, s) => {
          setUser(u);
          setShop(s);
          navigate('/dashboard');
        }}
        onNavigate={navigate}
      />
    );
  }

  // Match /dashboard
  if (pathname === '/dashboard') {
    if (!authChecked) {
      return (
        <div
          className="flex min-h-screen items-center justify-center text-sm"
          style={{ backgroundColor: 'var(--bg)', color: 'var(--muted)' }}
        >
          Loading QUICK dashboard...
        </div>
      );
    }
    if (!user || !shop) {
      return (
        <AuthPage
          initialMode="login"
          theme={theme}
          onToggleTheme={toggleTheme}
          onAuthSuccess={(u, s) => {
            setUser(u);
            setShop(s);
            navigate('/dashboard');
          }}
          onNavigate={navigate}
        />
      );
    }
    return (
      <DashboardPage
        user={user}
        shop={shop}
        theme={theme}
        onToggleTheme={toggleTheme}
        onShopUpdated={setShop}
        onLogout={handleLogout}
        onNavigate={navigate}
      />
    );
  }

  return (
    <LandingPage
      theme={theme}
      onToggleTheme={toggleTheme}
      onNavigate={navigate}
    />
  );
}
