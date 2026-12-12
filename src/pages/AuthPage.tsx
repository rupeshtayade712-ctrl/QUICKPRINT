import React, { useState } from 'react';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { QuickLogo } from '../components/QuickLogo';
import { ThemeToggle, type ThemeMode } from '../components/ThemeToggle';
import { api } from '../lib/api';
import type { ShopProfile, ShopkeeperUser } from '../types';

interface AuthPageProps {
  initialMode: 'login' | 'register';
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthSuccess: (user: ShopkeeperUser, shop: ShopProfile) => void;
  onNavigate: (path: string) => void;
}

export function AuthPage({
  initialMode,
  theme,
  onToggleTheme,
  onAuthSuccess,
  onNavigate,
}: AuthPageProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Login state: shopCode + password
  const [shopCode, setShopCode] = useState('');
  const [password, setPassword] = useState('');

  // Register state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [shopName, setShopName] = useState('');
  const [shopAddress, setShopAddress] = useState('');
  const [shopPhone, setShopPhone] = useState('');
  const [bwPrice, setBwPrice] = useState('2');
  const [colorPrice, setColorPrice] = useState('10');
  const [doubleDiscount, setDoubleDiscount] = useState('0');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await api.login({ shopCode, password });
        onAuthSuccess(res.user, res.shop);
      } else {
        const res = await api.register({
          name,
          email,
          password,
          shopName,
          shopAddress,
          shopPhone,
          bwPricePerPage: Number(bwPrice),
          colorPricePerPage: Number(colorPrice),
          doubleSideDiscountPercent: Number(doubleDiscount),
        });
        onAuthSuccess(res.user, res.shop);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen px-4 py-8 sm:px-6" style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}>
      <div className="mx-auto max-w-md">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium cursor-pointer"
            style={{ color: 'var(--muted)' }}
          >
            <ArrowLeft className="h-4 w-4" />
            Back to QUICK
          </button>
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>

        <div className="card mt-5 p-6 sm:p-8">
          <QuickLogo showTagline />

          <h1 className="mt-5 text-2xl font-bold">
            {mode === 'login' ? 'Shopkeeper Sign In' : 'Register Your Xerox Shop'}
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
            {mode === 'login'
              ? 'Enter your permanent shop code and password to manage your QUICK queue.'
              : 'Create your shop account to receive your permanent shop code and printable QR.'}
          </p>

          <div
            className="mt-5 grid grid-cols-2 gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--elevated)' }}
          >
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className="min-h-[40px] rounded-lg text-sm font-semibold transition-colors cursor-pointer"
              style={{
                backgroundColor: mode === 'login' ? 'var(--surface)' : 'transparent',
                color: mode === 'login' ? 'var(--text)' : 'var(--muted)',
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className="min-h-[40px] rounded-lg text-sm font-semibold transition-colors cursor-pointer"
              style={{
                backgroundColor: mode === 'register' ? 'var(--surface)' : 'transparent',
                color: mode === 'register' ? 'var(--text)' : 'var(--muted)',
              }}
            >
              Register Shop
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'login' ? (
              <div>
                <label htmlFor="login-shop-code" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  Shop Code *
                </label>
                <input
                  id="login-shop-code"
                  type="text"
                  required
                  value={shopCode}
                  onChange={(e) => setShopCode(e.target.value)}
                  placeholder="e.g. SHOP101"
                  className="input mt-1.5 font-mono uppercase placeholder:normal-case"
                />
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="owner-name" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Your Name *
                  </label>
                  <input
                    id="owner-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Rajesh Kulkarni"
                    className="input mt-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="reg-email" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Email Address *
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="shop@example.com"
                    className="input mt-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="shop-name" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Xerox Shop Name *
                  </label>
                  <input
                    id="shop-name"
                    type="text"
                    required
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="e.g. Ganesh Xerox & Prints"
                    className="input mt-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="shop-address" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Shop Address / Landmark *
                  </label>
                  <input
                    id="shop-address"
                    type="text"
                    required
                    value={shopAddress}
                    onChange={(e) => setShopAddress(e.target.value)}
                    placeholder="Near College Gate, Pune"
                    className="input mt-1.5"
                  />
                </div>
                <div>
                  <label htmlFor="shop-phone" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    10-Digit Mobile *
                  </label>
                  <input
                    id="shop-phone"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    value={shopPhone}
                    onChange={(e) => setShopPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="9876543210"
                    className="input mt-1.5 font-mono"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label htmlFor="bw-price" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                      B&amp;W (₹/pg)
                    </label>
                    <input
                      id="bw-price"
                      type="number"
                      step="0.5"
                      min="0.5"
                      required
                      value={bwPrice}
                      onChange={(e) => setBwPrice(e.target.value)}
                      className="input mt-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="color-price" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                      Colour (₹/pg)
                    </label>
                    <input
                      id="color-price"
                      type="number"
                      step="0.5"
                      min="0.5"
                      required
                      value={colorPrice}
                      onChange={(e) => setColorPrice(e.target.value)}
                      className="input mt-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="double-discount" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                      2-Side Off (%)
                    </label>
                    <input
                      id="double-discount"
                      type="number"
                      min="0"
                      max="80"
                      value={doubleDiscount}
                      onChange={(e) => setDoubleDiscount(e.target.value)}
                      className="input mt-1.5 font-mono"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-password" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                Password *
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter shop password'}
                className="input mt-1.5"
              />
            </div>

            {error && (
              <div
                className="flex items-start gap-2 rounded-xl border p-3 text-xs font-medium"
                style={{
                  borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)',
                  backgroundColor: 'color-mix(in srgb, var(--danger) 10%, transparent)',
                  color: 'var(--danger)',
                }}
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button type="submit" disabled={submitting} className="btn btn-primary w-full">
              {submitting
                ? mode === 'login'
                  ? 'Signing in...'
                  : 'Creating shop...'
                : mode === 'login'
                  ? 'Sign In to Dashboard'
                  : 'Create Shop & Generate QR'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
