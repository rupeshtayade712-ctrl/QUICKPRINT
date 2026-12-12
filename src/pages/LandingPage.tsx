import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileUp,
  Lock,
  Printer,
  QrCode,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import { QuickLogo } from '../components/QuickLogo';
import { ThemeToggle, type ThemeMode } from '../components/ThemeToggle';

interface LandingPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
}

export function LandingPage({
  theme,
  onToggleTheme,
  onNavigate,
}: LandingPageProps) {
  const [lookupCode, setLookupCode] = useState('');
  const [lookupError, setLookupError] = useState('');

  const handleCodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = lookupCode.trim().toUpperCase();
    if (!cleaned) {
      setLookupError('Enter a shop code such as SHOP101.');
      return;
    }
    setLookupError('');
    onNavigate(`/s/${cleaned}`);
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}>
      {/* Compact Sticky Blurred Navbar (64px height, no shop code in public nav) */}
      <header
        className="sticky top-0 z-30 h-16 border-b backdrop-blur-md"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--surface) 86%, transparent)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="mx-auto flex h-full max-w-[1200px] items-center justify-between gap-4 px-4 md:px-6">
          <QuickLogo onClick={() => onNavigate('/')} />

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium" style={{ color: 'var(--muted)' }}>
            <a
              href="#how-it-works"
              className="rounded-md px-1.5 py-1 transition-colors hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#shop-lookup"
              className="rounded-md px-1.5 py-1 transition-colors hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] whitespace-nowrap shrink-0"
            >
              Customer Upload
            </a>
            <a
              href="#privacy"
              className="rounded-md px-1.5 py-1 transition-colors hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] whitespace-nowrap shrink-0"
            >
              Privacy Notice
            </a>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="btn btn-primary"
            >
              Shopkeeper Login
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero Section: Desktop 2-col (text left, shop-code card right), Mobile stacks shop-code card first */}
        <section className="hero-dot-grid border-b py-12 lg:py-20" style={{ borderColor: 'var(--border)' }}>
          <div className="mx-auto grid max-w-[1200px] grid-cols-1 items-center gap-10 px-4 md:px-6 lg:grid-cols-12">
            {/* Hero Text (second on mobile, left on desktop) */}
            <div className="order-2 lg:order-1 lg:col-span-7">
              <p className="text-sm font-semibold" style={{ color: 'var(--primary)' }}>
                Quick prints. No queue chaos.
              </p>
              <h1 className="mt-2.5 max-w-2xl text-4xl font-extrabold leading-tight sm:text-5xl [text-wrap:balance]">
                <span
                  className="bg-clip-text text-transparent"
                  style={{
                    backgroundImage: 'linear-gradient(90deg, var(--primary) 0%, #2563EB 55%, #0EA5E9 100%)',
                  }}
                >
                  One permanent QR code
                </span>{' '}
                for your entire print queue.
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed sm:text-lg" style={{ color: 'var(--muted)' }}>
                Customers scan your counter QR, upload a PDF, choose B&amp;W or colour, and see live INR estimates. You
                edit, approve, and print exact page ranges without WhatsApp clutter or pen drives.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('/login')}
                  className="btn btn-primary group px-6 hover:-translate-y-0.5"
                >
                  <span>Shopkeeper Login</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </button>
                <button type="button" onClick={() => onNavigate('/register')} className="btn btn-secondary">
                  Register Your Xerox Shop
                </button>
              </div>

              <div
                className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium"
                style={{ color: 'var(--muted)' }}
              >
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--success)' }} />
                  Pay Cash or UPI
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5" style={{ color: 'var(--primary)' }} />
                  Secure PDFs
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--primary)' }} />
                  Auto-delete
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Zap className="h-3.5 w-3.5" style={{ color: 'var(--warning)' }} />
                  Live queue
                </span>
              </div>
            </div>

            {/* Shop-Code Card (first on mobile, right on desktop) */}
            <div id="shop-lookup" className="order-1 lg:order-2 lg:col-span-5 space-y-5">
              <div className="card p-6">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold">Send a Print Job</h2>
                  <QrCode className="h-5 w-5" style={{ color: 'var(--primary)' }} />
                </div>
                <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
                  Enter the shop code printed under the counter QR to open the upload page.
                </p>

                <form onSubmit={handleCodeSubmit} className="mt-4 space-y-2">
                  <label htmlFor="shop-code-input" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Shop Code
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="shop-code-input"
                      type="text"
                      value={lookupCode}
                      onChange={(e) => setLookupCode(e.target.value)}
                      placeholder="e.g. SHOP101"
                      className="input font-mono uppercase placeholder:normal-case"
                    />
                    <button type="submit" className="btn btn-primary shrink-0">
                      Open
                    </button>
                  </div>
                  {lookupError && (
                    <p className="text-xs font-medium" style={{ color: 'var(--danger)' }}>
                      {lookupError}
                    </p>
                  )}
                </form>
              </div>

              <div className="card p-5" aria-label="Sample print queue illustration">
                <div className="flex items-center justify-between text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  <span>Sample Counter Queue Preview</span>
                  <span className="font-mono">LIVE VIEW</span>
                </div>
                <div className="mt-3 space-y-2.5">
                  {[
                    { token: '#A101', job: 'Lab_Manual.pdf · 1-12 · B&W', status: 'Printed', tone: 'var(--success)' },
                    { token: '#A102', job: 'Resume_Final.pdf · All · Colour', status: 'Approved', tone: 'var(--primary)' },
                    { token: '#A103', job: 'Notes_Unit3.pdf · 4-9 · Double', status: 'Pending', tone: 'var(--warning)' },
                  ].map((item) => (
                    <div
                      key={item.token}
                      className="flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs"
                      style={{
                        backgroundColor: 'var(--elevated)',
                        borderColor: 'var(--border)',
                      }}
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-bold" style={{ color: 'var(--text)' }}>
                          {item.token}
                        </span>
                        <span className="mx-2" style={{ color: 'var(--muted)' }}>
                          ·
                        </span>
                        <span style={{ color: 'var(--muted)' }}>{item.job}</span>
                      </div>
                      <span className="font-semibold shrink-0 ml-2" style={{ color: item.tone }}>
                        {item.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="py-14 lg:py-16">
          <div className="mx-auto max-w-[1200px] px-4 md:px-6">
            <h2 className="text-2xl font-bold sm:text-3xl">How QUICK works</h2>
            <p className="mt-2 max-w-2xl text-sm sm:text-base" style={{ color: 'var(--muted)' }}>
              Designed for high-volume college-gate and market Xerox counters.
            </p>

            <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
              <div className="card p-6">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold" style={{ color: 'var(--primary)' }}>
                    01. SCAN
                  </span>
                  <QrCode className="h-5 w-5" style={{ color: 'var(--primary)' }} />
                </div>
                <h3 className="mt-3 text-lg font-bold">Scan shop QR code</h3>
                <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                  Customers scan your permanent shop QR from any phone camera. No app download or login needed.
                </p>
              </div>

              <div className="card p-6">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold" style={{ color: 'var(--primary)' }}>
                    02. UPLOAD
                  </span>
                  <FileUp className="h-5 w-5" style={{ color: 'var(--primary)' }} />
                </div>
                <h3 className="mt-3 text-lg font-bold">Upload PDF &amp; pick settings</h3>
                <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                  Select B&amp;W or colour, single or double-sided, exact page ranges, and copies with live INR pricing.
                </p>
              </div>

              <div className="card p-6">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold" style={{ color: 'var(--primary)' }}>
                    03. COLLECT
                  </span>
                  <Printer className="h-5 w-5" style={{ color: 'var(--primary)' }} />
                </div>
                <h3 className="mt-3 text-lg font-bold">Approve, print &amp; collect</h3>
                <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                  Shopkeeper approves and prints trimmed pages once. Customer gets a live ready alert and pays at pickup.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Privacy Notice */}
        <section id="privacy" className="border-t py-14" style={{ borderColor: 'var(--border)' }}>
          <div className="mx-auto max-w-[1200px] px-4 md:px-6">
            <div className="card p-6 sm:p-8">
              <div className="flex items-start gap-4">
                <ShieldCheck className="mt-1 h-6 w-6 shrink-0" style={{ color: 'var(--success)' }} />
                <div>
                  <h2 className="text-lg font-bold">QUICK Document Privacy Notice</h2>
                  <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                    PDFs uploaded to QUICK are saved privately outside public web folders with randomized filenames.
                    Only the specific shop you choose can open your PDF to print your order. Your contact details are
                    used solely to identify your token at pickup, and your PDF file is automatically and permanently
                    deleted as soon as your order is collected, rejected, cancelled, or expires after 24 hours.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t py-8" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-4 md:px-6">
          <QuickLogo showTagline />
          <div className="flex items-center gap-6 text-xs font-medium" style={{ color: 'var(--muted)' }}>
            <a
              href="#privacy"
              className="rounded px-1 py-0.5 hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
            >
              Privacy Notice
            </a>
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="rounded px-1 py-0.5 hover:text-[var(--text)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
            >
              Shopkeeper Login
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
