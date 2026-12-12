import fs from 'node:fs';
import http from 'node:http';
import express from 'express';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import {
  calculatePrintPrice,
  canEditOrder,
  canPrintOrder,
  canReprintOrder,
  canTransitionStatus,
  normalizeAndValidatePhone,
  parsePageRange,
} from '../shared/printLogic';
import { db, runMigrations } from '../server/db';
import { deletePrivatePdf, MAX_PDF_BYTES, resolvePrivatePdfPath, validateAndCountPdf } from '../server/pdf';
import { registerApiRoutes } from '../server/routes';

async function createSamplePdfBuffer(pageCount: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([200, 200]);
  }
  const bytes = await doc.save();
  return Buffer.from(bytes);
}

describe('QUICK domain logic: pricing, page-range, transitions, PDF validation', () => {
  it('enforces valid order status transitions Pending -> Approved -> Printed -> Collected', () => {
    expect(canTransitionStatus('Pending', 'Approved')).toBe(true);
    expect(canTransitionStatus('Pending', 'Rejected')).toBe(true);
    expect(canTransitionStatus('Pending', 'Cancelled')).toBe(true);
    expect(canTransitionStatus('Pending', 'Printed')).toBe(false);
    expect(canTransitionStatus('Pending', 'Collected')).toBe(false);

    expect(canTransitionStatus('Approved', 'Printed')).toBe(true);
    expect(canTransitionStatus('Approved', 'Collected')).toBe(false);
    expect(canTransitionStatus('Printed', 'Collected')).toBe(true);
    expect(canTransitionStatus('Printed', 'Approved')).toBe(false);
    expect(canTransitionStatus('Collected', 'Printed')).toBe(false);

    expect(canEditOrder('Pending')).toBe(true);
    expect(canEditOrder('Approved')).toBe(true);
    expect(canEditOrder('Printed')).toBe(false);
    expect(canEditOrder('Collected')).toBe(false);

    expect(canPrintOrder('Pending')).toBe(false);
    expect(canPrintOrder('Approved')).toBe(true);
    expect(canPrintOrder('Printed')).toBe(false);
    expect(canReprintOrder('Printed')).toBe(true);
  });

  it('parses and validates page ranges including invalid and out-of-range inputs', () => {
    expect(parsePageRange('all', 5)).toEqual({
      valid: true,
      pages: [1, 2, 3, 4, 5],
      normalizedRange: '1-5',
    });

    expect(parsePageRange('1-3, 5', 6)).toEqual({
      valid: true,
      pages: [1, 2, 3, 5],
      normalizedRange: '1-3, 5',
    });

    expect(parsePageRange('1-3, 2, 3', 5).pages).toEqual([1, 2, 3]);
    expect(parsePageRange('1-7', 5).valid).toBe(false);
    expect(parsePageRange('0-2', 5).valid).toBe(false);
    expect(parsePageRange('4-2', 5).valid).toBe(false);
    expect(parsePageRange('xyz', 5).valid).toBe(false);
  });

  it('calculates INR price accurately including double-side discount', () => {
    expect(
      calculatePrintPrice({
        selectedPageCount: 4,
        copies: 3,
        colorMode: 'bw',
        sides: 'single',
        bwPricePerPage: 2,
        colorPricePerPage: 10,
        doubleSideDiscountPercent: 20,
      })
    ).toBe(24);

    // 10 pages * 2 copies * ₹10 with 15% double-side discount = 200 * 0.85 = ₹170
    expect(
      calculatePrintPrice({
        selectedPageCount: 10,
        copies: 2,
        colorMode: 'color',
        sides: 'double',
        bwPricePerPage: 2,
        colorPricePerPage: 10,
        doubleSideDiscountPercent: 15,
      })
    ).toBe(170);
  });

  it('validates 10-digit Indian phone numbers', () => {
    expect(normalizeAndValidatePhone('98765 43210')).toEqual({ valid: true, normalized: '9876543210' });
    expect(normalizeAndValidatePhone('12345')).toMatchObject({ valid: false });
  });

  it('rejects non-PDF, spoofed, and oversized uploads', async () => {
    const validBuf = await createSamplePdfBuffer(4);
    expect(await validateAndCountPdf(validBuf)).toEqual({ valid: true, pageCount: 4 });

    const spoofedBuf = Buffer.from('%PDF-1.4\ncorrupted-body', 'utf8');
    expect((await validateAndCountPdf(spoofedBuf)).valid).toBe(false);

    const pngBuf = Buffer.from('\x89PNG\r\n\x1a\nfake-image', 'utf8');
    expect((await validateAndCountPdf(pngBuf)).valid).toBe(false);

    const oversized = Buffer.alloc(MAX_PDF_BYTES + 10);
    oversized.write('%PDF-1.4');
    expect((await validateAndCountPdf(oversized)).valid).toBe(false);
  });
});

