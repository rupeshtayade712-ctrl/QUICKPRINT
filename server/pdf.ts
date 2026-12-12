/**
 * PDF validation, page counting, page-range trimming, and private file confinement.
 * Uses pdf-lib so uploaded files are verified as genuine readable PDFs.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { UPLOAD_DIR } from './db.ts';

export const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB

/**
 * Confines any stored filename strictly inside UPLOAD_DIR to prevent path traversal.
 */
export function resolvePrivatePdfPath(storedFilename: string): string | null {
  if (!storedFilename || typeof storedFilename !== 'string') return null;
  if (!/^[a-zA-Z0-9_-]+\.pdf$/.test(storedFilename)) return null;
  const resolved = path.resolve(UPLOAD_DIR, storedFilename);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) return null;
  return resolved;
}

export interface PdfValidationResult {
  valid: boolean;
  pageCount: number;
  error?: string;
}

/**
 * Verifies the %PDF- header and parses the document with pdf-lib to confirm
 * it is a valid, unencrypted PDF and obtain its real page count.
 */
export async function validateAndCountPdf(buffer: Buffer): Promise<PdfValidationResult> {
  if (!buffer || buffer.length === 0) {
    return { valid: false, pageCount: 0, error: 'Uploaded file is empty.' };
  }
  if (buffer.length > MAX_PDF_BYTES) {
    return { valid: false, pageCount: 0, error: 'File exceeds the 20 MB size limit.' };
  }

  const head = buffer.subarray(0, 1024).toString('latin1');
  if (!head.includes('%PDF-')) {
    return { valid: false, pageCount: 0, error: 'Invalid file format. Only valid PDF documents are accepted.' };
  }

  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    const pageCount = doc.getPageCount();
    if (pageCount < 1) {
      return { valid: false, pageCount: 0, error: 'PDF contains zero pages.' };
    }
    return { valid: true, pageCount };
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('encrypt')) {
      return {
        valid: false,
        pageCount: 0,
        error: 'Password-protected or encrypted PDFs cannot be printed. Please remove the password first.',
      };
    }
    return { valid: false, pageCount: 0, error: 'Could not read PDF structure. File may be corrupted.' };
  }
}

/**
 * Saves an already-validated PDF buffer under a random UUID filename in private storage.
 */
export function savePrivatePdf(buffer: Buffer): string {
  const filename = `${crypto.randomUUID()}.pdf`;
  const destPath = resolvePrivatePdfPath(filename);
  if (!destPath) {
    throw new Error('Failed to generate safe storage path.');
  }
  fs.writeFileSync(destPath, buffer);
  return filename;
}

/**
 * Builds a new PDF containing ONLY the selected 1-indexed pages in order.
 */
export async function trimPdfToPages(storedFilename: string, pages1Indexed: number[]): Promise<Uint8Array> {
  const fullPath = resolvePrivatePdfPath(storedFilename);
  if (!fullPath || !fs.existsSync(fullPath)) {
    throw new Error('Order PDF file is no longer available on disk.');
  }

  const rawBytes = fs.readFileSync(fullPath);
  const srcDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: false });
  const total = srcDoc.getPageCount();

  const indices = pages1Indexed
    .map((p) => p - 1)
    .filter((idx) => idx >= 0 && idx < total);

  if (indices.length === 0) {
    throw new Error('No valid pages selected for printing.');
  }

  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, indices);
  for (const page of copied) {
    outDoc.addPage(page);
  }
  return outDoc.save();
}

/**
 * Permanently deletes a stored private PDF from disk if it exists.
 */
export function deletePrivatePdf(storedFilename: string | null | undefined): boolean {
  if (!storedFilename) return false;
  const fullPath = resolvePrivatePdfPath(storedFilename);
  if (!fullPath) return false;
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
    return true;
  }
  return false;
}
