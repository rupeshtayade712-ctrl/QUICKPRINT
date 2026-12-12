/**
 * Express API routes + Socket.IO /quick namespace updates for QUICK.
 * Enforces shopkeeper authorization (shop code + password), CSRF, rate limits,
 * server-side INR pricing with double-side discount, and atomic double-print locking.
 */
import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import type { Namespace } from 'socket.io';
import {
  calculatePrintPrice,
  canEditOrder,
  canPrintOrder,
  canReprintOrder,
  canTransitionStatus,
  normalizeAndValidatePhone,
  parsePageRange,
  type ColorMode,
  type PaymentMethod,
  type PrintSides,
} from '../shared/printLogic.ts';
import {
  clearSessionCookie,
  createSessionToken,
  hashPassword,
  issueCsrfToken,
  requireCsrf,
  requireShopkeeperAuth,
  setSessionCookie,
  verifyPassword,
} from './auth.ts';
import {
  db,
  generateNextShopCode,
  generateOrderNumber,
  getQueuePosition,
  writeAuditLog,
  type AuditLogRow,
  type OrderRow,
  type ShopRow,
  type UserRow,
} from './db.ts';
import {
  deletePrivatePdf,
  MAX_PDF_BYTES,
  savePrivatePdf,
  trimPdfToPages,
  validateAndCountPdf,
} from './pdf.ts';
import {
  generatePosterPdfBuffer,
  generateQrPngBuffer,
  generateQrSvgString,
  getPublicQrMeta,
} from './qr.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES, files: 1 },
});

function pathSafeDisplayName(rawName: string): string {
  const base = rawName.split(/[/\\]/).pop() || 'document.pdf';
  return base.replace(/[^\w.\- ()]/g, '_').slice(0, 120) || 'document.pdf';
}

function serializeShopOrder(order: OrderRow) {
  const logs = db
    .prepare('SELECT * FROM audit_logs WHERE order_id = ? ORDER BY created_at DESC, id DESC')
    .all(order.id) as unknown as AuditLogRow[];

  return {
    id: order.id,
    shopId: order.shop_id,
    orderNumber: order.order_number,
    customerName: order.customer_name,
    customerPhone: order.customer_phone,
    originalFilename: order.original_filename,
    hasFile: Boolean(order.stored_filename),
    fileSizeBytes: order.file_size_bytes,
    totalPdfPages: order.total_pdf_pages,
    colorMode: order.color_mode,
    sides: order.sides,
    pageRange: order.page_range,
    selectedPageCount: order.selected_page_count,
    copies: order.copies,
    totalPriceInr: order.total_price_inr,
    paymentPreference: order.payment_preference,
    paymentReceivedMethod: order.payment_received_method,
    status: order.status,
    shopEdited: Boolean(order.shop_edited),
    shopModifiedNote: order.shop_modified_note,
    rejectionReason: order.rejection_reason,
    printCount: order.print_count,
    printedAt: order.printed_at,
    fileDeletedAt: order.file_deleted_at,
    closedAt: order.closed_at,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    auditLogs: logs.map((l) => ({
      id: l.id,
      actorType: l.actor_type,
      actorLabel: l.actor_label,
      action: l.action,
      details: l.details,
      createdAt: l.created_at,
    })),
  };
}

function serializeCustomerOrder(order: OrderRow, shop: ShopRow) {
  const { position, queueLength } = getQueuePosition(shop.id, order.id);
  const logs = db
    .prepare(
      'SELECT actor_type, actor_label, action, details, created_at FROM audit_logs WHERE order_id = ? ORDER BY created_at DESC, id DESC'
    )
    .all(order.id) as Array<Pick<AuditLogRow, 'actor_type' | 'actor_label' | 'action' | 'details' | 'created_at'>>;

  return {
    orderNumber: order.order_number,
    secretToken: order.secret_token,
    customerName: order.customer_name,
    customerPhone: order.customer_phone,
    originalFilename: order.original_filename,
    totalPdfPages: order.total_pdf_pages,
    colorMode: order.color_mode,
    sides: order.sides,
    pageRange: order.page_range,
    selectedPageCount: order.selected_page_count,
    copies: order.copies,
    totalPriceInr: order.total_price_inr,
    paymentPreference: order.payment_preference,
    paymentReceivedMethod: order.payment_received_method,
    status: order.status,
    shopEdited: Boolean(order.shop_edited),
    shopModifiedNote: order.shop_modified_note,
    rejectionReason: order.rejection_reason,
    queuePosition: position,
    queueLength,
    fileDeleted: !order.stored_filename,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    shop: {
      code: shop.code,
      name: shop.name,
      address: shop.address,
      phone: shop.phone,
      bwPricePerPage: shop.bw_price_per_page,
      colorPricePerPage: shop.color_price_per_page,
      doubleSideDiscountPercent: shop.double_side_discount_percent,
      acceptingOrders: Boolean(shop.accepting_orders),
    },
    timeline: logs.map((l) => ({
      actorType: l.actor_type,
      actorLabel: l.actor_label,
      action: l.action,
      details: l.details,
      createdAt: l.created_at,
    })),
  };
}

