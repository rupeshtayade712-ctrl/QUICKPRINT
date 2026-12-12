/**
 * Scheduled retention cleanup job that permanently deletes private PDFs
 * after orders are collected/rejected/cancelled or pass the 24h retention window.
 */
import { db, writeAuditLog, type OrderRow } from './db.ts';
import { deletePrivatePdf } from './pdf.ts';

export function runFileRetentionCleanup(): number {
  const candidates = db
    .prepare(
      `SELECT o.*
       FROM orders o
       JOIN shops s ON s.id = o.shop_id
       WHERE o.stored_filename IS NOT NULL
         AND (
           o.status IN ('Collected', 'Rejected', 'Cancelled')
           OR datetime(o.created_at, '+' || s.retention_hours || ' hours') <= datetime('now')
         )`
    )
    .all() as unknown as OrderRow[];

  let cleaned = 0;
  for (const order of candidates) {
    deletePrivatePdf(order.stored_filename);
    db.prepare(
      `UPDATE orders
       SET stored_filename = NULL,
           file_deleted_at = COALESCE(file_deleted_at, datetime('now')),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(order.id);

    writeAuditLog({
      orderId: order.id,
      shopId: order.shop_id,
      actorType: 'system',
      actorLabel: 'Retention Job',
      action: 'FILE_AUTO_DELETED',
      details: 'Private PDF deleted automatically per QUICK retention policy.',
    });
    cleaned++;
  }
  return cleaned;
}

export function startRetentionScheduler(): NodeJS.Timeout {
  runFileRetentionCleanup();
  return setInterval(() => {
    try {
      runFileRetentionCleanup();
    } catch (err) {
      console.error('Retention cleanup error:', err);
    }
  }, 15 * 60 * 1000);
}
