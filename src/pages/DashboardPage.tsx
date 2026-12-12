import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  History,
  IndianRupee,
  ListOrdered,
  LogOut,
  Pencil,
  Printer,
  QrCode,
  RotateCcw,
  Search,
  Settings,
  Sliders,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import {
  calculatePrintPrice,
  canEditOrder,
  canPrintOrder,
  formatINR,
  parsePageRange,
  type ColorMode,
  type OrderStatus,
  type PaymentMethod,
  type PrintSides,
} from '../../shared/printLogic';
import { QuickLogo } from '../components/QuickLogo';
import { ThemeToggle, type ThemeMode } from '../components/ThemeToggle';
import { api, getMemoryAuthToken } from '../lib/api';
import type { QrUrlMeta, ShopOrder, ShopProfile, ShopkeeperUser } from '../types';

interface DashboardPageProps {
  user: ShopkeeperUser;
  shop: ShopProfile;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onShopUpdated: (shop: ShopProfile) => void;
  onLogout: () => void;
  onNavigate: (path: string) => void;
}

type DashboardTab = 'queue' | 'pricing' | 'qr' | 'settings';
type FilterScope = 'All' | 'Pending' | 'Approved' | 'Printed' | 'Collected';

function playNewOrderChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.1, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // ignore audio block
  }
}

function getStatusBadgeStyle(status: OrderStatus): { bg: string; color: string; icon: React.ReactNode } {
  switch (status) {
    case 'Pending':
      return {
        bg: 'color-mix(in srgb, var(--warning) 15%, transparent)',
        color: 'var(--warning)',
        icon: <Clock className="h-3.5 w-3.5" />,
      };
    case 'Approved':
      return {
        bg: 'color-mix(in srgb, var(--primary) 15%, transparent)',
        color: 'var(--primary)',
        icon: <Check className="h-3.5 w-3.5" />,
      };
    case 'Printed':
      return {
        bg: 'color-mix(in srgb, var(--success) 15%, transparent)',
        color: 'var(--success)',
        icon: <Printer className="h-3.5 w-3.5" />,
      };
    case 'Collected':
      return {
        bg: 'var(--elevated)',
        color: 'var(--muted)',
        icon: <CheckCircle2 className="h-3.5 w-3.5" />,
      };
    case 'Rejected':
    case 'Cancelled':
      return {
        bg: 'color-mix(in srgb, var(--danger) 14%, transparent)',
        color: 'var(--danger)',
        icon: <XCircle className="h-3.5 w-3.5" />,
      };
  }
}

