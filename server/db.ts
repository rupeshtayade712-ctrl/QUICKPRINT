/**
 * SQLite database initialization, migrations, and typed query helpers for QUICK.
 * Uses Node.js built-in node:sqlite (DatabaseSync) with parameterized queries only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ColorMode, OrderStatus, PaymentMethod, PrintSides } from '../shared/printLogic.ts';

export const STORAGE_DIR = path.resolve(process.cwd(), 'storage');
export const UPLOAD_DIR = path.resolve(STORAGE_DIR, 'uploads');
const DB_NAME = (process.env.DATABASE_NAME || 'quick_db').replace(/[^a-zA-Z0-9_-]/g, '');
const DB_PATH = path.resolve(STORAGE_DIR, `${DB_NAME}.sqlite`);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export interface UserRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  created_at: string;
}

export interface ShopRow {
  id: number;
  owner_id: number;
  code: string;
  name: string;
  address: string;
  phone: string;
  bw_price_per_page: number;
  color_price_per_page: number;
  double_side_discount_percent: number;
  accepting_orders: number;
  retention_hours: number;
  created_at: string;
}

export interface OrderRow {
  id: number;
  shop_id: number;
  order_number: string;
  secret_token: string;
  customer_name: string;
  customer_phone: string;
  original_filename: string;
  stored_filename: string | null;
  file_size_bytes: number;
  total_pdf_pages: number;
  color_mode: ColorMode;
  sides: PrintSides;
  page_range: string;
  selected_page_count: number;
  copies: number;
  total_price_inr: number;
  payment_preference: PaymentMethod;
  payment_received_method: PaymentMethod | null;
  status: OrderStatus;
  shop_edited: number;
  shop_modified_note: string | null;
  rejection_reason: string | null;
  print_count: number;
  printed_at: string | null;
  file_deleted_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuditLogRow {
  id: number;
  order_id: number;
  shop_id: number;
  actor_type: 'shopkeeper' | 'customer' | 'system';
  actor_label: string;
  action: string;
  details: string;
  created_at: string;
}

export function runMigrations(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (r) => r.version
    )
  );

  const migrations: Array<{ version: number; name: string; sql: string }> = [
    {
      version: 1,
      name: 'quick_initial_schema',
      sql: `
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS shops (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          owner_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          address TEXT NOT NULL,
          phone TEXT NOT NULL,
          bw_price_per_page REAL NOT NULL DEFAULT 2.0,
          color_price_per_page REAL NOT NULL DEFAULT 10.0,
          double_side_discount_percent REAL NOT NULL DEFAULT 0.0,
          accepting_orders INTEGER NOT NULL DEFAULT 1,
          retention_hours INTEGER NOT NULL DEFAULT 24,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS orders (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
          order_number TEXT NOT NULL,
          secret_token TEXT NOT NULL UNIQUE,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          original_filename TEXT NOT NULL,
          stored_filename TEXT,
          file_size_bytes INTEGER NOT NULL,
          total_pdf_pages INTEGER NOT NULL,
          color_mode TEXT NOT NULL CHECK (color_mode IN ('bw', 'color')),
          sides TEXT NOT NULL CHECK (sides IN ('single', 'double')),
          page_range TEXT NOT NULL,
          selected_page_count INTEGER NOT NULL,
          copies INTEGER NOT NULL DEFAULT 1,
          total_price_inr REAL NOT NULL,
          payment_preference TEXT NOT NULL DEFAULT 'Cash' CHECK (payment_preference IN ('Cash', 'UPI')),
          payment_received_method TEXT CHECK (payment_received_method IN ('Cash', 'UPI')),
          status TEXT NOT NULL CHECK (status IN (
            'Pending',
            'Approved',
            'Printed',
            'Collected',
            'Rejected',
            'Cancelled'
          )),
          shop_edited INTEGER NOT NULL DEFAULT 0,
          shop_modified_note TEXT,
          rejection_reason TEXT,
          print_count INTEGER NOT NULL DEFAULT 0,
          printed_at TEXT,
          file_deleted_at TEXT,
          closed_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_orders_shop_status_created ON orders(shop_id, status, created_at);
        CREATE INDEX IF NOT EXISTS idx_orders_secret_token ON orders(secret_token);

        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
          actor_type TEXT NOT NULL CHECK (actor_type IN ('shopkeeper', 'customer', 'system')),
          actor_label TEXT NOT NULL,
          action TEXT NOT NULL,
          details TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_audit_logs_order ON audit_logs(order_id, created_at);
      `,
    },
  ];

  for (const m of migrations) {
    if (!applied.has(m.version)) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.exec(m.sql);
        db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(m.version, m.name);
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }
  }
}

export function generateNextShopCode(): string {
  const row = db
    .prepare('SELECT MAX(id) as maxId FROM shops')
    .get() as { maxId: number | null } | undefined;
  const nextNum = 101 + (row?.maxId ?? 0);
  let candidate = `SHOP${nextNum}`;
  let offset = 1;
  while (db.prepare('SELECT 1 FROM shops WHERE code = ?').get(candidate)) {
    candidate = `SHOP${nextNum + offset}`;
    offset++;
  }
  return candidate;
}

export function generateOrderNumber(shopId: number): string {
  const row = db
    .prepare('SELECT COUNT(*) as cnt FROM orders WHERE shop_id = ?')
    .get(shopId) as { cnt: number };
  const seq = 101 + (row?.cnt ?? 0);
  return `#A${seq}`;
}

export function writeAuditLog(params: {
  orderId: number;
  shopId: number;
  actorType: 'shopkeeper' | 'customer' | 'system';
  actorLabel: string;
  action: string;
  details: string;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (order_id, shop_id, actor_type, actor_label, action, details)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    params.orderId,
    params.shopId,
    params.actorType,
    params.actorLabel,
    params.action,
    params.details
  );
}

/**
 * Computes FIFO queue position (1-based) among Pending & Approved orders for this shop.
 */
export function getQueuePosition(shopId: number, orderId: number): { position: number | null; queueLength: number } {
  const queued = db
    .prepare(
      `SELECT id FROM orders
       WHERE shop_id = ? AND status IN ('Pending', 'Approved')
       ORDER BY created_at ASC, id ASC`
    )
    .all(shopId) as Array<{ id: number }>;

  const idx = queued.findIndex((o) => o.id === orderId);
  return {
    position: idx >= 0 ? idx + 1 : null,
    queueLength: queued.length,
  };
}