describe('QUICK HTTP API: auth, isolation, earnings stats, QR decode, atomic print, and PDF auto-delete', () => {
  let server: http.Server;
  let baseUrl: string;
  let csrfToken: string;
  const originalPublicBaseUrl = process.env.PUBLIC_BASE_URL;

  let shopAToken = '';
  let shopACode = '';
  let shopBToken = '';
  let createdOrderId = 0;
  let createdSecretToken = '';

  beforeAll(async () => {
    runMigrations();
    const app = express();
    app.use(express.json());
    registerApiRoutes(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
    csrfToken = (await csrfRes.json()).csrfToken;
  });

  afterAll(async () => {
    if (originalPublicBaseUrl === undefined) {
      delete process.env.PUBLIC_BASE_URL;
    } else {
      process.env.PUBLIC_BASE_URL = originalPublicBaseUrl;
    }
    db.prepare('DELETE FROM users WHERE email LIKE ?').run('quick_%');
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('registers shops, supports shop code + password login, and blocks cross-shop access', async () => {
    const suffix = Date.now();
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({
        name: 'Owner A',
        email: `quick_a_${suffix}@example.com`,
        password: 'password123',
        shopName: 'Alpha Prints',
        shopAddress: 'MG Road',
        shopPhone: '9876543210',
        bwPricePerPage: 2,
        colorPricePerPage: 10,
        doubleSideDiscountPercent: 10,
      }),
    });
    expect(regA.status).toBe(201);
    const dataA = await regA.json();
    shopACode = dataA.shop.code;

    // Login using shopCode + password
    const loginA = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({ shopCode: shopACode, password: 'password123' }),
    });
    expect(loginA.status).toBe(200);
    shopAToken = (await loginA.json()).token;

    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({
        name: 'Owner B',
        email: `quick_b_${suffix}@example.com`,
        password: 'password123',
        shopName: 'Beta Prints',
        shopAddress: 'FC Road',
        shopPhone: '9876543211',
        bwPricePerPage: 3,
        colorPricePerPage: 12,
      }),
    });
    expect(regB.status).toBe(201);
    shopBToken = (await regB.json()).token;

    // Customer submits 4-page PDF selecting "1-2, 4" (3p) x 2 copies in B&W (₹2/pg) double-sided (-10%)
    // 3 * 2 * 2 * 0.9 = ₹10.8
    const pdfBuf = await createSamplePdfBuffer(4);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(pdfBuf)], { type: 'application/pdf' }), 'notes.pdf');
    form.append('customerName', 'Student One');
    form.append('customerPhone', '9123456789');
    form.append('colorMode', 'bw');
    form.append('sides', 'double');
    form.append('pageRange', '1-2, 4');
    form.append('copies', '2');
    form.append('paymentPreference', 'UPI');

    const submitRes = await fetch(`${baseUrl}/api/public/shops/${shopACode}/orders`, {
      method: 'POST',
      body: form,
    });
    expect(submitRes.status).toBe(201);
    const submitData = await submitRes.json();
    expect(submitData.totalPriceInr).toBe(10.8);
    expect(submitData.status).toBe('Pending');
    createdSecretToken = submitData.secretToken;

    const listA = await fetch(`${baseUrl}/api/orders`, {
      headers: { Authorization: `Bearer ${shopAToken}` },
    });
    const listAData = await listA.json();
    const matchOrder = listAData.orders.find((o: { orderNumber: string }) => o.orderNumber === submitData.orderNumber);
    expect(matchOrder).toBeDefined();
    createdOrderId = matchOrder.id;

    // Pending orders never count toward Today's Earnings or Ready for pickup
    expect(listAData.stats).toEqual({
      pending: 1,
      ready: 0,
      printedToday: 0,
      todaysEarningsInr: 0,
      pendingCollectionInr: 0,
    });

    // Shop B cannot list, approve, or preview Shop A's order
    const listB = await fetch(`${baseUrl}/api/orders`, {
      headers: { Authorization: `Bearer ${shopBToken}` },
    });
    const ordersB = (await listB.json()).orders;
    expect(ordersB.some((o: { id: number }) => o.id === createdOrderId)).toBe(false);

    const crossApprove = await fetch(`${baseUrl}/api/orders/${createdOrderId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${shopBToken}`, 'X-CSRF-Token': csrfToken },
    });
    expect(crossApprove.status).toBe(404);

    const crossPreview = await fetch(`${baseUrl}/api/orders/${createdOrderId}/preview-pdf`, {
      headers: { Authorization: `Bearer ${shopBToken}` },
    });
    expect(crossPreview.status).toBe(404);
  });

  it('tracks Collected-only earnings in Asia/Kolkata, blocks double-print, and deletes file on collect', async () => {
    // Cannot print while Pending
    const earlyPrint = await fetch(`${baseUrl}/api/orders/${createdOrderId}/print`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${shopAToken}`, 'X-CSRF-Token': csrfToken },
    });
    expect(earlyPrint.status).toBe(409);

    // Edit settings to pages 1-2, colour, single-sided, 1 copy => 2 * 1 * ₹10 = ₹20
    const editRes = await fetch(`${baseUrl}/api/orders/${createdOrderId}/edit`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${shopAToken}`,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({
        colorMode: 'color',
        sides: 'single',
        pageRange: '1-2',
        copies: 1,
        note: 'Switched to colour front pages',
      }),
    });
    expect(editRes.status).toBe(200);
    expect((await editRes.json()).order.totalPriceInr).toBe(20);

    // Approve -> Approved (still 0 earnings, 0 pending collection)
    const approveRes = await fetch(`${baseUrl}/api/orders/${createdOrderId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${shopAToken}`, 'X-CSRF-Token': csrfToken },
    });
    expect(approveRes.status).toBe(200);

    const afterApproveStats = (
      await (
        await fetch(`${baseUrl}/api/orders`, {
          headers: { Authorization: `Bearer ${shopAToken}` },
        })
      ).json()
    ).stats;
    expect(afterApproveStats).toEqual({
      pending: 0,
      ready: 0,
      printedToday: 0,
      todaysEarningsInr: 0,
      pendingCollectionInr: 0,
    });

    // Atomic Print: fire two concurrent /print requests; only ONE may succeed!
    const [p1, p2] = await Promise.all([
      fetch(`${baseUrl}/api/orders/${createdOrderId}/print`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${shopAToken}`, 'X-CSRF-Token': csrfToken },
      }),
      fetch(`${baseUrl}/api/orders/${createdOrderId}/print`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${shopAToken}`, 'X-CSRF-Token': csrfToken },
      }),
    ]);
    const statuses = [p1.status, p2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // After Printed: ready=1, printedToday=1, todaysEarningsInr=0, pendingCollectionInr=20
    const afterPrintStats = (
      await (
        await fetch(`${baseUrl}/api/orders`, {
          headers: { Authorization: `Bearer ${shopAToken}` },
        })
      ).json()
    ).stats;
    expect(afterPrintStats).toEqual({
      pending: 0,
      ready: 1,
      printedToday: 1,
      todaysEarningsInr: 0,
      pendingCollectionInr: 20,
    });

    // Trimmed PDF must have exactly 2 pages
    const pdfRes = await fetch(`${baseUrl}/api/orders/${createdOrderId}/print-pdf`, {
      headers: { Authorization: `Bearer ${shopAToken}` },
    });
    expect(pdfRes.status).toBe(200);
    const trimmedDoc = await PDFDocument.load(Buffer.from(await pdfRes.arrayBuffer()));
    expect(trimmedDoc.getPageCount()).toBe(2);

    // Reprint requires explicit confirmReprint: true
    const reprintBlocked = await fetch(`${baseUrl}/api/orders/${createdOrderId}/reprint`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${shopAToken}`,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ confirmReprint: false }),
    });
    expect(reprintBlocked.status).toBe(409);

    const reprintAllowed = await fetch(`${baseUrl}/api/orders/${createdOrderId}/reprint`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${shopAToken}`,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ confirmReprint: true }),
    });
    expect(reprintAllowed.status).toBe(200);
    expect((await reprintAllowed.json()).order.printCount).toBe(2);

    const rowBefore = db.prepare('SELECT stored_filename FROM orders WHERE id = ?').get(createdOrderId) as {
      stored_filename: string;
    };
    const diskPath = resolvePrivatePdfPath(rowBefore.stored_filename);
    expect(diskPath && fs.existsSync(diskPath)).toBe(true);

    // Mark Collected -> deletes private PDF immediately and moves ₹20 from pendingCollectionInr to todaysEarningsInr
    const collectRes = await fetch(`${baseUrl}/api/orders/${createdOrderId}/collect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${shopAToken}`,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({ paymentMethod: 'UPI' }),
    });
    expect(collectRes.status).toBe(200);
    expect(diskPath && fs.existsSync(diskPath)).toBe(false);

    const afterCollectStats = (
      await (
        await fetch(`${baseUrl}/api/orders`, {
          headers: { Authorization: `Bearer ${shopAToken}` },
        })
      ).json()
    ).stats;
    expect(afterCollectStats).toEqual({
      pending: 0,
      ready: 0,
      printedToday: 1,
      todaysEarningsInr: 20,
      pendingCollectionInr: 0,
    });

    const trackRes = await fetch(`${baseUrl}/api/public/orders/${createdSecretToken}`);
    const trackData = await trackRes.json();
    expect(trackData.status).toBe('Collected');
    expect(trackData.fileDeleted).toBe(true);

    deletePrivatePdf(rowBefore.stored_filename);
  });

  it('uses PUBLIC_BASE_URL, detects temporary hosts, decodes high-res QR PNG, and builds A4/A5 Poster PDF', async () => {
    // 1. Unset PUBLIC_BASE_URL -> temporary warning flagged
    delete process.env.PUBLIC_BASE_URL;
    const tempMetaRes = await fetch(`${baseUrl}/api/shop/qr-meta`, {
      headers: { Authorization: `Bearer ${shopAToken}` },
    });
    expect(tempMetaRes.status).toBe(200);
    const tempMeta = await tempMetaRes.json();
    expect(tempMeta.isTemporary).toBe(true);
    expect(tempMeta.encodedUrl).toBe(`http://localhost:3000/s/${shopACode}`);

    // 2. Production PUBLIC_BASE_URL -> permanent flag, QR PNG >=1200px decodes to exact URL
    process.env.PUBLIC_BASE_URL = 'https://quick.in/';
    const prodMetaRes = await fetch(`${baseUrl}/api/shop/qr-meta`, {
      headers: { Authorization: `Bearer ${shopAToken}` },
    });
    expect(prodMetaRes.status).toBe(200);
    const prodMeta = await prodMetaRes.json();
    expect(prodMeta).toEqual({
      baseUrl: 'https://quick.in',
      encodedUrl: `https://quick.in/s/${shopACode}`,
      displayShortUrl: `quick.in/s/${shopACode}`,
      isTemporary: false,
    });

    const qrPngRes = await fetch(`${baseUrl}/api/shop/qr?download=1`, {
      headers: { Authorization: `Bearer ${shopAToken}` },
    });
    expect(qrPngRes.status).toBe(200);
    expect(qrPngRes.headers.get('content-type')).toContain('image/png');
    expect(qrPngRes.headers.get('content-disposition')).toContain(`${shopACode}-quick-qr.png`);
    const pngBuffer = Buffer.from(await qrPngRes.arrayBuffer());
    const decodedPng = PNG.sync.read(pngBuffer);
    expect(decodedPng.width).toBeGreaterThanOrEqual(1200);
    expect(decodedPng.height).toBeGreaterThanOrEqual(1200);

    const qrDecoded = jsQR(new Uint8ClampedArray(decodedPng.data), decodedPng.width, decodedPng.height);
    expect(qrDecoded?.data).toBe(`https://quick.in/s/${shopACode}`);

    // 3. SVG export
    const qrSvgRes = await fetch(`${baseUrl}/api/shop/qr?format=svg&download=1`, {
      headers: { Authorization: `Bearer ${shopAToken}` },
    });
    expect(qrSvgRes.status).toBe(200);
    expect(qrSvgRes.headers.get('content-type')).toContain('image/svg+xml');
    expect(qrSvgRes.headers.get('content-disposition')).toContain(`${shopACode}-quick-qr.svg`);
    const svgText = await qrSvgRes.text();
    expect(svgText).toContain('<svg');

    // 4. Poster PDF export (A4 and A5)
    const posterA4Res = await fetch(`${baseUrl}/api/shop/poster-pdf?size=a4`, {
      headers: { Authorization: `Bearer ${shopAToken}` },
    });
    expect(posterA4Res.status).toBe(200);
    expect(posterA4Res.headers.get('content-type')).toContain('application/pdf');
    expect(posterA4Res.headers.get('content-disposition')).toContain(`${shopACode}-quick-poster.pdf`);
    const posterA4Doc = await PDFDocument.load(Buffer.from(await posterA4Res.arrayBuffer()));
    expect(posterA4Doc.getPageCount()).toBe(1);

    const posterA5Res = await fetch(`${baseUrl}/api/shop/poster-pdf?size=a5`, {
      headers: { Authorization: `Bearer ${shopAToken}` },
    });
    expect(posterA5Res.status).toBe(200);
    const posterA5Doc = await PDFDocument.load(Buffer.from(await posterA5Res.arrayBuffer()));
    expect(posterA5Doc.getPageCount()).toBe(1);
    const a5Size = posterA5Doc.getPage(0).getSize();
    expect(Math.round(a5Size.width)).toBe(420);
    expect(Math.round(a5Size.height)).toBe(595);
  });
});