export function DashboardPage({
  user,
  shop,
  theme,
  onToggleTheme,
  onShopUpdated,
  onLogout,
  onNavigate,
}: DashboardPageProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>('queue');
  const [orders, setOrders] = useState<ShopOrder[]>([]);
  const [stats, setStats] = useState({
    pending: 0,
    ready: 0,
    printedToday: 0,
    todaysEarningsInr: 0,
    pendingCollectionInr: 0,
  });
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 1 });
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [socketConnected, setSocketConnected] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterScope>('All');
  const [page, setPage] = useState(1);
  const [highlightedOrderIds, setHighlightedOrderIds] = useState<Record<number, boolean>>({});
  const [expandedAuditIds, setExpandedAuditIds] = useState<Record<number, boolean>>({});

  const [toast, setToast] = useState<{ type: 'error' | 'success'; message: string } | null>(null);
  const [togglingOnline, setTogglingOnline] = useState(false);

  // Edit modal + PDF preview state
  const [editingOrder, setEditingOrder] = useState<ShopOrder | null>(null);
  const [editColor, setEditColor] = useState<ColorMode>('bw');
  const [editSides, setEditSides] = useState<PrintSides>('single');
  const [editRange, setEditRange] = useState('all');
  const [editCopies, setEditCopies] = useState(1);
  const [editNote, setEditNote] = useState('');
  const [editPreviewUrl, setEditPreviewUrl] = useState<string | null>(null);
  const [loadingEditPreview, setLoadingEditPreview] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  // Reject / Reprint / Collect confirm modals
  const [rejectingOrder, setRejectingOrder] = useState<ShopOrder | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [savingReject, setSavingReject] = useState(false);

  const [reprintCandidate, setReprintCandidate] = useState<ShopOrder | null>(null);
  const [reprinting, setReprinting] = useState(false);

  const [completingOrder, setCompletingOrder] = useState<ShopOrder | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [savingComplete, setSavingComplete] = useState(false);

  // Print Workspace modal
  const [printPreviewOrder, setPrintPreviewOrder] = useState<ShopOrder | null>(null);
  const [printPdfBlobUrl, setPrintPdfBlobUrl] = useState<string | null>(null);
  const [loadingPrintPdf, setLoadingPrintPdf] = useState(false);
  const printIframeRef = useRef<HTMLIFrameElement | null>(null);

  // QR Poster state
  const [qrMeta, setQrMeta] = useState<QrUrlMeta | null>(null);
  const [qrPngUrl, setQrPngUrl] = useState<string | null>(null);
  const [qrSvgUrl, setQrSvgUrl] = useState<string | null>(null);
  const [posterPdfUrl, setPosterPdfUrl] = useState<string | null>(null);
  const [posterSize, setPosterSize] = useState<'a4' | 'a5'>('a4');

  // Pricing + Shop Settings forms
  const [pricingForm, setPricingForm] = useState({
    bw_price_per_page: String(shop.bw_price_per_page),
    color_price_per_page: String(shop.color_price_per_page),
    double_side_discount_percent: String(shop.double_side_discount_percent),
  });
  const [settingsForm, setSettingsForm] = useState({
    name: shop.name,
    address: shop.address,
    phone: shop.phone,
    retention_hours: String(shop.retention_hours),
  });
  const [savingSettings, setSavingSettings] = useState(false);

  const showToast = useCallback((type: 'error' | 'success', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4500);
  }, []);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await api.listOrders({
        status: statusFilter,
        search: searchQuery,
        page,
        limit: 25,
      });
      setOrders(res.orders);
      setStats(res.stats);
      setPagination(res.pagination);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to load queue.');
    } finally {
      setLoadingOrders(false);
    }
  }, [statusFilter, searchQuery, page, showToast]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (printPreviewOrder) setPrintPreviewOrder(null);
      else if (editingOrder) setEditingOrder(null);
      else if (rejectingOrder) setRejectingOrder(null);
      else if (reprintCandidate) setReprintCandidate(null);
      else if (completingOrder) setCompletingOrder(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [printPreviewOrder, editingOrder, rejectingOrder, reprintCandidate, completingOrder]);

  useEffect(() => {
    let pollTimer: number | null = null;
    const startPolling = () => {
      setSocketConnected(false);
      if (pollTimer === null) {
        pollTimer = window.setInterval(fetchOrders, 10000);
      }
    };
    const stopPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const socket = io('/quick', { path: '/socket.io', transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      setSocketConnected(true);
      stopPolling();
      socket.emit('join:shop', { authToken: getMemoryAuthToken() });
      fetchOrders();
    });
    socket.on('order:created', (payload: { orderId?: number }) => {
      playNewOrderChime();
      if (payload?.orderId) {
        setHighlightedOrderIds((prev) => ({ ...prev, [payload.orderId!]: true }));
        window.setTimeout(() => {
          setHighlightedOrderIds((prev) => {
            const copy = { ...prev };
            delete copy[payload.orderId!];
            return copy;
          });
        }, 4000);
      }
      fetchOrders();
    });
    socket.on('shop:orders_updated', () => {
      fetchOrders();
    });
    socket.on('shop:updated', (updatedShop: ShopProfile) => {
      onShopUpdated(updatedShop);
    });
    socket.on('disconnect', startPolling);
    socket.on('connect_error', startPolling);

    return () => {
      stopPolling();
      socket.disconnect();
    };
  }, [fetchOrders, onShopUpdated]);

  // Load QR meta, PNG, SVG, and Poster PDF when viewing QR Poster tab
  useEffect(() => {
    if (activeTab !== 'qr') return;
    let active = true;
    const toRevoke: string[] = [];

    api.fetchQrMeta().then((meta) => {
      if (active) setQrMeta(meta);
    }).catch(() => {});

    api.fetchQrBlobUrl('png').then((url) => {
      if (!active) { URL.revokeObjectURL(url); return; }
      toRevoke.push(url);
      setQrPngUrl(url);
    }).catch(() => {});

    api.fetchQrBlobUrl('svg').then((url) => {
      if (!active) { URL.revokeObjectURL(url); return; }
      toRevoke.push(url);
      setQrSvgUrl(url);
    }).catch(() => {});

    api.fetchPosterPdfBlobUrl(posterSize).then((url) => {
      if (!active) { URL.revokeObjectURL(url); return; }
      toRevoke.push(url);
      setPosterPdfUrl(url);
    }).catch(() => {});

    return () => {
      active = false;
      toRevoke.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [activeTab, posterSize, shop.bw_price_per_page, shop.color_price_per_page, shop.name, shop.phone]);

  useEffect(() => {
    return () => {
      if (printPdfBlobUrl) URL.revokeObjectURL(printPdfBlobUrl);
    };
  }, [printPdfBlobUrl]);

  const editRangeEval = useMemo(() => {
    if (!editingOrder) return null;
    return parsePageRange(editRange, editingOrder.totalPdfPages);
  }, [editingOrder, editRange]);

  useEffect(() => {
    if (!editingOrder || !editingOrder.hasFile || !editRangeEval?.valid) return;
    let cancelled = false;
    let createdUrl: string | null = null;
    const timer = window.setTimeout(async () => {
      setLoadingEditPreview(true);
      try {
        const url = await api.fetchPreviewPdfBlobUrl(editingOrder.id, editRange);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setEditPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      } catch {
        // ignore transient preview failures
      } finally {
        if (!cancelled) setLoadingEditPreview(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [editingOrder, editRange, editRangeEval?.valid]);

  const editPreviewPrice = useMemo(() => {
    if (!editRangeEval?.valid) return 0;
    return calculatePrintPrice({
      selectedPageCount: editRangeEval.pages.length,
      copies: editCopies,
      colorMode: editColor,
      sides: editSides,
      bwPricePerPage: shop.bw_price_per_page,
      colorPricePerPage: shop.color_price_per_page,
      doubleSideDiscountPercent: shop.double_side_discount_percent,
    });
  }, [editRangeEval, editCopies, editColor, editSides, shop]);

  const handleToggleAcceptingOrders = async () => {
    setTogglingOnline(true);
    try {
      const next = !shop.accepting_orders;
      const res = await api.updateShop({ accepting_orders: next ? 1 : 0 });
      onShopUpdated(res.shop);
      showToast('success', next ? 'Shop is now accepting new QUICK orders.' : 'Shop paused — new uploads disabled.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to toggle shop status.');
    } finally {
      setTogglingOnline(false);
    }
  };

  const openEditModal = (order: ShopOrder) => {
    setEditingOrder(order);
    setEditColor(order.colorMode);
    setEditSides(order.sides);
    setEditRange(order.pageRange);
    setEditCopies(order.copies);
    setEditNote('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder || !editRangeEval?.valid) return;
    setSavingEdit(true);
    try {
      await api.editOrder(editingOrder.id, {
        colorMode: editColor,
        sides: editSides,
        pageRange: editRange,
        copies: editCopies,
        note: editNote,
      });
      setEditingOrder(null);
      showToast('success', `Updated ${editingOrder.orderNumber} (${formatINR(editPreviewPrice)}).`);
      await fetchOrders();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to update order.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleApprove = async (order: ShopOrder) => {
    try {
      await api.approveOrder(order.id);
      showToast('success', `Approved ${order.orderNumber} and notified customer.`);
      await fetchOrders();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not approve order.');
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingOrder) return;
    setSavingReject(true);
    try {
      await api.rejectOrder(rejectingOrder.id, rejectReason);
      showToast('success', `Rejected ${rejectingOrder.orderNumber} and deleted PDF.`);
      setRejectingOrder(null);
      setRejectReason('');
      await fetchOrders();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not reject order.');
    } finally {
      setSavingReject(false);
    }
  };

  const openPrintWorkspace = async (order: ShopOrder) => {
    setPrintPreviewOrder(order);
    setLoadingPrintPdf(true);
    if (printPdfBlobUrl) {
      URL.revokeObjectURL(printPdfBlobUrl);
      setPrintPdfBlobUrl(null);
    }
    try {
      const url = await api.fetchTrimmedPdfBlobUrl(order.id);
      setPrintPdfBlobUrl(url);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to load trimmed PDF.');
    } finally {
      setLoadingPrintPdf(false);
    }
  };

  const handlePrint = async (order: ShopOrder) => {
    try {
      const { order: printedOrder } = await api.printOrder(order.id);
      await fetchOrders();
      await openPrintWorkspace(printedOrder);
      showToast('success', `Printed ${printedOrder.orderNumber}. Customer alerted for pickup.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not print order.');
    }
  };

  const handleConfirmReprint = async () => {
    if (!reprintCandidate) return;
    setReprinting(true);
    try {
      const { order: reprinted } = await api.reprintOrder(reprintCandidate.id);
      setReprintCandidate(null);
      await fetchOrders();
      await openPrintWorkspace(reprinted);
      showToast('success', `Reprint #${reprinted.printCount} opened for ${reprinted.orderNumber}.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not reprint order.');
    } finally {
      setReprinting(false);
    }
  };

  const handleConfirmCollect = async () => {
    if (!completingOrder) return;
    setSavingComplete(true);
    try {
      await api.markOrderCollected(completingOrder.id, paymentMethod);
      showToast('success', `Payment confirmed (${formatINR(completingOrder.totalPriceInr)} via ${paymentMethod}). PDF deleted.`);
      setCompletingOrder(null);
      await fetchOrders();
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not mark collected.');
    } finally {
      setSavingComplete(false);
    }
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await api.updateShop({
        bw_price_per_page: Number(pricingForm.bw_price_per_page),
        color_price_per_page: Number(pricingForm.color_price_per_page),
        double_side_discount_percent: Number(pricingForm.double_side_discount_percent),
      });
      onShopUpdated(res.shop);
      showToast('success', 'Pricing rates saved.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not save pricing.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await api.updateShop({
        name: settingsForm.name,
        address: settingsForm.address,
        phone: settingsForm.phone,
        retention_hours: Number(settingsForm.retention_hours),
      });
      onShopUpdated(res.shop);
      showToast('success', 'Shop profile updated.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const navItems: Array<{ id: DashboardTab; label: string; icon: React.ReactNode }> = [
    { id: 'queue', label: 'Queue', icon: <ListOrdered className="h-4 w-4 shrink-0" /> },
    { id: 'pricing', label: 'Pricing', icon: <Sliders className="h-4 w-4 shrink-0" /> },
    { id: 'qr', label: 'QR Poster', icon: <QrCode className="h-4 w-4 shrink-0" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4 shrink-0" /> },
  ];

  return (
    <div className="min-h-screen pb-20 lg:flex lg:pb-0" style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}>
      {/* Desktop Left Sidebar */}
      <aside
        className="no-print hidden border-r lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:justify-between"
        style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="p-5">
          <QuickLogo showTagline onClick={() => onNavigate('/')} />

          <div
            className="mt-5 rounded-xl border p-3"
            style={{ backgroundColor: 'var(--elevated)', borderColor: 'var(--border)' }}
          >
            <p className="truncate text-sm font-bold">{shop.name}</p>
            <p className="font-mono text-xs" style={{ color: 'var(--muted)' }}>
              {shop.code} · {user.name}
            </p>
          </div>

          <nav className="mt-6 space-y-1">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-semibold transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--primary-dark)' : 'transparent',
                    color: active ? '#FFFFFF' : 'var(--muted)',
                  }}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t p-5 space-y-2.5" style={{ borderColor: 'var(--border)' }}>
          <button
            type="button"
            onClick={() => onNavigate(`/s/${shop.code}`)}
            className="btn btn-secondary w-full justify-between text-xs"
          >
            <span>Open /s/{shop.code}</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="btn btn-secondary w-full justify-start text-xs"
            style={{ color: 'var(--danger)' }}
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="min-w-0 flex-1">
        {/* Top Bar */}
        <header
          className="no-print sticky top-0 z-30 border-b backdrop-blur-md"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--surface) 88%, transparent)',
            borderColor: 'var(--border)',
          }}
        >
          <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-6">
            <div className="flex items-center gap-3 min-w-0">
              <div className="lg:hidden">
                <QuickLogo onClick={() => onNavigate('/')} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold sm:text-base">{shop.name}</p>
                <p className="font-mono text-xs" style={{ color: 'var(--muted)' }}>
                  {shop.code}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={togglingOnline}
                onClick={handleToggleAcceptingOrders}
                aria-pressed={Boolean(shop.accepting_orders)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer"
                style={{
                  backgroundColor: shop.accepting_orders
                    ? 'color-mix(in srgb, var(--success) 12%, var(--surface))'
                    : 'color-mix(in srgb, var(--warning) 12%, var(--surface))',
                  borderColor: shop.accepting_orders ? 'var(--success)' : 'var(--warning)',
                  color: shop.accepting_orders ? 'var(--success)' : 'var(--warning)',
                }}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: shop.accepting_orders ? 'var(--success)' : 'var(--warning)' }}
                  aria-hidden="true"
                />
                <span>{shop.accepting_orders ? 'Accepting orders' : 'Paused'}</span>
              </button>

              <ThemeToggle theme={theme} onToggle={onToggleTheme} />

              <button
                type="button"
                onClick={onLogout}
                aria-label="Log out"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border lg:hidden cursor-pointer"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--danger)' }}
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-[1200px] px-4 py-6 md:px-6 space-y-6">
          {!socketConnected && (
            <div
              className="no-print flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-semibold"
              style={{
                borderColor: 'color-mix(in srgb, var(--warning) 50%, transparent)',
                backgroundColor: 'color-mix(in srgb, var(--warning) 12%, transparent)',
                color: 'var(--warning)',
              }}
            >
              <WifiOff className="h-4 w-4 shrink-0" />
              <span>Connection lost — reconnecting to live queue (polling every 10s)...</span>
            </div>
          )}

          {activeTab === 'queue' && (
            <>
              {/* 4 Stat Cards (2x2 on mobile/tablet, 4-col on desktop) */}
              <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('Pending');
                    setPage(1);
                  }}
                  className="card p-4 text-left transition-colors hover:border-[var(--primary)] cursor-pointer sm:p-5"
                >
                  <div className="flex items-center justify-between text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    <span>Pending</span>
                    <Clock className="h-4 w-4" style={{ color: 'var(--warning)' }} />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums">{stats.pending}</p>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                    Awaiting review
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('Printed');
                    setPage(1);
                  }}
                  className="card p-4 text-left transition-colors hover:border-[var(--primary)] cursor-pointer sm:p-5"
                >
                  <div className="flex items-center justify-between text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    <span>Ready for pickup</span>
                    <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--success)' }} />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums">{stats.ready}</p>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                    Printed, not collected
                  </p>
                </button>

                <div className="card p-4 sm:p-5">
                  <div className="flex items-center justify-between text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    <span>Printed Today</span>
                    <Printer className="h-4 w-4" style={{ color: 'var(--primary)' }} />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums">{stats.printedToday}</p>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                    Jobs printed today
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('Collected');
                    setPage(1);
                  }}
                  className="card p-4 text-left transition-colors hover:border-[var(--primary)] cursor-pointer sm:p-5"
                >
                  <div className="flex items-center justify-between text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    <span>Today&apos;s Earnings</span>
                    <IndianRupee className="h-4 w-4" style={{ color: 'var(--success)' }} />
                  </div>
                  <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums">
                    {formatINR(stats.todaysEarningsInr)}
                  </p>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>
                    Collected today
                  </p>
                  <p className="mt-0.5 font-mono text-[11px]" style={{ color: 'var(--warning)' }}>
                    {formatINR(stats.pendingCollectionInr)} pending collection
                  </p>
                </button>
              </section>

              {/* Filter Tabs & Search Input (icon at left 14px, input padding-left 40px) */}
              <section className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="flex flex-wrap items-center gap-1 rounded-xl p-1" style={{ backgroundColor: 'var(--elevated)' }}>
                  {(['All', 'Pending', 'Approved', 'Printed', 'Collected'] as FilterScope[]).map((tab) => {
                    const active = statusFilter === tab;
                    return (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => {
                          setStatusFilter(tab);
                          setPage(1);
                        }}
                        className="min-h-[36px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        style={{
                          backgroundColor: active ? 'var(--surface)' : 'transparent',
                          color: active ? 'var(--text)' : 'var(--muted)',
                        }}
                      >
                        {tab}
                      </button>
                    );
                  })}
                </div>

                <div className="relative md:w-72">
                  <Search
                    className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2"
                    style={{ left: '14px', color: 'var(--muted)' }}
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    aria-label="Search by token, name or phone"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search #A101, name or phone"
                    style={{ paddingLeft: '40px' }}
                    className="input"
                  />
                </div>
              </section>

              {/* Live Queue Cards */}
              {loadingOrders ? (
                <div className="space-y-4">
                  <div className="h-36 animate-pulse rounded-2xl" style={{ backgroundColor: 'var(--elevated)' }} />
                  <div className="h-36 animate-pulse rounded-2xl" style={{ backgroundColor: 'var(--elevated)' }} />
                </div>
              ) : orders.length === 0 ? (
                <div className="card p-10 text-center">
                  <FileText className="mx-auto h-10 w-10" style={{ color: 'var(--muted)' }} />
                  <h2 className="mt-3 text-base font-bold">No orders in this queue view</h2>
                  <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
                    Customers scan your QR code or visit{' '}
                    <button
                      type="button"
                      onClick={() => onNavigate(`/s/${shop.code}`)}
                      className="font-semibold underline cursor-pointer"
                      style={{ color: 'var(--primary)' }}
                    >
                      /s/{shop.code}
                    </button>{' '}
                    to upload a PDF.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {orders.map((order) => {
                    const badge = getStatusBadgeStyle(order.status);
                    const isNew = Boolean(highlightedOrderIds[order.id]);
                    const auditOpen = Boolean(expandedAuditIds[order.id]);
                    return (
                      <article
                        key={order.id}
                        className={`card p-5 ${isNew ? 'animate-new-order' : ''}`}
                      >
                        {/* Header row */}
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="font-mono text-base font-extrabold" style={{ color: 'var(--primary)' }}>
                              {order.orderNumber}
                            </span>
                            <span className="text-sm font-bold">{order.customerName}</span>
                            <span className="font-mono text-xs" style={{ color: 'var(--muted)' }}>
                              {order.customerPhone}
                            </span>
                            <span className="font-mono text-xs" style={{ color: 'var(--muted)' }}>
                              ·{' '}
                              {new Date(order.createdAt + 'Z').toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>

                          <span className="badge" style={{ backgroundColor: badge.bg, color: badge.color }}>
                            {badge.icon}
                            <span>{order.status}</span>
                          </span>
                        </div>

                        {/* Middle Details */}
                        <div
                          className="mt-4 grid grid-cols-1 gap-4 border-t pt-4 md:grid-cols-12 md:items-center"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <div className="space-y-1 md:col-span-8 min-w-0">
                            <p className="truncate text-sm font-semibold">
                              {order.originalFilename}{' '}
                              <span className="font-mono text-xs font-normal" style={{ color: 'var(--muted)' }}>
                                · {order.totalPdfPages}p · {(order.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB
                              </span>
                            </p>
                            <p className="text-xs" style={{ color: 'var(--muted)' }}>
                              <strong style={{ color: 'var(--text)' }}>
                                {order.colorMode === 'color' ? 'Colour' : 'B&W'}
                              </strong>
                              {' · '}
                              <span>{order.sides === 'double' ? 'Double-sided' : 'Single-sided'}</span>
                              {' · '}
                              <span className="font-mono">
                                Range {order.pageRange} ({order.selectedPageCount}p)
                              </span>
                              {' · '}
                              <span className="font-mono">
                                {order.copies} cop{order.copies === 1 ? 'y' : 'ies'}
                              </span>
                              {' · '}
                              <span>Pay: {order.paymentReceivedMethod || order.paymentPreference}</span>
                            </p>
                            {order.shopEdited && order.shopModifiedNote && (
                              <p className="text-xs font-medium" style={{ color: 'var(--warning)' }}>
                                Edited: {order.shopModifiedNote}
                              </p>
                            )}
                            {order.status === 'Collected' && order.closedAt && (
                              <p className="font-mono text-xs" style={{ color: 'var(--muted)' }}>
                                Collected at{' '}
                                {new Date(order.closedAt + 'Z').toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center justify-between md:col-span-4 md:justify-end">
                            <div className="md:text-right">
                              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                                Total ({order.paymentReceivedMethod || order.paymentPreference})
                              </p>
                              <p className="font-mono text-xl font-extrabold tabular-nums">
                                {formatINR(order.totalPriceInr)}
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Actions Bar (strictly by status; full-width stacked on mobile) */}
                        <div
                          className="mt-4 flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAuditIds((prev) => ({ ...prev, [order.id]: !prev[order.id] }))
                            }
                            className="inline-flex min-h-[38px] items-center gap-1.5 text-xs font-semibold cursor-pointer self-start"
                            style={{ color: 'var(--muted)' }}
                          >
                            <History className="h-3.5 w-3.5" />
                            <span>Audit ({order.auditLogs.length})</span>
                            {auditOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                          </button>

                          {order.status !== 'Collected' && (
                            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                              {canEditOrder(order.status) && (
                                <button
                                  type="button"
                                  onClick={() => openEditModal(order)}
                                  className="btn btn-secondary w-full sm:w-auto min-h-[42px] px-4 text-xs"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  Edit
                                </button>
                              )}

                              {order.status === 'Pending' && (
                                <button
                                  type="button"
                                  onClick={() => handleApprove(order)}
                                  className="btn btn-accent w-full sm:w-auto min-h-[42px] px-4 text-xs"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  Approve
                                </button>
                              )}

                              {canPrintOrder(order.status) && (
                                <button
                                  type="button"
                                  onClick={() => handlePrint(order)}
                                  className="btn btn-primary w-full sm:w-auto min-h-[42px] px-4 text-xs"
                                >
                                  <Printer className="h-3.5 w-3.5" />
                                  Print
                                </button>
                              )}

                              {order.status === 'Printed' && (
                                <>
                                  {order.hasFile && (
                                    <button
                                      type="button"
                                      onClick={() => setReprintCandidate(order)}
                                      className="btn btn-secondary w-full sm:w-auto min-h-[42px] px-4 text-xs"
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                      Reprint
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCompletingOrder(order);
                                      setPaymentMethod(order.paymentPreference);
                                    }}
                                    className="btn btn-collect w-full sm:w-auto min-h-[42px] px-4 text-xs"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Mark Collected
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>

                        {auditOpen && (
                          <div className="mt-4 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
                            <ul className="space-y-2">
                              {order.auditLogs.map((log, idx) => (
                                <li key={log.id ?? idx} className="flex flex-wrap justify-between gap-2 text-xs">
                                  <span style={{ color: 'var(--muted)' }}>
                                    <strong className="font-mono" style={{ color: 'var(--text)' }}>
                                      {log.action}
                                    </strong>{' '}
                                    — {log.details} ({log.actorLabel})
                                  </span>
                                  <span className="font-mono" style={{ color: 'var(--muted)' }}>
                                    {new Date(log.createdAt + 'Z').toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </article>
                    );
                  })}

                  {pagination.totalPages > 1 && (
                    <div className="flex items-center justify-between pt-2">
                      <p className="text-xs font-mono" style={{ color: 'var(--muted)' }}>
                        Page {pagination.page} of {pagination.totalPages} ({pagination.total} orders)
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          className="btn btn-secondary min-h-[38px] px-3 text-xs"
                        >
                          <ChevronLeft className="h-4 w-4" />
                          Prev
                        </button>
                        <button
                          type="button"
                          disabled={page >= pagination.totalPages}
                          onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                          className="btn btn-secondary min-h-[38px] px-3 text-xs"
                        >
                          Next
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {activeTab === 'pricing' && (
            <div className="card max-w-xl p-6">
              <h2 className="text-lg font-bold">Pricing Settings</h2>
              <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
                Server-side rates apply immediately to all live INR estimates on QUICK.
              </p>

              <form onSubmit={handleSavePricing} className="mt-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Black &amp; White per page (₹)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    required
                    value={pricingForm.bw_price_per_page}
                    onChange={(e) => setPricingForm({ ...pricingForm, bw_price_per_page: e.target.value })}
                    className="input mt-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Colour per page (₹)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    required
                    value={pricingForm.color_price_per_page}
                    onChange={(e) => setPricingForm({ ...pricingForm, color_price_per_page: e.target.value })}
                    className="input mt-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Double-Side Discount (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="80"
                    step="1"
                    required
                    value={pricingForm.double_side_discount_percent}
                    onChange={(e) => setPricingForm({ ...pricingForm, double_side_discount_percent: e.target.value })}
                    className="input mt-1.5 font-mono"
                  />
                </div>

                <button type="submit" disabled={savingSettings} className="btn btn-primary">
                  {savingSettings ? 'Saving...' : 'Save Pricing'}
                </button>
              </form>
            </div>
          )}

          {activeTab === 'qr' && (
            <div className="space-y-5">
              {/* Temporary URL Warning Banner */}
              {qrMeta?.isTemporary && (
                <div
                  className="no-print flex items-start gap-3 rounded-2xl border p-4"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--warning) 55%, transparent)',
                    backgroundColor: 'color-mix(in srgb, var(--warning) 12%, var(--surface))',
                  }}
                >
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" style={{ color: 'var(--warning)' }} />
                  <div>
                    <p className="text-sm font-bold">
                      This is a temporary test link. Do not print posters until you set your final domain.
                    </p>
                    <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                      Configure <span className="font-mono font-semibold">PUBLIC_BASE_URL</span> in your server
                      environment (for example <span className="font-mono">https://quick.in</span>) to enable poster
                      printing.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
                {/* LEFT: Theme-independent Print-Friendly A4/A5 Poster Preview */}
                <div className="lg:col-span-7 flex justify-center">
                  <div
                    id="quick-printable-poster"
                    data-poster-size={posterSize}
                    className="w-full rounded-2xl border border-slate-200 bg-white p-5 text-center text-slate-900 shadow-sm sm:p-8"
                    style={{
                      maxWidth: posterSize === 'a5' ? '440px' : '580px',
                    }}
                  >
                    <div>
                      <p className="text-xs font-extrabold uppercase tracking-widest text-[#0B6FC2]">
                        SCAN. UPLOAD. COLLECT.
                      </p>
                      <p className="mt-0.5 text-[11px] font-semibold text-slate-500">Powered by QUICK</p>

                      <h2 className="mt-4 text-2xl font-extrabold tracking-tight text-[#0B1B3A] sm:text-3xl">
                        {shop.name}
                      </h2>
                      <p className="mt-1 font-mono text-sm font-bold text-slate-600">{shop.code}</p>
                    </div>

                    {/* Large QR (~9cm on A4) with centered bolt option */}
                    <div className="relative mx-auto my-5 aspect-square w-full max-w-[260px] sm:max-w-[320px] rounded-2xl border border-slate-200 bg-white p-2">
                      {qrPngUrl ? (
                        <img
                          src={qrPngUrl}
                          alt={`QUICK QR code for ${shop.name}`}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-xs text-slate-500">
                          Generating QR...
                        </div>
                      )}
                    </div>

                    <p className="break-all font-mono text-sm font-bold text-[#0B6FC2]">
                      {qrMeta?.displayShortUrl || `localhost:3000/s/${shop.code}`}
                    </p>
                    <p className="mt-1.5 text-xs text-slate-600">
                      No phone camera? Open the QUICK website and enter shop code{' '}
                      <span className="font-mono font-bold text-[#0B1B3A]">{shop.code}</span>.
                    </p>

                    {/* 3-step row */}
                    <div className="mt-5 grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-left text-[11px] text-slate-700">
                      <div className="flex items-start gap-1.5">
                        <QrCode className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0B6FC2]" />
                        <span>
                          <strong className="block text-[#0B1B3A]">1. Scan</strong>
                          the QR
                        </span>
                      </div>
                      <div className="flex items-start gap-1.5">
                        <FileUp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0B6FC2]" />
                        <span>
                          <strong className="block text-[#0B1B3A]">2. Upload</strong>
                          your PDF
                        </span>
                      </div>
                      <div className="flex items-start gap-1.5">
                        <Printer className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0B6FC2]" />
                        <span>
                          <strong className="block text-[#0B1B3A]">3. Collect</strong>
                          &amp; pay
                        </span>
                      </div>
                    </div>

                    {/* Price Strip */}
                    <div className="mt-4 border-t border-slate-200 pt-4">
                      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-xs font-bold text-[#0B1B3A] sm:text-sm">
                        <span>B&amp;W Rs {shop.bw_price_per_page}/page</span>
                        <span>·</span>
                        <span>Colour Rs {shop.color_price_per_page}/page</span>
                      </div>
                      <p className="mt-1 text-xs font-semibold text-slate-600">Pay Cash or UPI at counter</p>
                    </div>

                    {shop.phone && (
                      <p className="mt-4 font-mono text-xs text-slate-500">Shop Phone: {shop.phone}</p>
                    )}
                  </div>
                </div>

                {/* RIGHT: Poster Controls, Size Selector, Downloads & Tips */}
                <div className="no-print card p-6 space-y-5 lg:col-span-5">
                  <div>
                    <h3 className="text-lg font-bold">Counter QR Poster Controls</h3>
                    <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
                      Theme-independent light poster formatted for A4 or A5 printing with 12mm margins.
                    </p>
                  </div>

                  {/* Size Selector */}
                  <div>
                    <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                      Poster Paper Size
                    </p>
                    <div
                      className="mt-2 grid grid-cols-2 gap-2 rounded-xl p-1"
                      style={{ backgroundColor: 'var(--elevated)' }}
                    >
                      {(['a4', 'a5'] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setPosterSize(sz)}
                          className="min-h-[40px] rounded-lg text-xs font-bold uppercase cursor-pointer"
                          style={{
                            backgroundColor: posterSize === sz ? 'var(--surface)' : 'transparent',
                            color: posterSize === sz ? 'var(--text)' : 'var(--muted)',
                          }}
                        >
                          {sz.toUpperCase()} Portrait
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Downloads Row (wraps cleanly) */}
                  <div className="flex flex-wrap gap-2.5">
                    {qrPngUrl && (
                      <a
                        href={qrPngUrl}
                        download={`${shop.code}-quick-qr.png`}
                        className="btn btn-primary flex-1 text-xs"
                      >
                        <Download className="h-4 w-4" />
                        Download QR PNG
                      </a>
                    )}
                    {qrSvgUrl && (
                      <a
                        href={qrSvgUrl}
                        download={`${shop.code}-quick-qr.svg`}
                        className="btn btn-secondary flex-1 text-xs"
                      >
                        <Download className="h-4 w-4" />
                        Download SVG
                      </a>
                    )}
                    {posterPdfUrl && (
                      <a
                        href={posterPdfUrl}
                        download={`${shop.code}-quick-poster.pdf`}
                        className="btn btn-secondary w-full text-xs"
                      >
                        <Download className="h-4 w-4" />
                        Download Poster PDF ({posterSize.toUpperCase()})
                      </a>
                    )}
                  </div>

                  {/* Print Poster + Test Customer Link */}
                  <div className="flex flex-wrap gap-2.5 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
                    <button
                      type="button"
                      disabled={Boolean(qrMeta?.isTemporary)}
                      title={
                        qrMeta?.isTemporary
                          ? 'Set a final PUBLIC_BASE_URL domain before printing posters'
                          : 'Print A4/A5 poster'
                      }
                      onClick={() => window.print()}
                      className="btn btn-primary flex-1 text-xs"
                    >
                      <Printer className="h-4 w-4" />
                      Print Poster
                    </button>

                    <a
                      href={qrMeta?.encodedUrl || `/s/${shop.code}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-secondary flex-1 text-xs"
                    >
                      <ExternalLink className="h-4 w-4" />
                      Test Customer Link
                    </a>
                  </div>

                  {/* Exact Encoded URL Line */}
                  <div
                    className="rounded-xl border p-3 text-xs"
                    style={{ backgroundColor: 'var(--elevated)', borderColor: 'var(--border)' }}
                  >
                    <span className="font-semibold" style={{ color: 'var(--muted)' }}>
                      Encoded QR URL:{' '}
                    </span>
                    <span className="break-all font-mono font-semibold" style={{ color: 'var(--primary)' }}>
                      {qrMeta?.encodedUrl || `http://localhost:3000/s/${shop.code}`}
                    </span>
                  </div>

                  {/* Counter Tips */}
                  <div className="border-t pt-4" style={{ borderColor: 'var(--border)' }}>
                    <p className="text-xs font-bold">Counter Placement Tips</p>
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-xs" style={{ color: 'var(--muted)' }}>
                      <li>Paste at eye level beside the print counter</li>
                      <li>Keep the counter well lit so cameras focus fast</li>
                      <li>Test-scan with 2 different phones before laminating</li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="card max-w-xl p-6">
              <h2 className="text-lg font-bold">Shop Profile &amp; Retention</h2>
              <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
                Manage your shop contact info and automatic PDF deletion window.
              </p>

              <form onSubmit={handleSaveSettings} className="mt-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Shop Name
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.name}
                    onChange={(e) => setSettingsForm({ ...settingsForm, name: e.target.value })}
                    className="input mt-1.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Address
                  </label>
                  <input
                    type="text"
                    required
                    value={settingsForm.address}
                    onChange={(e) => setSettingsForm({ ...settingsForm, address: e.target.value })}
                    className="input mt-1.5"
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                      10-Digit Phone
                    </label>
                    <input
                      type="tel"
                      maxLength={10}
                      required
                      value={settingsForm.phone}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })
                      }
                      className="input mt-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                      Auto-Delete Uncollected (hours)
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="168"
                      required
                      value={settingsForm.retention_hours}
                      onChange={(e) => setSettingsForm({ ...settingsForm, retention_hours: e.target.value })}
                      className="input mt-1.5 font-mono"
                    />
                  </div>
                </div>

                <button type="submit" disabled={savingSettings} className="btn btn-primary">
                  {savingSettings ? 'Saving...' : 'Save Settings'}
                </button>
              </form>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Dashboard sections"
        className="no-print fixed bottom-0 left-0 right-0 z-30 grid grid-cols-4 border-t backdrop-blur-md lg:hidden"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--surface) 92%, transparent)',
          borderColor: 'var(--border)',
        }}
      >
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className="flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer"
              style={{ color: active ? 'var(--primary)' : 'var(--muted)' }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Slide-in Toast */}
      {toast && (
        <div
          role="status"
          className="no-print fixed bottom-20 right-4 z-50 flex max-w-sm items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-semibold shadow-lg lg:bottom-6"
          style={{
            backgroundColor: 'var(--surface)',
            borderColor: toast.type === 'error' ? 'var(--danger)' : 'var(--success)',
            color: toast.type === 'error' ? 'var(--danger)' : 'var(--success)',
          }}
        >
          {toast.type === 'error' ? <AlertCircle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
          <span style={{ color: 'var(--text)' }}>{toast.message}</span>
        </div>
      )}

      {/* EDIT ORDER MODAL WITH LAZY PDF PREVIEW + OPTIONAL REJECT */}
      {editingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveEdit}
            className="card grid max-h-[90vh] w-full max-w-4xl grid-cols-1 overflow-hidden md:grid-cols-12"
          >
            <div className="flex flex-col justify-between p-5 sm:p-6 md:col-span-5 overflow-y-auto">
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-bold">Edit {editingOrder.orderNumber}</h3>
                  <button
                    type="button"
                    aria-label="Close modal"
                    onClick={() => setEditingOrder(null)}
                    className="p-1 cursor-pointer"
                    style={{ color: 'var(--muted)' }}
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditColor('bw')}
                    className="min-h-[42px] rounded-xl border text-xs font-semibold cursor-pointer"
                    style={{
                      backgroundColor: editColor === 'bw' ? 'var(--primary-dark)' : 'var(--surface)',
                      color: editColor === 'bw' ? '#FFFFFF' : 'var(--text)',
                      borderColor: 'var(--border)',
                    }}
                  >
                    B&amp;W
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditColor('color')}
                    className="min-h-[42px] rounded-xl border text-xs font-semibold cursor-pointer"
                    style={{
                      backgroundColor: editColor === 'color' ? 'var(--primary)' : 'var(--surface)',
                      color: editColor === 'color' ? '#FFFFFF' : 'var(--text)',
                      borderColor: 'var(--border)',
                    }}
                  >
                    Colour
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditSides('single')}
                    className="min-h-[42px] rounded-xl border text-xs font-semibold cursor-pointer"
                    style={{
                      backgroundColor: editSides === 'single' ? 'var(--primary-dark)' : 'var(--surface)',
                      color: editSides === 'single' ? '#FFFFFF' : 'var(--text)',
                      borderColor: 'var(--border)',
                    }}
                  >
                    Single-sided
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditSides('double')}
                    className="min-h-[42px] rounded-xl border text-xs font-semibold cursor-pointer"
                    style={{
                      backgroundColor: editSides === 'double' ? 'var(--primary-dark)' : 'var(--surface)',
                      color: editSides === 'double' ? '#FFFFFF' : 'var(--text)',
                      borderColor: 'var(--border)',
                    }}
                  >
                    Double-sided
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                      Pages (1–{editingOrder.totalPdfPages})
                    </label>
                    <input
                      type="text"
                      value={editRange}
                      onChange={(e) => setEditRange(e.target.value)}
                      className="input mt-1 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                      Copies
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={editCopies}
                      onChange={(e) =>
                        setEditCopies(Math.max(1, Math.min(100, Math.floor(Number(e.target.value) || 1))))
                      }
                      className="input mt-1 font-mono"
                    />
                  </div>
                </div>

                {editRangeEval && !editRangeEval.valid && (
                  <p className="text-xs font-medium" style={{ color: 'var(--danger)' }}>
                    {editRangeEval.error}
                  </p>
                )}

                <div>
                  <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Note to customer (optional)
                  </label>
                  <input
                    type="text"
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    placeholder="e.g. Adjusted to pages 1-5"
                    className="input mt-1"
                  />
                </div>

                <div className="flex items-center justify-between border-t pt-3" style={{ borderColor: 'var(--border)' }}>
                  <span className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    Recalculated Total
                  </span>
                  <span className="font-mono text-xl font-extrabold tabular-nums">
                    {formatINR(editPreviewPrice)}
                  </span>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = editingOrder;
                    setEditingOrder(null);
                    setRejectingOrder(target);
                    setRejectReason('');
                  }}
                  className="text-xs font-semibold underline cursor-pointer"
                  style={{ color: 'var(--danger)' }}
                >
                  Reject order
                </button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setEditingOrder(null)} className="btn btn-secondary">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit || !editRangeEval?.valid}
                    className="btn btn-primary"
                  >
                    {savingEdit ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </div>

            <div
              className="flex min-h-[280px] flex-col border-t md:col-span-7 md:border-l md:border-t-0"
              style={{ backgroundColor: 'var(--elevated)', borderColor: 'var(--border)' }}
            >
              <div
                className="flex items-center justify-between border-b px-4 py-2.5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--muted)' }}
              >
                <span>PDF Preview (Selected Pages)</span>
                <span className="font-mono">{editRangeEval?.valid ? `${editRangeEval.pages.length}p` : 'Invalid'}</span>
              </div>
              <div className="flex-1 min-h-[260px]">
                {loadingEditPreview ? (
                  <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--muted)' }}>
                    Rendering selected pages...
                  </div>
                ) : editPreviewUrl ? (
                  <iframe
                    src={editPreviewUrl}
                    title={`Preview ${editingOrder.orderNumber}`}
                    className="h-full w-full min-h-[300px] border-0"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-xs" style={{ color: 'var(--muted)' }}>
                    Enter a valid page range to preview.
                  </div>
                )}
              </div>
            </div>
          </form>
        </div>
      )}

      {/* REJECT MODAL */}
      {rejectingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <form onSubmit={handleConfirmReject} className="card w-full max-w-md p-6">
            <h3 className="text-lg font-bold">Reject {rejectingOrder.orderNumber}?</h3>
            <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>
              Closes the order and permanently deletes the customer&apos;s PDF.
            </p>
            <div className="mt-4">
              <label className="block text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                Reason (optional)
              </label>
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Colour printer unavailable"
                className="input mt-1.5"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setRejectingOrder(null)} className="btn btn-secondary">
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingReject}
                className="btn text-white"
                style={{ backgroundColor: 'var(--danger)' }}
              >
                {savingReject ? 'Rejecting...' : 'Reject Order'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REPRINT CONFIRM DIALOG */}
      {reprintCandidate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="card w-full max-w-sm p-6">
            <h3 className="text-lg font-bold">Reprint {reprintCandidate.orderNumber}?</h3>
            <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
              This order was already printed{' '}
              <span className="font-mono font-bold">{reprintCandidate.printCount}</span> time(s). Confirm only if a
              reprint is needed (e.g., paper jam).
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setReprintCandidate(null)} className="btn btn-secondary">
                Cancel
              </button>
              <button type="button" disabled={reprinting} onClick={handleConfirmReprint} className="btn btn-primary">
                {reprinting ? 'Opening...' : 'Confirm Reprint'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MARK COLLECTED MODAL */}
      {completingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="card w-full max-w-sm p-6">
            <h3 className="text-lg font-bold">Confirm Payment — {completingOrder.orderNumber}</h3>
            <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
              Total due:{' '}
              <span className="font-mono text-base font-extrabold" style={{ color: 'var(--text)' }}>
                {formatINR(completingOrder.totalPriceInr)}
              </span>
              . Select the payment method received to mark Collected and schedule PDF deletion.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {(['Cash', 'UPI'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPaymentMethod(m)}
                  className="min-h-[44px] rounded-xl border text-sm font-semibold cursor-pointer"
                  style={{
                    backgroundColor: paymentMethod === m ? 'var(--primary-dark)' : 'var(--surface)',
                    color: paymentMethod === m ? '#FFFFFF' : 'var(--text)',
                    borderColor: paymentMethod === m ? 'var(--primary-dark)' : 'var(--border)',
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setCompletingOrder(null)} className="btn btn-secondary">
                Cancel
              </button>
              <button
                type="button"
                disabled={savingComplete}
                onClick={handleConfirmCollect}
                className="btn btn-collect"
              >
                {savingComplete ? 'Confirming...' : 'Confirm payment received'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TRIMMED PDF PRINT WORKSPACE */}
      {printPreviewOrder && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/75 p-3 sm:p-6 backdrop-blur-xs">
          <div className="card mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border)' }}>
              <div>
                <h3 className="text-base font-bold">Print Workspace · {printPreviewOrder.orderNumber}</h3>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  Trimmed to selected pages ({printPreviewOrder.pageRange})
                </p>
              </div>
              <button type="button" onClick={() => setPrintPreviewOrder(null)} className="btn btn-secondary min-h-[38px] px-3 text-xs">
                <X className="h-4 w-4" />
                Close
              </button>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
              <div className="min-h-[320px] lg:col-span-8" style={{ backgroundColor: 'var(--elevated)' }}>
                {loadingPrintPdf ? (
                  <div className="flex h-full items-center justify-center text-sm" style={{ color: 'var(--muted)' }}>
                    Trimming PDF to selected pages...
                  </div>
                ) : printPdfBlobUrl ? (
                  <iframe
                    ref={printIframeRef}
                    src={printPdfBlobUrl}
                    title={`Trimmed PDF ${printPreviewOrder.orderNumber}`}
                    className="h-full w-full border-0"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-sm" style={{ color: 'var(--danger)' }}>
                    Unable to load trimmed PDF.
                  </div>
                )}
              </div>

              <aside
                className="flex flex-col justify-between border-t p-5 lg:col-span-4 lg:border-l lg:border-t-0"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
              >
                <div>
                  <h4 className="text-sm font-bold">Printer Settings Summary</h4>
                  <dl className="mt-4 space-y-3 border-t pt-4 text-sm" style={{ borderColor: 'var(--border)' }}>
                    <div className="flex justify-between">
                      <dt style={{ color: 'var(--muted)' }}>Customer</dt>
                      <dd className="font-semibold">{printPreviewOrder.customerName}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt style={{ color: 'var(--muted)' }}>Colour</dt>
                      <dd className="font-semibold">{printPreviewOrder.colorMode === 'color' ? 'Colour' : 'B&W'}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt style={{ color: 'var(--muted)' }}>Sides</dt>
                      <dd className="font-semibold">
                        {printPreviewOrder.sides === 'double' ? 'Double-sided' : 'Single-sided'}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt style={{ color: 'var(--muted)' }}>Pages</dt>
                      <dd className="font-mono font-semibold">
                        {printPreviewOrder.pageRange} ({printPreviewOrder.selectedPageCount}p)
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt style={{ color: 'var(--muted)' }}>Copies</dt>
                      <dd className="font-mono font-bold">{printPreviewOrder.copies}</dd>
                    </div>
                    <div className="flex justify-between border-t pt-3" style={{ borderColor: 'var(--border)' }}>
                      <dt style={{ color: 'var(--muted)' }}>Amount ({printPreviewOrder.paymentPreference})</dt>
                      <dd className="font-mono text-lg font-extrabold">{formatINR(printPreviewOrder.totalPriceInr)}</dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-6 space-y-2.5">
                  <button
                    type="button"
                    disabled={!printPdfBlobUrl}
                    onClick={() => printIframeRef.current?.contentWindow?.print()}
                    className="btn btn-primary w-full"
                  >
                    <Printer className="h-4 w-4" />
                    Send to Printer Dialog
                  </button>
                  {printPdfBlobUrl && (
                    <a
                      href={printPdfBlobUrl}
                      download={`${printPreviewOrder.orderNumber.replace('#', '')}-trimmed.pdf`}
                      className="btn btn-secondary w-full text-xs"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Trimmed PDF
                    </a>
                  )}
                </div>
              </aside>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