export function registerApiRoutes(app: express.Express, quickNs?: Namespace): void {
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please wait a few minutes.' },
  });

  const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 50,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Upload limit reached temporarily. Please wait a few minutes.' },
  });

  const emitShopAndCustomerUpdates = (
    shopId: number,
    options?: { touchedToken?: string; eventType?: 'order:created' | 'shop:orders_updated'; orderId?: number }
  ) => {
    if (!quickNs) return;

    if (options?.eventType === 'order:created' && options.orderId) {
      quickNs.to(`shop:${shopId}`).emit('order:created', { shopId, orderId: options.orderId });
    } else {
      quickNs.to(`shop:${shopId}`).emit('shop:orders_updated', { shopId });
    }

    const shop = db.prepare('SELECT * FROM shops WHERE id = ?').get(shopId) as unknown as ShopRow | undefined;
    if (!shop) return;

    if (options?.touchedToken) {
      const order = db
        .prepare('SELECT * FROM orders WHERE secret_token = ?')
        .get(options.touchedToken) as unknown as OrderRow | undefined;
      if (order) {
        quickNs.to(`order:${options.touchedToken}`).emit('order:updated', serializeCustomerOrder(order, shop));
      }
    }

    const activeQueued = db
      .prepare("SELECT * FROM orders WHERE shop_id = ? AND status IN ('Pending', 'Approved')")
      .all(shopId) as unknown as OrderRow[];
    for (const qOrder of activeQueued) {
      if (qOrder.secret_token !== options?.touchedToken) {
        quickNs.to(`order:${qOrder.secret_token}`).emit('order:updated', serializeCustomerOrder(qOrder, shop));
      }
    }
  };

  // --- CSRF Token ---
  app.get('/api/auth/csrf', (_req, res) => {
    res.json({ csrfToken: issueCsrfToken() });
  });

  // --- Shopkeeper Registration ---
  app.post('/api/auth/register', authLimiter, requireCsrf, (req, res) => {
    const {
      name,
      email,
      password,
      shopName,
      shopAddress,
      shopPhone,
      bwPricePerPage,
      colorPricePerPage,
      doubleSideDiscountPercent,
    } = req.body ?? {};

    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (!password || typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (!shopName || typeof shopName !== 'string' || shopName.trim().length < 2) {
      res.status(400).json({ error: 'Please enter your Xerox shop name.' });
      return;
    }
    if (!shopAddress || typeof shopAddress !== 'string' || shopAddress.trim().length < 4) {
      res.status(400).json({ error: 'Please enter your shop address or landmark.' });
      return;
    }
    const phoneCheck = normalizeAndValidatePhone(String(shopPhone || ''));
    if (!phoneCheck.valid) {
      res.status(400).json({ error: 'Shop phone must be a valid 10-digit mobile number.' });
      return;
    }

    const bwPrice = Number(bwPricePerPage ?? 2);
    const colorPrice = Number(colorPricePerPage ?? 10);
    const discountPct = Number(doubleSideDiscountPercent ?? 0);

    if (!Number.isFinite(bwPrice) || bwPrice <= 0 || bwPrice > 500) {
      res.status(400).json({ error: 'B&W per-page price must be between ₹0.50 and ₹500.' });
      return;
    }
    if (!Number.isFinite(colorPrice) || colorPrice <= 0 || colorPrice > 1000) {
      res.status(400).json({ error: 'Colour per-page price must be between ₹0.50 and ₹1000.' });
      return;
    }
    if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 80) {
      res.status(400).json({ error: 'Double-side discount must be between 0% and 80%.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = hashPassword(password);
    let createdUserId = 0;
    let createdShopId = 0;

    db.exec('BEGIN IMMEDIATE;');
    try {
      const userInsert = db
        .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
        .run(name.trim(), cleanEmail, passwordHash);
      createdUserId = Number(userInsert.lastInsertRowid);

      const shopCode = generateNextShopCode();
      const shopInsert = db
        .prepare(
          `INSERT INTO shops (
             owner_id, code, name, address, phone,
             bw_price_per_page, color_price_per_page, double_side_discount_percent,
             accepting_orders, retention_hours
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 24)`
        )
        .run(
          createdUserId,
          shopCode,
          shopName.trim(),
          shopAddress.trim(),
          phoneCheck.normalized,
          Math.round(bwPrice * 100) / 100,
          Math.round(colorPrice * 100) / 100,
          Math.round(discountPct * 100) / 100
        );
      createdShopId = Number(shopInsert.lastInsertRowid);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const user = db.prepare('SELECT id, name, email, created_at FROM users WHERE id = ?').get(createdUserId) as unknown as Omit<
      UserRow,
      'password_hash'
    >;
    const shop = db.prepare('SELECT * FROM shops WHERE id = ?').get(createdShopId) as unknown as ShopRow;
    const token = createSessionToken(user.id, shop.id);
    setSessionCookie(req, res, token);

    res.status(201).json({ token, user, shop });
  });

  // --- Shopkeeper Login (Shop Code + Password, or Email + Password fallback) ---
  app.post('/api/auth/login', authLimiter, requireCsrf, (req, res) => {
    const rawIdentifier = typeof req.body?.shopCode === 'string'
      ? req.body.shopCode.trim()
      : typeof req.body?.email === 'string'
        ? req.body.email.trim()
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawIdentifier || !password) {
      res.status(400).json({ error: 'Shop code and password are required.' });
      return;
    }

    let shop: ShopRow | undefined;
    let userRow: UserRow | undefined;

    if (rawIdentifier.includes('@')) {
      userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(rawIdentifier.toLowerCase()) as unknown as UserRow | undefined;
      if (userRow) {
        shop = db.prepare('SELECT * FROM shops WHERE owner_id = ?').get(userRow.id) as unknown as ShopRow | undefined;
      }
    } else {
      const code = rawIdentifier.toUpperCase();
      shop = db.prepare('SELECT * FROM shops WHERE code = ?').get(code) as unknown as ShopRow | undefined;
      if (shop) {
        userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(shop.owner_id) as unknown as UserRow | undefined;
      }
    }

    if (!userRow || !shop || !verifyPassword(password, userRow.password_hash)) {
      res.status(401).json({ error: 'Invalid shop code or password.' });
      return;
    }

    const token = createSessionToken(userRow.id, shop.id);
    setSessionCookie(req, res, token);

    const { password_hash: _ignored, ...safeUser } = userRow;
    res.json({ token, user: safeUser, shop });
  });

  app.post('/api/auth/logout', requireCsrf, (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireShopkeeperAuth, (req, res) => {
    res.json({ user: req.auth!.user, shop: req.auth!.shop });
  });

  // --- Shop Settings, Online/Offline Toggle & QR Code ---
  app.patch('/api/shop', requireShopkeeperAuth, requireCsrf, (req, res) => {
    const shop = req.auth!.shop;
    const {
      name,
      address,
      phone,
      bw_price_per_page,
      color_price_per_page,
      double_side_discount_percent,
      accepting_orders,
      retention_hours,
    } = req.body ?? {};

    const nextName = typeof name === 'string' && name.trim().length >= 2 ? name.trim() : shop.name;
    const nextAddress = typeof address === 'string' && address.trim().length >= 4 ? address.trim() : shop.address;

    let nextPhone = shop.phone;
    if (phone !== undefined) {
      const pCheck = normalizeAndValidatePhone(String(phone));
      if (!pCheck.valid) {
        res.status(400).json({ error: pCheck.error });
        return;
      }
      nextPhone = pCheck.normalized;
    }

    const nextBw = bw_price_per_page !== undefined ? Number(bw_price_per_page) : shop.bw_price_per_page;
    const nextColor = color_price_per_page !== undefined ? Number(color_price_per_page) : shop.color_price_per_page;
    const nextDiscount =
      double_side_discount_percent !== undefined
        ? Number(double_side_discount_percent)
        : shop.double_side_discount_percent;
    const nextAccepting = accepting_orders !== undefined ? (accepting_orders ? 1 : 0) : shop.accepting_orders;
    const nextRetention = retention_hours !== undefined ? Math.floor(Number(retention_hours)) : shop.retention_hours;

    if (!Number.isFinite(nextBw) || nextBw <= 0 || nextBw > 500) {
      res.status(400).json({ error: 'B&W price must be positive and at most ₹500.' });
      return;
    }
    if (!Number.isFinite(nextColor) || nextColor <= 0 || nextColor > 1000) {
      res.status(400).json({ error: 'Colour price must be positive and at most ₹1000.' });
      return;
    }
    if (!Number.isFinite(nextDiscount) || nextDiscount < 0 || nextDiscount > 80) {
      res.status(400).json({ error: 'Double-side discount must be between 0% and 80%.' });
      return;
    }
    if (!Number.isInteger(nextRetention) || nextRetention < 1 || nextRetention > 168) {
      res.status(400).json({ error: 'File retention must be between 1 and 168 hours.' });
      return;
    }

    db.prepare(
      `UPDATE shops
       SET name = ?,
           address = ?,
           phone = ?,
           bw_price_per_page = ?,
           color_price_per_page = ?,
           double_side_discount_percent = ?,
           accepting_orders = ?,
           retention_hours = ?
       WHERE id = ? AND owner_id = ?`
    ).run(
      nextName,
      nextAddress,
      nextPhone,
      Math.round(nextBw * 100) / 100,
      Math.round(nextColor * 100) / 100,
      Math.round(nextDiscount * 100) / 100,
      nextAccepting,
      nextRetention,
      shop.id,
      req.auth!.user.id
    );

    const updated = db.prepare('SELECT * FROM shops WHERE id = ?').get(shop.id) as unknown as ShopRow;
    if (quickNs) {
      quickNs.to(`shop:${shop.id}`).emit('shop:updated', updated);
    }
    res.json({ shop: updated });
  });

  app.get('/api/shop/qr-meta', requireShopkeeperAuth, (req, res) => {
    const shop = req.auth!.shop;
    res.json(getPublicQrMeta(shop.code));
  });

  app.get('/api/shop/qr', requireShopkeeperAuth, async (req, res) => {
    const shop = req.auth!.shop;
    const meta = getPublicQrMeta(shop.code);
    const format = req.query.format === 'svg' ? 'svg' : 'png';

    res.setHeader('Cache-Control', 'no-store');
    if (format === 'svg') {
      const svg = await generateQrSvgString(meta.encodedUrl);
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      if (req.query.download === '1') {
        res.setHeader('Content-Disposition', `attachment; filename="${shop.code}-quick-qr.svg"`);
      }
      res.send(svg);
      return;
    }

    const pngBuffer = await generateQrPngBuffer(meta.encodedUrl);
    res.setHeader('Content-Type', 'image/png');
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${shop.code}-quick-qr.png"`);
    }
    res.send(pngBuffer);
  });

  app.get('/api/shop/poster-pdf', requireShopkeeperAuth, async (req, res) => {
    const shop = req.auth!.shop;
    const meta = getPublicQrMeta(shop.code);
    const size = req.query.size === 'a5' ? 'a5' : 'a4';
    const pdfBytes = await generatePosterPdfBuffer(shop, meta, size);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${shop.code}-quick-poster.pdf"`);
    res.send(Buffer.from(pdfBytes));
  });

  // --- Public Customer Routes ---
  app.get('/api/public/shops/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const shop = db.prepare('SELECT * FROM shops WHERE code = ?').get(code) as unknown as ShopRow | undefined;
    if (!shop) {
      res.status(404).json({ error: `Shop code "${code}" was not found.` });
      return;
    }
    res.json({
      code: shop.code,
      name: shop.name,
      address: shop.address,
      phone: shop.phone,
      bwPricePerPage: shop.bw_price_per_page,
      colorPricePerPage: shop.color_price_per_page,
      doubleSideDiscountPercent: shop.double_side_discount_percent,
      acceptingOrders: Boolean(shop.accepting_orders),
    });
  });

  app.post('/api/public/shops/:code/inspect-pdf', uploadLimiter, (req, res) => {
    upload.single('file')(req, res, async (err) => {
      if (err) {
        const msg =
          err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
            ? 'PDF exceeds the 20 MB maximum size.'
            : 'Failed to process uploaded file.';
        res.status(400).json({ error: msg });
        return;
      }
      const code = String(req.params.code || '').trim().toUpperCase();
      const shop = db.prepare('SELECT id FROM shops WHERE code = ?').get(code) as { id: number } | undefined;
      if (!shop) {
        res.status(404).json({ error: 'Shop not found.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'Please select a PDF file.' });
        return;
      }
      const check = await validateAndCountPdf(req.file.buffer);
      if (!check.valid) {
        res.status(400).json({ error: check.error });
        return;
      }
      res.json({
        pageCount: check.pageCount,
        fileSizeBytes: req.file.size,
        originalFilename: pathSafeDisplayName(req.file.originalname),
      });
    });
  });

  app.post('/api/public/shops/:code/orders', uploadLimiter, (req, res) => {
    upload.single('file')(req, res, async (err) => {
      if (err) {
        const msg =
          err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
            ? 'PDF exceeds the 20 MB maximum size.'
            : 'Upload error. Please choose a valid PDF under 20 MB.';
        res.status(400).json({ error: msg });
        return;
      }

      const code = String(req.params.code || '').trim().toUpperCase();
      const shop = db.prepare('SELECT * FROM shops WHERE code = ?').get(code) as unknown as ShopRow | undefined;
      if (!shop) {
        res.status(404).json({ error: 'Shop not found.' });
        return;
      }
      if (!shop.accepting_orders) {
        res.status(403).json({
          error: `${shop.name} is temporarily paused and not accepting new orders right now.`,
        });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Please upload a PDF document.' });
        return;
      }

      const customerName = typeof req.body?.customerName === 'string' ? req.body.customerName.trim() : '';
      if (customerName.length < 2 || customerName.length > 80) {
        res.status(400).json({ error: 'Customer name is required (2–80 characters).' });
        return;
      }

      const phoneCheck = normalizeAndValidatePhone(String(req.body?.customerPhone || ''));
      if (!phoneCheck.valid) {
        res.status(400).json({ error: phoneCheck.error });
        return;
      }

      const colorMode: ColorMode = req.body?.colorMode === 'color' ? 'color' : 'bw';
      const sides: PrintSides = req.body?.sides === 'double' ? 'double' : 'single';
      const paymentPreference: PaymentMethod = req.body?.paymentPreference === 'UPI' ? 'UPI' : 'Cash';
      const copies = Math.floor(Number(req.body?.copies ?? 1));
      if (!Number.isInteger(copies) || copies < 1 || copies > 100) {
        res.status(400).json({ error: 'Copies must be between 1 and 100.' });
        return;
      }

      const pdfCheck = await validateAndCountPdf(req.file.buffer);
      if (!pdfCheck.valid) {
        res.status(400).json({ error: pdfCheck.error });
        return;
      }

      const rangeInput = typeof req.body?.pageRange === 'string' ? req.body.pageRange : 'all';
      const rangeCheck = parsePageRange(rangeInput, pdfCheck.pageCount);
      if (!rangeCheck.valid) {
        res.status(400).json({ error: rangeCheck.error });
        return;
      }

      const totalPriceInr = calculatePrintPrice({
        selectedPageCount: rangeCheck.pages.length,
        copies,
        colorMode,
        sides,
        bwPricePerPage: shop.bw_price_per_page,
        colorPricePerPage: shop.color_price_per_page,
        doubleSideDiscountPercent: shop.double_side_discount_percent,
      });

      const storedFilename = savePrivatePdf(req.file.buffer);
      const secretToken = crypto.randomBytes(24).toString('hex');
      const orderNumber = generateOrderNumber(shop.id);
      const safeOriginalName = pathSafeDisplayName(req.file.originalname);

      let orderId = 0;
      db.exec('BEGIN IMMEDIATE;');
      try {
        const result = db
          .prepare(
            `INSERT INTO orders (
               shop_id, order_number, secret_token, customer_name, customer_phone,
               original_filename, stored_filename, file_size_bytes, total_pdf_pages,
               color_mode, sides, page_range, selected_page_count, copies,
               total_price_inr, payment_preference, status
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending')`
          )
          .run(
            shop.id,
            orderNumber,
            secretToken,
            customerName,
            phoneCheck.normalized,
            safeOriginalName,
            storedFilename,
            req.file.size,
            pdfCheck.pageCount,
            colorMode,
            sides,
            rangeCheck.normalizedRange,
            rangeCheck.pages.length,
            copies,
            totalPriceInr,
            paymentPreference
          );
        orderId = Number(result.lastInsertRowid);

        writeAuditLog({
          orderId,
          shopId: shop.id,
          actorType: 'customer',
          actorLabel: customerName,
          action: 'ORDER_SUBMITTED',
          details: `Uploaded ${safeOriginalName} (${pdfCheck.pageCount}p), ${rangeCheck.pages.length}p x ${copies} (${colorMode.toUpperCase()}, ${sides}-sided) · ₹${totalPriceInr} (${paymentPreference})`,
        });
        db.exec('COMMIT;');
      } catch (dbErr) {
        db.exec('ROLLBACK;');
        deletePrivatePdf(storedFilename);
        throw dbErr;
      }

      emitShopAndCustomerUpdates(shop.id, {
        touchedToken: secretToken,
        eventType: 'order:created',
        orderId,
      });

      res.status(201).json({
        secretToken,
        orderNumber,
        status: 'Pending',
        totalPriceInr,
      });
    });
  });

  app.get('/api/public/orders/:token', (req, res) => {
    const token = String(req.params.token || '').trim();
    if (!/^[a-f0-9]{32,64}$/.test(token)) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const order = db.prepare('SELECT * FROM orders WHERE secret_token = ?').get(token) as unknown as OrderRow | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const shop = db.prepare('SELECT * FROM shops WHERE id = ?').get(order.shop_id) as unknown as ShopRow | undefined;
    if (!shop) {
      res.status(404).json({ error: 'Shop not found.' });
      return;
    }
    res.json(serializeCustomerOrder(order, shop));
  });

  app.post('/api/public/orders/:token/cancel', (req, res) => {
    const token = String(req.params.token || '').trim();
    const order = db.prepare('SELECT * FROM orders WHERE secret_token = ?').get(token) as unknown as OrderRow | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (!canTransitionStatus(order.status, 'Cancelled')) {
      res.status(409).json({
        error: `Orders can only be cancelled while Pending (currently "${order.status}").`,
      });
      return;
    }

    deletePrivatePdf(order.stored_filename);
    db.prepare(
      `UPDATE orders
       SET status = 'Cancelled',
           stored_filename = NULL,
           file_deleted_at = datetime('now'),
           closed_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ? AND status = 'Pending'`
    ).run(order.id);

    writeAuditLog({
      orderId: order.id,
      shopId: order.shop_id,
      actorType: 'customer',
      actorLabel: order.customer_name,
      action: 'ORDER_CANCELLED',
      details: 'Customer cancelled the order; private PDF deleted.',
    });

    emitShopAndCustomerUpdates(order.shop_id, { touchedToken: order.secret_token });
    const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) as unknown as OrderRow;
    const shop = db.prepare('SELECT * FROM shops WHERE id = ?').get(order.shop_id) as unknown as ShopRow;
    res.json(serializeCustomerOrder(updated, shop));
  });

  // --- Shopkeeper Order Dashboard Routes (Paginated, Indexed, Strictly Shop-Scoped) ---
  app.get('/api/orders', requireShopkeeperAuth, (req, res) => {
    const shopId = req.auth!.shop.id;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'All';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.max(5, Math.min(100, Math.floor(Number(req.query.limit) || 25)));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = ['shop_id = ?'];
    const params: Array<string | number> = [shopId];

    if (statusFilter && statusFilter !== 'All') {
      whereClauses.push('status = ?');
      params.push(statusFilter);
    }
    if (search) {
      whereClauses.push('(LOWER(order_number) LIKE ? OR LOWER(customer_name) LIKE ? OR customer_phone LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const whereSql = whereClauses.join(' AND ');
    const countRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM orders WHERE ${whereSql}`)
      .get(...params) as { cnt: number };

    // Newest last for live FIFO queue discipline
    const rows = db
      .prepare(
        `SELECT * FROM orders
         WHERE ${whereSql}
         ORDER BY created_at ASC, id ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as OrderRow[];

    // Today's summary stats in Asia/Kolkata (+05:30) timezone
    const statsRow = db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) as pendingCount,
           SUM(CASE WHEN status = 'Printed' THEN 1 ELSE 0 END) as readyForPickupCount,
           SUM(CASE WHEN status IN ('Printed', 'Collected')
                     AND printed_at IS NOT NULL
                     AND date(datetime(printed_at, '+5 hours', '+30 minutes')) = date(datetime('now', '+5 hours', '+30 minutes'))
                    THEN 1 ELSE 0 END) as printedToday,
           COALESCE(SUM(CASE WHEN status = 'Collected'
                              AND payment_received_method IS NOT NULL
                              AND closed_at IS NOT NULL
                              AND date(datetime(closed_at, '+5 hours', '+30 minutes')) = date(datetime('now', '+5 hours', '+30 minutes'))
                             THEN total_price_inr ELSE 0 END), 0) as todaysEarningsInr,
           COALESCE(SUM(CASE WHEN status = 'Printed' THEN total_price_inr ELSE 0 END), 0) as pendingCollectionInr
         FROM orders
         WHERE shop_id = ?`
      )
      .get(shopId) as {
        pendingCount: number | null;
        readyForPickupCount: number | null;
        printedToday: number | null;
        todaysEarningsInr: number | null;
        pendingCollectionInr: number | null;
      };

    res.json({
      orders: rows.map(serializeShopOrder),
      pagination: {
        page,
        limit,
        total: countRow.cnt,
        totalPages: Math.max(1, Math.ceil(countRow.cnt / limit)),
      },
      stats: {
        pending: statsRow.pendingCount ?? 0,
        ready: statsRow.readyForPickupCount ?? 0,
        printedToday: statsRow.printedToday ?? 0,
        todaysEarningsInr: Math.round((statsRow.todaysEarningsInr ?? 0) * 100) / 100,
        pendingCollectionInr: Math.round((statsRow.pendingCollectionInr ?? 0) * 100) / 100,
      },
    });
  });

  app.patch('/api/orders/:id/edit', requireShopkeeperAuth, requireCsrf, (req, res) => {
    const shop = req.auth!.shop;
    const orderId = Number(req.params.id);
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND shop_id = ?')
      .get(orderId, shop.id) as unknown as OrderRow | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found for your shop.' });
      return;
    }
    if (!canEditOrder(order.status)) {
      res.status(409).json({
        error: `Settings can only be edited while Pending or Approved (currently ${order.status}).`,
      });
      return;
    }

    const colorMode: ColorMode = req.body?.colorMode === 'color' ? 'color' : 'bw';
    const sides: PrintSides = req.body?.sides === 'double' ? 'double' : 'single';
    const copies = Math.floor(Number(req.body?.copies ?? order.copies));
    if (!Number.isInteger(copies) || copies < 1 || copies > 100) {
      res.status(400).json({ error: 'Copies must be between 1 and 100.' });
      return;
    }

    const rangeInput = typeof req.body?.pageRange === 'string' ? req.body.pageRange : order.page_range;
    const rangeCheck = parsePageRange(rangeInput, order.total_pdf_pages);
    if (!rangeCheck.valid) {
      res.status(400).json({ error: rangeCheck.error });
      return;
    }

    const newPrice = calculatePrintPrice({
      selectedPageCount: rangeCheck.pages.length,
      copies,
      colorMode,
      sides,
      bwPricePerPage: shop.bw_price_per_page,
      colorPricePerPage: shop.color_price_per_page,
      doubleSideDiscountPercent: shop.double_side_discount_percent,
    });

    const customNote = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 240) : '';
    const autoSummary = `${colorMode === 'color' ? 'Colour' : 'B&W'}, ${sides}-sided, pages ${rangeCheck.normalizedRange}, ${copies} cop${copies === 1 ? 'y' : 'ies'} (₹${newPrice})`;
    const noteToCustomer = customNote ? `${customNote} (${autoSummary})` : `Shop updated settings: ${autoSummary}`;

    db.prepare(
      `UPDATE orders
       SET color_mode = ?,
           sides = ?,
           page_range = ?,
           selected_page_count = ?,
           copies = ?,
           total_price_inr = ?,
           shop_edited = 1,
           shop_modified_note = ?,
           updated_at = datetime('now')
       WHERE id = ? AND shop_id = ?`
    ).run(
      colorMode,
      sides,
      rangeCheck.normalizedRange,
      rangeCheck.pages.length,
      copies,
      newPrice,
      noteToCustomer,
      order.id,
      shop.id
    );

    writeAuditLog({
      orderId: order.id,
      shopId: shop.id,
      actorType: 'shopkeeper',
      actorLabel: req.auth!.user.name,
      action: 'ORDER_EDITED',
      details: `Updated settings to [${colorMode.toUpperCase()}, ${sides}, ${rangeCheck.normalizedRange}, x${copies}, ₹${newPrice}]`,
    });

    emitShopAndCustomerUpdates(shop.id, { touchedToken: order.secret_token });
    const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) as unknown as OrderRow;
    res.json({ order: serializeShopOrder(updated) });
  });

  app.post('/api/orders/:id/approve', requireShopkeeperAuth, requireCsrf, (req, res) => {
    const shop = req.auth!.shop;
    const orderId = Number(req.params.id);
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND shop_id = ?')
      .get(orderId, shop.id) as unknown as OrderRow | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found for your shop.' });
      return;
    }
    if (!canTransitionStatus(order.status, 'Approved')) {
      res.status(409).json({ error: `Order is already "${order.status}" and cannot be approved again.` });
      return;
    }

    const result = db
      .prepare(
        `UPDATE orders
         SET status = 'Approved', updated_at = datetime('now')
         WHERE id = ? AND shop_id = ? AND status = 'Pending'`
      )
      .run(order.id, shop.id);

    if (result.changes === 0) {
      res.status(409).json({ error: 'Order status changed concurrently.' });
      return;
    }

    writeAuditLog({
      orderId: order.id,
      shopId: shop.id,
      actorType: 'shopkeeper',
      actorLabel: req.auth!.user.name,
      action: 'ORDER_APPROVED',
      details: `Approved & price locked at ₹${order.total_price_inr}.`,
    });

    emitShopAndCustomerUpdates(shop.id, { touchedToken: order.secret_token });
    const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) as unknown as OrderRow;
    res.json({ order: serializeShopOrder(updated) });
  });

  app.post('/api/orders/:id/reject', requireShopkeeperAuth, requireCsrf, (req, res) => {
    const shop = req.auth!.shop;
    const orderId = Number(req.params.id);
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND shop_id = ?')
      .get(orderId, shop.id) as unknown as OrderRow | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found for your shop.' });
      return;
    }
    if (!canTransitionStatus(order.status, 'Rejected')) {
      res.status(409).json({ error: `Cannot reject order in status "${order.status}".` });
      return;
    }

    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 240)
        : 'Rejected by shopkeeper.';

    deletePrivatePdf(order.stored_filename);

    db.prepare(
      `UPDATE orders
       SET status = 'Rejected',
           rejection_reason = ?,
           stored_filename = NULL,
           file_deleted_at = datetime('now'),
           closed_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ? AND shop_id = ?`
    ).run(reason, order.id, shop.id);

    writeAuditLog({
      orderId: order.id,
      shopId: shop.id,
      actorType: 'shopkeeper',
      actorLabel: req.auth!.user.name,
      action: 'ORDER_REJECTED',
      details: `Rejected: ${reason} (private PDF deleted).`,
    });

    emitShopAndCustomerUpdates(shop.id, { touchedToken: order.secret_token });
    const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) as unknown as OrderRow;
    res.json({ order: serializeShopOrder(updated) });
  });

  // --- Atomic Print (DB transaction + status guard prevents double printing) ---
  app.post('/api/orders/:id/print', requireShopkeeperAuth, requireCsrf, (req, res) => {
    const shop = req.auth!.shop;
    const orderId = Number(req.params.id);

    db.exec('BEGIN IMMEDIATE;');
    try {
      const order = db
        .prepare('SELECT * FROM orders WHERE id = ? AND shop_id = ?')
        .get(orderId, shop.id) as unknown as OrderRow | undefined;

      if (!order) {
        db.exec('ROLLBACK;');
        res.status(404).json({ error: 'Order not found for your shop.' });
        return;
      }

      if (!canPrintOrder(order.status) || order.print_count > 0) {
        db.exec('ROLLBACK;');
        res.status(409).json({
          error:
            order.print_count > 0
              ? 'This order has already been printed. Use Reprint if you need another copy.'
              : `Order must be Approved before printing (currently "${order.status}").`,
        });
        return;
      }

      if (!order.stored_filename) {
        db.exec('ROLLBACK;');
        res.status(410).json({ error: 'PDF file has already been deleted.' });
        return;
      }

      const upd = db
        .prepare(
          `UPDATE orders
           SET status = 'Printed',
               print_count = print_count + 1,
               printed_at = datetime('now'),
               updated_at = datetime('now')
           WHERE id = ? AND shop_id = ? AND status = 'Approved' AND print_count = 0`
        )
        .run(order.id, shop.id);

      if (upd.changes === 0) {
        db.exec('ROLLBACK;');
        res.status(409).json({ error: 'Order was already printed concurrently.' });
        return;
      }

      writeAuditLog({
        orderId: order.id,
        shopId: shop.id,
        actorType: 'shopkeeper',
        actorLabel: req.auth!.user.name,
        action: 'ORDER_PRINTED',
        details: `Printed pages ${order.page_range} x ${order.copies}. Customer notified that order is ready for pickup.`,
      });

      db.exec('COMMIT;');
      emitShopAndCustomerUpdates(shop.id, { touchedToken: order.secret_token });
      const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) as unknown as OrderRow;
      res.json({ order: serializeShopOrder(updated) });
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  });

  // --- Explicit Confirmed Reprint ---
  app.post('/api/orders/:id/reprint', requireShopkeeperAuth, requireCsrf, (req, res) => {
    const shop = req.auth!.shop;
    const orderId = Number(req.params.id);
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND shop_id = ?')
      .get(orderId, shop.id) as unknown as OrderRow | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found for your shop.' });
      return;
    }
    if (!canReprintOrder(order.status)) {
      res.status(409).json({ error: 'Reprint is only available for Printed orders.' });
      return;
    }
    if (!req.body?.confirmReprint) {
      res.status(409).json({ error: 'Confirmation is required before reprinting.' });
      return;
    }
    if (!order.stored_filename) {
      res.status(410).json({ error: 'PDF file has already been deleted.' });
      return;
    }

    db.prepare(
      `UPDATE orders
       SET print_count = print_count + 1,
           updated_at = datetime('now')
       WHERE id = ? AND shop_id = ? AND status = 'Printed'`
    ).run(order.id, shop.id);

    writeAuditLog({
      orderId: order.id,
      shopId: shop.id,
      actorType: 'shopkeeper',
      actorLabel: req.auth!.user.name,
      action: 'ORDER_REPRINTED',
      details: `Confirmed reprint (#${order.print_count + 1}) for pages ${order.page_range} x ${order.copies}.`,
    });

    emitShopAndCustomerUpdates(shop.id, { touchedToken: order.secret_token });
    const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) as unknown as OrderRow;
    res.json({ order: serializeShopOrder(updated) });
  });

  // --- Trimmed PDF Preview (for Edit modal & Print Workspace) ---
  app.get('/api/orders/:id/preview-pdf', requireShopkeeperAuth, async (req, res) => {
    const shop = req.auth!.shop;
    const orderId = Number(req.params.id);
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND shop_id = ?')
      .get(orderId, shop.id) as unknown as OrderRow | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found for your shop.' });
      return;
    }
    if (!order.stored_filename) {
      res.status(410).json({ error: 'PDF file has already been deleted.' });
      return;
    }

    const requestedRange = typeof req.query.pageRange === 'string' ? req.query.pageRange : order.page_range;
    const rangeCheck = parsePageRange(requestedRange, order.total_pdf_pages);
    if (!rangeCheck.valid) {
      res.status(400).json({ error: rangeCheck.error });
      return;
    }

    try {
      const trimmedBytes = await trimPdfToPages(order.stored_filename, rangeCheck.pages);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', `inline; filename="${order.order_number.replace('#', '')}-preview.pdf"`);
      res.send(Buffer.from(trimmedBytes));
    } catch {
      res.status(404).json({ error: 'Unable to prepare trimmed PDF preview.' });
    }
  });

  app.get('/api/orders/:id/print-pdf', requireShopkeeperAuth, async (req, res) => {
    const shop = req.auth!.shop;
    const orderId = Number(req.params.id);
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND shop_id = ?')
      .get(orderId, shop.id) as unknown as OrderRow | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found for your shop.' });
      return;
    }
    if (order.status !== 'Approved' && order.status !== 'Printed') {
      res.status(409).json({ error: 'Order must be Approved or Printed to stream print PDF.' });
      return;
    }
    if (!order.stored_filename) {
      res.status(410).json({ error: 'PDF file has already been deleted.' });
      return;
    }

    const rangeCheck = parsePageRange(order.page_range, order.total_pdf_pages);
    if (!rangeCheck.valid) {
      res.status(400).json({ error: rangeCheck.error });
      return;
    }

    try {
      const trimmedBytes = await trimPdfToPages(order.stored_filename, rangeCheck.pages);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', `inline; filename="${order.order_number.replace('#', '')}-print.pdf"`);
      res.send(Buffer.from(trimmedBytes));
    } catch {
      res.status(404).json({ error: 'Unable to prepare trimmed PDF for printing.' });
    }
  });

  // --- Mark Collected (deletes PDF immediately) ---
  app.post('/api/orders/:id/collect', requireShopkeeperAuth, requireCsrf, (req, res) => {
    const shop = req.auth!.shop;
    const orderId = Number(req.params.id);
    const order = db
      .prepare('SELECT * FROM orders WHERE id = ? AND shop_id = ?')
      .get(orderId, shop.id) as unknown as OrderRow | undefined;

    if (!order) {
      res.status(404).json({ error: 'Order not found for your shop.' });
      return;
    }
    if (!canTransitionStatus(order.status, 'Collected')) {
      res.status(409).json({
        error: `Order must be "Printed" before marking Collected (currently "${order.status}").`,
      });
      return;
    }

    const paymentMethod: PaymentMethod = req.body?.paymentMethod === 'UPI' ? 'UPI' : 'Cash';
    deletePrivatePdf(order.stored_filename);

    db.prepare(
      `UPDATE orders
       SET status = 'Collected',
           payment_received_method = ?,
           stored_filename = NULL,
           file_deleted_at = datetime('now'),
           closed_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ? AND shop_id = ? AND status = 'Printed'`
    ).run(paymentMethod, order.id, shop.id);

    writeAuditLog({
      orderId: order.id,
      shopId: shop.id,
      actorType: 'shopkeeper',
      actorLabel: req.auth!.user.name,
      action: 'ORDER_COLLECTED',
      details: `Collected ₹${order.total_price_inr} via ${paymentMethod} at counter. Private PDF permanently deleted.`,
    });

    emitShopAndCustomerUpdates(shop.id, { touchedToken: order.secret_token });
    const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) as unknown as OrderRow;
    res.json({ order: serializeShopOrder(updated) });
  });
}
