import React, { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Clock,
  Info,
  Printer,
  ShieldCheck,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { formatINR, type OrderStatus } from '../../shared/printLogic';
import { QuickLogo } from '../components/QuickLogo';
import { ThemeToggle, type ThemeMode } from '../components/ThemeToggle';
import { api } from '../lib/api';
import type { CustomerOrderView } from '../types';

interface CustomerOrderPageProps {
  token: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
}

const PROGRESS_STEPS: Array<{ status: OrderStatus; label: string }> = [
  { status: 'Pending', label: 'Received' },
  { status: 'Approved', label: 'Approved' },
  { status: 'Printed', label: 'Printed & Ready' },
  { status: 'Collected', label: 'Collected' },
];

function playReadyChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
  } catch {
    // ignore audio restrictions
  }
}

export function CustomerOrderPage({
  token,
  theme,
  onToggleTheme,
  onNavigate,
}: CustomerOrderPageProps) {
  const [order, setOrder] = useState<CustomerOrderView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(true);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'denied'
  );
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');

  const previousStatusRef = useRef<OrderStatus | null>(null);

  const handleIncomingOrder = useCallback((nextOrder: CustomerOrderView) => {
    const prevStatus = previousStatusRef.current;
    previousStatusRef.current = nextOrder.status;

    if (prevStatus && prevStatus !== 'Printed' && nextOrder.status === 'Printed') {
      playReadyChime();
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification(`Your QUICK order ${nextOrder.orderNumber} is ready`, {
          body: `${nextOrder.shop.name}: Please collect your prints and pay ${formatINR(nextOrder.totalPriceInr)} at the counter.`,
        });
      }
    }
    setOrder(nextOrder);
  }, []);

  const fetchLatest = useCallback(async () => {
    try {
      const data = await api.getPublicOrder(token);
      handleIncomingOrder(data);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load order.');
    } finally {
      setLoading(false);
    }
  }, [token, handleIncomingOrder]);

  useEffect(() => {
    fetchLatest();
  }, [fetchLatest]);

  useEffect(() => {
    let pollTimer: number | null = null;
    const startPolling = () => {
      setConnected(false);
      if (pollTimer === null) {
        pollTimer = window.setInterval(fetchLatest, 10000);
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
      setConnected(true);
      stopPolling();
      socket.emit('join:order', { token });
      fetchLatest();
    });
    socket.on('order:updated', (updated: CustomerOrderView) => {
      handleIncomingOrder(updated);
    });
    socket.on('disconnect', startPolling);
    socket.on('connect_error', startPolling);

    return () => {
      stopPolling();
      socket.disconnect();
    };
  }, [token, fetchLatest, handleIncomingOrder]);

  const requestNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
  };

  const handleConfirmCancel = async () => {
    setCancelling(true);
    setCancelError('');
    try {
      const updated = await api.cancelPublicOrder(token);
      handleIncomingOrder(updated);
      setShowCancelModal(false);
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'Could not cancel order.');
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen px-4 py-12" style={{ backgroundColor: 'var(--bg)' }}>
        <div className="mx-auto max-w-3xl space-y-4">
          <div className="h-10 w-64 animate-pulse rounded-xl" style={{ backgroundColor: 'var(--elevated)' }} />
          <div className="h-52 animate-pulse rounded-2xl" style={{ backgroundColor: 'var(--elevated)' }} />
        </div>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="min-h-screen px-4 py-16" style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}>
        <div className="card mx-auto max-w-md p-6 text-center">
          <AlertCircle className="mx-auto h-10 w-10" style={{ color: 'var(--danger)' }} />
          <h1 className="mt-4 text-xl font-bold">Order Link Invalid</h1>
          <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
            {error || 'This private tracking link was not found.'}
          </p>
          <button type="button" onClick={() => onNavigate('/')} className="btn btn-primary mt-6 w-full">
            Go to QUICK Home
          </button>
        </div>
      </div>
    );
  }

  const currentStepIndex = PROGRESS_STEPS.findIndex((s) => s.status === order.status);
  const canCancel = order.status === 'Pending';

  return (
    <div className="min-h-screen pb-14" style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}>
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--surface) 88%, transparent)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
          <QuickLogo onClick={() => onNavigate('/')} />
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="truncate text-xs font-semibold hidden sm:inline" style={{ color: 'var(--muted)' }}>
              {order.shop.name}
            </span>
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-5 px-4 pt-6 sm:px-6">
        {!connected && (
          <div
            className="flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-semibold"
            style={{
              borderColor: 'color-mix(in srgb, var(--warning) 45%, transparent)',
              backgroundColor: 'color-mix(in srgb, var(--warning) 12%, transparent)',
              color: 'var(--warning)',
            }}
          >
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>Connection lost — reconnecting (checking every 10s)...</span>
          </div>
        )}

        {/* Ready for Pickup Banner */}
        {order.status === 'Printed' && (
          <div
            className="card p-5 sm:p-6"
            style={{
              borderColor: 'color-mix(in srgb, var(--success) 50%, transparent)',
              backgroundColor: 'color-mix(in srgb, var(--success) 10%, var(--surface))',
            }}
          >
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0" style={{ color: 'var(--success)' }} />
              <div>
                <h1 className="text-lg font-extrabold">Your QUICK order {order.orderNumber} is ready</h1>
                <p className="mt-1 text-sm" style={{ color: 'var(--text)' }}>
                  Collect your prints at <strong>{order.shop.name}</strong> and pay{' '}
                  <span className="font-mono font-bold">{formatINR(order.totalPriceInr)}</span> via{' '}
                  {order.paymentPreference}.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Shop Edited Note Banner */}
        {order.shopEdited && order.shopModifiedNote && (
          <div
            className="card p-4 sm:p-5"
            style={{
              borderColor: 'color-mix(in srgb, var(--warning) 45%, transparent)',
              backgroundColor: 'color-mix(in srgb, var(--warning) 10%, var(--surface))',
            }}
          >
            <div className="flex items-start gap-3">
              <Info className="mt-0.5 h-5 w-5 shrink-0" style={{ color: 'var(--warning)' }} />
              <div>
                <p className="text-sm font-bold">Shopkeeper adjusted your print settings</p>
                <p className="mt-1 text-sm">{order.shopModifiedNote}</p>
              </div>
            </div>
          </div>
        )}

        {/* Rejected / Cancelled Notice */}
        {(order.status === 'Rejected' || order.status === 'Cancelled') && (
          <div
            className="card p-5"
            style={{
              borderColor: 'color-mix(in srgb, var(--danger) 45%, transparent)',
              backgroundColor: 'color-mix(in srgb, var(--danger) 8%, var(--surface))',
            }}
          >
            <div className="flex items-start gap-3">
              <XCircle className="mt-0.5 h-5 w-5 shrink-0" style={{ color: 'var(--danger)' }} />
              <div>
                <h2 className="text-base font-bold">Order {order.status}</h2>
                <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
                  {order.status === 'Rejected'
                    ? order.rejectionReason || 'Rejected by the shopkeeper.'
                    : 'You cancelled this order.'}{' '}
                  Your PDF file has been permanently deleted.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate(`/s/${order.shop.code}`)}
                  className="btn btn-primary mt-4"
                >
                  Submit a New Print Job
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Big Token + Queue Position + Progress Stepper */}
        <section className="card p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                QUICK Token Number
              </p>
              <h2 className="mt-1 font-mono text-3xl font-extrabold tracking-tight" style={{ color: 'var(--primary)' }}>
                {order.orderNumber}
              </h2>
              <p className="mt-1 text-sm font-semibold">
                Status: {order.status === 'Printed' ? 'Ready for pickup' : order.status}
              </p>
            </div>

            {order.queuePosition !== null && (
              <div
                className="rounded-xl border px-4 py-2.5 text-right"
                style={{
                  backgroundColor: 'var(--elevated)',
                  borderColor: 'var(--border)',
                }}
              >
                <p className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                  Queue Position
                </p>
                <p className="font-mono text-xl font-extrabold tabular-nums">
                  #{order.queuePosition}{' '}
                  <span className="text-xs font-normal" style={{ color: 'var(--muted)' }}>
                    of {order.queueLength}
                  </span>
                </p>
              </div>
            )}
          </div>

          {order.status !== 'Rejected' && order.status !== 'Cancelled' && (
            <div className="mt-6 grid grid-cols-2 gap-3 border-t pt-5 sm:grid-cols-4" style={{ borderColor: 'var(--border)' }}>
              {PROGRESS_STEPS.map((step, index) => {
                const done = currentStepIndex > index || order.status === 'Collected';
                const active = currentStepIndex === index && order.status !== 'Collected';
                return (
                  <div
                    key={step.status}
                    className="rounded-xl border p-3"
                    style={{
                      backgroundColor: active || done ? 'var(--elevated)' : 'transparent',
                      borderColor: active ? 'var(--primary)' : 'var(--border)',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--success)' }} />
                      ) : active ? (
                        <Printer className="h-4 w-4 shrink-0 animate-pulse" style={{ color: 'var(--primary)' }} />
                      ) : (
                        <Clock className="h-4 w-4 shrink-0" style={{ color: 'var(--muted)' }} />
                      )}
                      <span className="text-xs font-bold">{step.label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {typeof Notification !== 'undefined' &&
            notifPermission !== 'granted' &&
            order.status !== 'Collected' &&
            order.status !== 'Rejected' &&
            order.status !== 'Cancelled' && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                  Enable browser alerts to be notified the instant your prints are ready.
                </p>
                <button type="button" onClick={requestNotifications} className="btn btn-secondary min-h-[38px] px-3 text-xs">
                  <Bell className="h-3.5 w-3.5" />
                  Enable Pickup Alerts
                </button>
              </div>
            )}
        </section>

        {/* Job Details */}
        <section className="card p-5 sm:p-6">
          <h3 className="text-base font-bold">Order Summary</h3>
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs" style={{ color: 'var(--muted)' }}>
                Document
              </dt>
              <dd className="mt-0.5 truncate font-semibold">{order.originalFilename}</dd>
            </div>
            <div>
              <dt className="text-xs" style={{ color: 'var(--muted)' }}>
                Settings
              </dt>
              <dd className="mt-0.5 font-medium">
                {order.colorMode === 'color' ? 'Colour' : 'B&W'} ·{' '}
                {order.sides === 'double' ? 'Double-sided' : 'Single-sided'}
              </dd>
            </div>
            <div>
              <dt className="text-xs" style={{ color: 'var(--muted)' }}>
                Pages &amp; Copies
              </dt>
              <dd className="mt-0.5 font-mono">
                {order.pageRange} ({order.selectedPageCount}p) &times; {order.copies}
              </dd>
            </div>
            <div>
              <dt className="text-xs" style={{ color: 'var(--muted)' }}>
                Customer
              </dt>
              <dd className="mt-0.5">
                {order.customerName} · <span className="font-mono">{order.customerPhone}</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs" style={{ color: 'var(--muted)' }}>
                Amount ({order.paymentReceivedMethod || order.paymentPreference})
              </dt>
              <dd className="mt-0.5 font-mono text-lg font-extrabold tabular-nums">
                {formatINR(order.totalPriceInr)}
              </dd>
            </div>
            <div>
              <dt className="text-xs" style={{ color: 'var(--muted)' }}>
                PDF Privacy
              </dt>
              <dd className="mt-0.5 flex items-center gap-1 text-xs font-medium" style={{ color: 'var(--success)' }}>
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                {order.fileDeleted ? 'PDF permanently deleted' : 'Deletes after pickup'}
              </dd>
            </div>
          </dl>

          {canCancel && (
            <div className="mt-5 flex justify-end border-t pt-4" style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                onClick={() => setShowCancelModal(true)}
                className="btn btn-secondary min-h-[40px] text-xs"
                style={{ color: 'var(--danger)' }}
              >
                Cancel Order
              </button>
            </div>
          )}
        </section>

        {/* Timeline */}
        <section className="card p-5 sm:p-6">
          <h3 className="text-base font-bold">Activity Log</h3>
          <ul className="mt-4 space-y-3">
            {order.timeline.map((item, idx) => (
              <li
                key={idx}
                className="flex flex-col gap-0.5 border-b pb-3 last:border-b-0 last:pb-0"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium">{item.details}</span>
                  <span className="font-mono whitespace-nowrap" style={{ color: 'var(--muted)' }}>
                    {new Date(item.createdAt + 'Z').toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <span className="text-xs" style={{ color: 'var(--muted)' }}>
                  By {item.actorLabel}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </main>

      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="card w-full max-w-sm p-6">
            <h3 className="text-lg font-bold">Cancel print order?</h3>
            <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
              Your uploaded PDF will be permanently deleted right away.
            </p>
            {cancelError && (
              <p className="mt-2 text-xs font-medium" style={{ color: 'var(--danger)' }}>
                {cancelError}
              </p>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setShowCancelModal(false)} className="btn btn-secondary">
                Keep Order
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleConfirmCancel}
                className="btn text-white"
                style={{ backgroundColor: 'var(--danger)' }}
              >
                {cancelling ? 'Cancelling...' : 'Yes, Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
