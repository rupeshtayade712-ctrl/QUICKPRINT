/**
 * Permanent QR code (PNG >=1200px, SVG) and A4/A5 Poster PDF generation for QUICK.
 * Always reads PUBLIC_BASE_URL from environment and never auto-detects preview hosts.
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import type { ShopRow } from './db.ts';

export interface QrUrlMeta {
  baseUrl: string;
  encodedUrl: string;
  displayShortUrl: string;
  isTemporary: boolean;
}

const TEMP_HOST_PATTERN = /localhost|-dev-|preview|\.run\.app|replit/i;

export function getPublicQrMeta(shopCode: string): QrUrlMeta {
  const configured = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const baseUrl = configured || 'http://localhost:3000';
  const encodedUrl = `${baseUrl}/s/${shopCode}`;
  const displayShortUrl = encodedUrl.replace(/^https?:\/\//i, '');
  const isTemporary = !configured || TEMP_HOST_PATTERN.test(baseUrl);

  return {
    baseUrl,
    encodedUrl,
    displayShortUrl,
    isTemporary,
  };
}

export async function generateQrPngBuffer(encodedUrl: string): Promise<Buffer> {
  return QRCode.toBuffer(encodedUrl, {
    type: 'png',
    width: 1200,
    margin: 4,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#0B1B3A',
      light: '#FFFFFF',
    },
  });
}

export async function generateQrSvgString(encodedUrl: string): Promise<string> {
  return QRCode.toString(encodedUrl, {
    type: 'svg',
    margin: 4,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#0B1B3A',
      light: '#FFFFFF',
    },
  });
}

export async function generatePosterPdfBuffer(
  shop: ShopRow,
  meta: QrUrlMeta,
  size: 'a4' | 'a5' = 'a4'
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const dims: [number, number] = size === 'a5' ? [419.53, 595.28] : [595.28, 841.89];
  const page = doc.addPage(dims);
  const [pageW, pageH] = dims;
  const scale = size === 'a5' ? 0.7 : 1;

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);

  const navy = rgb(11 / 255, 27 / 255, 58 / 255);
  const blue = rgb(11 / 255, 111 / 255, 194 / 255);
  const slate = rgb(100 / 255, 116 / 255, 139 / 255);
  const border = rgb(226 / 255, 232 / 255, 240 / 255);
  const lightBg = rgb(248 / 255, 250 / 255, 252 / 255);

  // White background + subtle inner border
  page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: rgb(1, 1, 1) });
  const pad = 34 * scale;
  page.drawRectangle({
    x: pad,
    y: pad,
    width: pageW - pad * 2,
    height: pageH - pad * 2,
    borderColor: border,
    borderWidth: 1.5,
  });

  const drawCentered = (text: string, y: number, fontSize: number, font = fontBold, color = navy) => {
    const w = font.widthOfTextAtSize(text, fontSize);
    page.drawText(text, { x: (pageW - w) / 2, y, size: fontSize, font, color });
  };

  let cursorY = pageH - 76 * scale;
  drawCentered('SCAN. UPLOAD. COLLECT.', cursorY, 15 * scale, fontBold, blue);
  cursorY -= 20 * scale;
  drawCentered('Powered by QUICK', cursorY, 11 * scale, fontRegular, slate);

  cursorY -= 44 * scale;
  drawCentered(shop.name.slice(0, 36), cursorY, 28 * scale, fontBold, navy);
  cursorY -= 24 * scale;
  drawCentered(`Shop Code: ${shop.code}`, cursorY, 13 * scale, fontBold, slate);

  // Embedded 1200px QR PNG (~9cm -> 255pt on A4)
  const qrSize = 248 * scale;
  const qrBuffer = await generateQrPngBuffer(meta.encodedUrl);
  const qrImage = await doc.embedPng(qrBuffer);
  cursorY -= qrSize + 24 * scale;
  page.drawImage(qrImage, {
    x: (pageW - qrSize) / 2,
    y: cursorY,
    width: qrSize,
    height: qrSize,
  });

  cursorY -= 26 * scale;
  drawCentered(meta.displayShortUrl, cursorY, 13 * scale, fontBold, blue);
  cursorY -= 20 * scale;
  drawCentered(
    `No phone camera? Open the QUICK website and enter shop code ${shop.code}.`,
    cursorY,
    10.5 * scale,
    fontRegular,
    slate
  );

  // 3-step strip
  cursorY -= 48 * scale;
  const boxW = pageW - pad * 2 - 40 * scale;
  const boxX = (pageW - boxW) / 2;
  page.drawRectangle({
    x: boxX,
    y: cursorY - 14 * scale,
    width: boxW,
    height: 44 * scale,
    color: lightBg,
    borderColor: border,
    borderWidth: 1,
  });
  drawCentered(
    '1. Scan the QR     |     2. Upload your PDF     |     3. Collect & pay at counter',
    cursorY + 3 * scale,
    10.5 * scale,
    fontBold,
    navy
  );

  // Price strip
  cursorY -= 48 * scale;
  const priceText = `B&W Rs ${shop.bw_price_per_page}/page   ·   Colour Rs ${shop.color_price_per_page}/page   ·   Pay Cash or UPI at counter`;
  drawCentered(priceText, cursorY, 11.5 * scale, fontBold, navy);

  // Footer
  if (shop.phone) {
    drawCentered(`Shop Phone: ${shop.phone}`, pad + 20 * scale, 10.5 * scale, fontRegular, slate);
  }

  return doc.save();
}
