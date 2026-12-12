import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  FileUp,
  Lock,
  Minus,
  Plus,
  Printer,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  calculatePrintPrice,
  formatINR,
  normalizeAndValidatePhone,
  parsePageRange,
  type ColorMode,
  type PaymentMethod,
  type PrintSides,
} from '../../shared/printLogic';
import { QuickLogo } from '../components/QuickLogo';
import { ThemeToggle, type ThemeMode } from '../components/ThemeToggle';
import { api } from '../lib/api';
import type { PublicShopInfo } from '../types';

interface CustomerUploadPageProps {
  shopCode: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
}

export function CustomerUploadPage({
  shopCode,
  theme,
  onToggleTheme,
  onNavigate,
}: CustomerUploadPageProps) {
  const [shop, setShop] = useState<PublicShopInfo | null>(null);
  const [loadingShop, setLoadingShop] = useState(true);
  const [shopError, setShopError] = useState('');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [inspectProgress, setInspectProgress] = useState(0);
  const [inspectingPdf, setInspectingPdf] = useState(false);
  const [pdfPageCount, setPdfPageCount] = useState<number | null>(null);
  const [pdfError, setPdfError] = useState('');

  const [colorMode, setColorMode] = useState<ColorMode>('bw');
  const [sides, setSides] = useState<PrintSides>('single');
  const [rangeMode, setRangeMode] = useState<'all' | 'custom'>('all');
  const [customRange, setCustomRange] = useState('1');
  const [copies, setCopies] = useState(1);
  const [paymentPreference, setPaymentPreference] = useState<PaymentMethod>('Cash');

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingShop(true);
    setShopError('');
    api
      .getPublicShop(shopCode)
      .then((info) => {
        if (active) setShop(info);
      })
      .catch((err) => {
        if (active) setShopError(err instanceof Error ? err.message : 'Shop not found.');
      })
      .finally(() => {
        if (active) setLoadingShop(false);
      });
    return () => {
      active = false;
    };
  }, [shopCode]);

  const handleFileChange = async (file: File | null) => {
    setPdfError('');
    setSubmitError('');
    setPdfPageCount(null);
    setSelectedFile(file);
    if (!file) return;

    if (file.size > 20 * 1024 * 1024) {
      setPdfError('PDF exceeds the 20 MB maximum size limit.');
      setSelectedFile(null);
      return;
    }

    setInspectingPdf(true);
    setInspectProgress(35);
    const timer = window.setInterval(() => {
      setInspectProgress((p) => (p < 85 ? p + 12 : p));
    }, 150);

    try {
      const result = await api.inspectPdf(shopCode, file);
      setInspectProgress(100);
      setPdfPageCount(result.pageCount);
      setCustomRange(result.pageCount === 1 ? '1' : `1-${result.pageCount}`);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Only valid, unencrypted PDFs are accepted.');
      setSelectedFile(null);
      setInspectProgress(0);
    } finally {
      window.clearInterval(timer);
      setInspectingPdf(false);
    }
  };

  const rangeEvaluation = useMemo(() => {
    if (!pdfPageCount) return null;
    if (rangeMode === 'all') {
      return parsePageRange('all', pdfPageCount);
    }
    return parsePageRange(customRange, pdfPageCount);
  }, [pdfPageCount, rangeMode, customRange]);

  const livePrice = useMemo(() => {
    if (!shop || !rangeEvaluation?.valid) return 0;
    return calculatePrintPrice({
      selectedPageCount: rangeEvaluation.pages.length,
      copies,
      colorMode,
      sides,
      bwPricePerPage: shop.bwPricePerPage,
      colorPricePerPage: shop.colorPricePerPage,
      doubleSideDiscountPercent: shop.doubleSideDiscountPercent,
    });
  }, [shop, rangeEvaluation, copies, colorMode, sides]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');

    if (!shop?.acceptingOrders) {
      setSubmitError('This shop is currently offline and not accepting new orders.');
      return;
    }
    if (!selectedFile || !pdfPageCount) {
      setSubmitError('Please upload a valid PDF document first.');
      return;
    }
    if (!rangeEvaluation?.valid) {
      setSubmitError(rangeEvaluation?.error || 'Please fix your page range.');
      return;
    }
    if (customerName.trim().length < 2) {
      setSubmitError('Please enter your name.');
      return;
    }
    const phoneCheck = normalizeAndValidatePhone(customerPhone);
    if (!phoneCheck.valid) {
      setSubmitError(phoneCheck.error || 'Enter a valid 10-digit mobile number.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.submitCustomerOrder(shopCode, {
        file: selectedFile,
        customerName: customerName.trim(),
        customerPhone: phoneCheck.normalized,
        colorMode,
        sides,
        pageRange: rangeMode === 'all' ? 'all' : customRange.trim(),
        copies,
        paymentPreference,
      });
      onNavigate(`/order/${res.secretToken}`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not submit order.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingShop) {
    return (
      <div className="min-h-screen px-4 py-12" style={{ backgroundColor: 'var(--bg)' }}>
        <div className="mx-auto max-w-[1000px] space-y-4">
          <div className="h-10 w-48 animate-pulse rounded-xl" style={{ backgroundColor: 'var(--elevated)' }} />
          <div className="h-44 animate-pulse rounded-2xl" style={{ backgroundColor: 'var(--elevated)' }} />
        </div>
      </div>
    );
  }

  if (shopError || !shop) {
    return (
      <div className="min-h-screen px-4 py-16" style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}>
        <div className="card mx-auto max-w-md p-6 text-center">
          <AlertCircle className="mx-auto h-10 w-10" style={{ color: 'var(--danger)' }} />
          <h1 className="mt-4 text-xl font-bold">Shop Not Found</h1>
          <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
            {shopError || `No shop matches code "${shopCode}".`}
          </p>
          <button type="button" onClick={() => onNavigate('/')} className="btn btn-primary mt-6 w-full">
            Back to QUICK
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-28 lg:pb-12" style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}>
      {/* Mobile-first sticky header */}
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--surface) 88%, transparent)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="mx-auto flex h-14 max-w-[1200px] items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              aria-label="Back to QUICK home"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl cursor-pointer shrink-0"
              style={{ color: 'var(--muted)' }}
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <QuickLogo onClick={() => onNavigate('/')} />
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="font-mono text-xs font-bold" style={{ color: 'var(--primary)' }}>
              {shop.code}
            </span>
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-4 pt-6 sm:px-6">
        {/* Shop Info & Rate Header */}
        <section className="card p-5 sm:p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h1 className="text-xl font-bold sm:text-2xl">{shop.name}</h1>
              <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
                {shop.address} · <span className="font-mono">{shop.phone}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-6 border-t pt-3 sm:border-t-0 sm:pt-0" style={{ borderColor: 'var(--border)' }}>
              <div>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  Black &amp; White
                </p>
                <p className="font-mono text-lg font-bold tabular-nums">
                  {formatINR(shop.bwPricePerPage)}
                  <span className="text-xs font-normal" style={{ color: 'var(--muted)' }}>
                    /pg
                  </span>
                </p>
              </div>
              <div>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  Colour
                </p>
                <p className="font-mono text-lg font-bold tabular-nums" style={{ color: 'var(--primary)' }}>
                  {formatINR(shop.colorPricePerPage)}
                  <span className="text-xs font-normal" style={{ color: 'var(--muted)' }}>
                    /pg
                  </span>
                </p>
              </div>
              {shop.doubleSideDiscountPercent > 0 && (
                <div>
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    Double-Side
                  </p>
                  <p className="font-mono text-sm font-bold" style={{ color: 'var(--success)' }}>
                    {shop.doubleSideDiscountPercent}% off
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>

        {!shop.acceptingOrders && (
          <div
            className="mt-5 flex items-start gap-3 rounded-2xl border p-4"
            style={{
              borderColor: 'color-mix(in srgb, var(--warning) 45%, transparent)',
              backgroundColor: 'color-mix(in srgb, var(--warning) 10%, transparent)',
            }}
          >
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" style={{ color: 'var(--warning)' }} />
            <div>
              <p className="text-sm font-bold">Shop is currently offline</p>
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                {shop.name} has paused new QUICK uploads temporarily. Please check with the counter.
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: Drag-and-drop Upload & Settings */}
          <div className="space-y-6 lg:col-span-7">
            <section className="card p-5 sm:p-6">
              <h2 className="text-base font-bold">1. Upload your PDF</h2>
              <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                Drag and drop or tap to select a PDF (max 20 MB). Validated by PDF structure.
              </p>

              <label
                htmlFor="pdf-file-input"
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const dropped = e.dataTransfer.files?.[0] ?? null;
                  handleFileChange(dropped);
                }}
                className="mt-4 flex min-h-[140px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-colors"
                style={{
                  backgroundColor: isDragging
                    ? 'color-mix(in srgb, var(--primary) 8%, var(--elevated))'
                    : 'var(--elevated)',
                  borderColor: isDragging ? 'var(--primary)' : 'var(--border)',
                }}
              >
                <FileUp className="h-8 w-8" style={{ color: 'var(--primary)' }} />
                <span className="mt-2.5 text-sm font-semibold">
                  {inspectingPdf ? 'Checking PDF & counting pages...' : 'Drop PDF here or tap to browse'}
                </span>
                <span className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                  Only unencrypted .pdf documents up to 20 MB
                </span>
                <input
                  id="pdf-file-input"
                  type="file"
                  accept=".pdf,application/pdf"
                  className="sr-only"
                  onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                />
              </label>

              {inspectingPdf && (
                <div className="mt-3 overflow-hidden rounded-full h-2" style={{ backgroundColor: 'var(--elevated)' }}>
                  <div
                    className="h-full transition-all duration-150"
                    style={{ width: `${inspectProgress}%`, backgroundColor: 'var(--primary)' }}
                  />
                </div>
              )}

              {/* File Preview Chip */}
              {selectedFile && pdfPageCount && !pdfError && (
                <div
                  className="mt-4 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
                  style={{
                    backgroundColor: 'var(--elevated)',
                    borderColor: 'var(--border)',
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="h-5 w-5 shrink-0" style={{ color: 'var(--primary)' }} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{selectedFile.name}</p>
                      <p className="font-mono text-xs" style={{ color: 'var(--muted)' }}>
                        {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB · {pdfPageCount} page
                        {pdfPageCount === 1 ? '' : 's'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Remove PDF"
                    onClick={() => handleFileChange(null)}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg cursor-pointer shrink-0"
                    style={{ color: 'var(--muted)' }}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              {pdfError && (
                <div
                  className="mt-3 flex items-start gap-2 rounded-xl border p-3 text-xs font-medium"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)',
                    backgroundColor: 'color-mix(in srgb, var(--danger) 10%, transparent)',
                    color: 'var(--danger)',
                  }}
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{pdfError}</span>
                </div>
              )}
            </section>

            {/* 2. Print Settings */}
            <section className="card p-5 sm:p-6 space-y-5">
              <h2 className="text-base font-bold">2. Print settings</h2>

              {/* B&W vs Colour Segmented Control */}
              <div>
                <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  Colour Mode
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl p-1" style={{ backgroundColor: 'var(--elevated)' }}>
                  <button
                    type="button"
                    onClick={() => setColorMode('bw')}
                    className="min-h-[46px] rounded-lg px-3 text-sm font-semibold transition-colors cursor-pointer"
                    style={{
                      backgroundColor: colorMode === 'bw' ? 'var(--surface)' : 'transparent',
                      color: colorMode === 'bw' ? 'var(--text)' : 'var(--muted)',
                      border: colorMode === 'bw' ? '1px solid var(--border)' : '1px solid transparent',
                    }}
                  >
                    B&amp;W ({formatINR(shop.bwPricePerPage)}/pg)
                  </button>
                  <button
                    type="button"
                    onClick={() => setColorMode('color')}
                    className="min-h-[46px] rounded-lg px-3 text-sm font-semibold transition-colors cursor-pointer"
                    style={{
                      backgroundColor: colorMode === 'color' ? 'var(--primary)' : 'transparent',
                      color: colorMode === 'color' ? '#FFFFFF' : 'var(--muted)',
                    }}
                  >
                    Colour ({formatINR(shop.colorPricePerPage)}/pg)
                  </button>
                </div>
              </div>

              {/* Single vs Double-sided */}
              <div>
                <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  Sides
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl p-1" style={{ backgroundColor: 'var(--elevated)' }}>
                  <button
                    type="button"
                    onClick={() => setSides('single')}
                    className="min-h-[46px] rounded-lg px-3 text-sm font-semibold transition-colors cursor-pointer"
                    style={{
                      backgroundColor: sides === 'single' ? 'var(--surface)' : 'transparent',
                      color: sides === 'single' ? 'var(--text)' : 'var(--muted)',
                      border: sides === 'single' ? '1px solid var(--border)' : '1px solid transparent',
                    }}
                  >
                    Single-sided
                  </button>
                  <button
                    type="button"
                    onClick={() => setSides('double')}
                    className="min-h-[46px] rounded-lg px-3 text-sm font-semibold transition-colors cursor-pointer"
                    style={{
                      backgroundColor: sides === 'double' ? 'var(--surface)' : 'transparent',
                      color: sides === 'double' ? 'var(--text)' : 'var(--muted)',
                      border: sides === 'double' ? '1px solid var(--border)' : '1px solid transparent',
                    }}
                  >
                    Double-sided{shop.doubleSideDiscountPercent > 0 ? ` (-${shop.doubleSideDiscountPercent}%)` : ''}
                  </button>
                </div>
              </div>

              {/* Page Range */}
              <div>
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Page Range
                  </p>
                  {pdfPageCount && (
                    <span className="font-mono text-xs" style={{ color: 'var(--muted)' }}>
                      {pdfPageCount} total pages
                    </span>
                  )}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl p-1" style={{ backgroundColor: 'var(--elevated)' }}>
                  <button
                    type="button"
                    onClick={() => setRangeMode('all')}
                    className="min-h-[42px] rounded-lg text-sm font-semibold transition-colors cursor-pointer"
                    style={{
                      backgroundColor: rangeMode === 'all' ? 'var(--surface)' : 'transparent',
                      color: rangeMode === 'all' ? 'var(--text)' : 'var(--muted)',
                    }}
                  >
                    All Pages
                  </button>
                  <button
                    type="button"
                    onClick={() => setRangeMode('custom')}
                    className="min-h-[42px] rounded-lg text-sm font-semibold transition-colors cursor-pointer"
                    style={{
                      backgroundColor: rangeMode === 'custom' ? 'var(--surface)' : 'transparent',
                      color: rangeMode === 'custom' ? 'var(--text)' : 'var(--muted)',
                    }}
                  >
                    Custom Range
                  </button>
                </div>

                {rangeMode === 'custom' && (
                  <div className="mt-3">
                    <input
                      type="text"
                      value={customRange}
                      onChange={(e) => setCustomRange(e.target.value)}
                      placeholder="e.g. 1-3, 5"
                      className="input font-mono"
                    />
                    {rangeEvaluation && !rangeEvaluation.valid && (
                      <p className="mt-1.5 text-xs font-medium" style={{ color: 'var(--danger)' }}>
                        {rangeEvaluation.error}
                      </p>
                    )}
                    {rangeEvaluation && rangeEvaluation.valid && (
                      <p className="mt-1.5 text-xs" style={{ color: 'var(--muted)' }}>
                        {rangeEvaluation.pages.length} page{rangeEvaluation.pages.length === 1 ? '' : 's'} selected
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Copies Stepper */}
              <div className="flex items-center justify-between pt-1">
                <div>
                  <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Copies
                  </p>
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    1 to 100 copies
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Decrease copies"
                    onClick={() => setCopies((c) => Math.max(1, c - 1))}
                    className="btn btn-secondary h-11 w-11 p-0"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <input
                    type="number"
                    aria-label="Copies count"
                    min={1}
                    max={100}
                    value={copies}
                    onChange={(e) => setCopies(Math.max(1, Math.min(100, Math.floor(Number(e.target.value) || 1))))}
                    className="input h-11 w-16 text-center font-mono font-bold tabular-nums"
                  />
                  <button
                    type="button"
                    aria-label="Increase copies"
                    onClick={() => setCopies((c) => Math.min(100, c + 1))}
                    className="btn btn-secondary h-11 w-11 p-0"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </section>
          </div>

          {/* Right Column: Customer Info & Live INR Summary */}
          <div className="space-y-6 lg:col-span-5">
            <section className="card p-5 sm:p-6 space-y-4">
              <h2 className="text-base font-bold">3. Contact &amp; counter payment</h2>
              <div>
                <label htmlFor="customer-name" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  Your Name *
                </label>
                <input
                  id="customer-name"
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g. Aarav Sharma"
                  className="input mt-1.5"
                />
              </div>

              <div>
                <label htmlFor="customer-phone" className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  10-Digit Mobile Number *
                </label>
                <input
                  id="customer-phone"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  required
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="9876543210"
                  className="input mt-1.5 font-mono"
                />
              </div>

              <div>
                <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                  Pay at Counter via
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl p-1" style={{ backgroundColor: 'var(--elevated)' }}>
                  {(['Cash', 'UPI'] as const).map((method) => (
                    <button
                      key={method}
                      type="button"
                      onClick={() => setPaymentPreference(method)}
                      className="min-h-[42px] rounded-lg text-sm font-semibold transition-colors cursor-pointer"
                      style={{
                        backgroundColor: paymentPreference === method ? 'var(--surface)' : 'transparent',
                        color: paymentPreference === method ? 'var(--text)' : 'var(--muted)',
                      }}
                    >
                      {method}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Live Price Card */}
            <section className="card p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold" style={{ color: 'var(--muted)' }}>
                  Estimated Total
                </span>
                <span className="font-mono text-2xl font-extrabold tabular-nums">
                  {formatINR(livePrice)}
                </span>
              </div>

              <div className="mt-4 space-y-1.5 border-t pt-3 text-xs" style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
                <div className="flex justify-between">
                  <span>Selected pages</span>
                  <span className="font-mono tabular-nums">
                    {rangeEvaluation?.valid ? `${rangeEvaluation.pages.length} pages` : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Copies &times; Rate</span>
                  <span className="font-mono tabular-nums">
                    {copies} &times; {formatINR(colorMode === 'color' ? shop.colorPricePerPage : shop.bwPricePerPage)}
                  </span>
                </div>
                {sides === 'double' && shop.doubleSideDiscountPercent > 0 && (
                  <div className="flex justify-between" style={{ color: 'var(--success)' }}>
                    <span>Double-side discount</span>
                    <span className="font-mono">-{shop.doubleSideDiscountPercent}%</span>
                  </div>
                )}
              </div>

              {submitError && (
                <div
                  className="mt-4 flex items-start gap-2 rounded-xl border p-3 text-xs font-medium"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)',
                    backgroundColor: 'color-mix(in srgb, var(--danger) 10%, transparent)',
                    color: 'var(--danger)',
                  }}
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || inspectingPdf || !selectedFile || !rangeEvaluation?.valid || !shop.acceptingOrders}
                className="btn btn-primary mt-5 hidden w-full lg:inline-flex"
              >
                <Printer className="h-4 w-4" />
                {submitting ? 'Submitting...' : `Submit Print Job · ${formatINR(livePrice)}`}
              </button>

              <div className="mt-4 flex items-start gap-2 text-xs" style={{ color: 'var(--muted)' }}>
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--success)' }} />
                <span>
                  QUICK Privacy: Your PDF is stored privately only for {shop.name} and auto-deletes after pickup or
                  24h.
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2 text-xs" style={{ color: 'var(--muted)' }}>
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>Pay Cash or UPI directly at the counter.</span>
              </div>
            </section>
          </div>

          {/* Sticky Bottom Mobile CTA Bar */}
          <div
            className="fixed bottom-0 left-0 right-0 z-30 border-t px-4 py-3 backdrop-blur-md lg:hidden"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--surface) 92%, transparent)',
              borderColor: 'var(--border)',
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-medium" style={{ color: 'var(--muted)' }}>
                  Estimated INR
                </p>
                <p className="font-mono text-lg font-extrabold tabular-nums">{formatINR(livePrice)}</p>
              </div>
              <button
                type="submit"
                disabled={submitting || inspectingPdf || !selectedFile || !rangeEvaluation?.valid || !shop.acceptingOrders}
                className="btn btn-primary flex-1"
              >
                <Printer className="h-4 w-4" />
                {submitting ? 'Submitting...' : 'Submit Print Job'}
              </button>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
