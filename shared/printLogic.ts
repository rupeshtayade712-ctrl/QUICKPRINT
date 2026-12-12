/**
 * Shared domain logic for QUICK print queue.
 * Used by both Express backend and React frontend, and verified by Vitest.
 */

export const ORDER_STATUSES = [
  'Pending',
  'Approved',
  'Printed',
  'Collected',
  'Rejected',
  'Cancelled',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type ColorMode = 'bw' | 'color';
export type PrintSides = 'single' | 'double';
export type PaymentMethod = 'Cash' | 'UPI';

export const CLOSED_STATUSES: readonly OrderStatus[] = [
  'Collected',
  'Rejected',
  'Cancelled',
];

export const EDITABLE_STATUSES: readonly OrderStatus[] = [
  'Pending',
  'Approved',
];

export const PRINTABLE_STATUSES: readonly OrderStatus[] = [
  'Approved',
];

/**
 * Explicit state machine for allowed order status transitions.
 */
export const VALID_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  Pending: ['Approved', 'Rejected', 'Cancelled'],
  Approved: ['Printed', 'Rejected'],
  Printed: ['Collected'],
  Collected: [],
  Rejected: [],
  Cancelled: [],
};

export function canTransitionStatus(from: OrderStatus, to: OrderStatus): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isClosedStatus(status: OrderStatus): boolean {
  return CLOSED_STATUSES.includes(status);
}

export function canEditOrder(status: OrderStatus): boolean {
  return EDITABLE_STATUSES.includes(status);
}

export function canPrintOrder(status: OrderStatus): boolean {
  return status === 'Approved';
}

export function canReprintOrder(status: OrderStatus): boolean {
  return status === 'Printed';
}

export interface PageRangeResult {
  valid: boolean;
  pages: number[];
  normalizedRange: string;
  error?: string;
}

/**
 * Parses and validates a customer page-range string (e.g. "all" or "1-3, 5, 8-10")
 * against the real PDF page count extracted on the server.
 */
export function parsePageRange(rawInput: string, totalPages: number): PageRangeResult {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    return { valid: false, pages: [], normalizedRange: '', error: 'Document has no readable pages.' };
  }

  const trimmed = (rawInput || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'all') {
    const allPages = Array.from({ length: totalPages }, (_, idx) => idx + 1);
    return {
      valid: true,
      pages: allPages,
      normalizedRange: totalPages === 1 ? '1' : `1-${totalPages}`,
    };
  }

  const tokens = trimmed.split(',').map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) {
    return { valid: false, pages: [], normalizedRange: '', error: 'Enter "all" or page numbers like 1-3,5.' };
  }

  const selectedSet = new Set<number>();
  const orderedPages: number[] = [];

  for (const token of tokens) {
    const singleMatch = /^(\d+)$/.exec(token);
    if (singleMatch) {
      const page = Number(singleMatch[1]);
      if (page < 1 || page > totalPages) {
        return {
          valid: false,
          pages: [],
          normalizedRange: '',
          error: `Page ${page} is out of range (PDF has ${totalPages} page${totalPages === 1 ? '' : 's'}).`,
        };
      }
      if (!selectedSet.has(page)) {
        selectedSet.add(page);
        orderedPages.push(page);
      }
      continue;
    }

    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start < 1 || end > totalPages) {
        return {
          valid: false,
          pages: [],
          normalizedRange: '',
          error: `Range ${start}-${end} is out of range (1-${totalPages}).`,
        };
      }
      if (start > end) {
        return {
          valid: false,
          pages: [],
          normalizedRange: '',
          error: `Invalid range ${start}-${end}: start page must be less than or equal to end page.`,
        };
      }
      for (let p = start; p <= end; p++) {
        if (!selectedSet.has(p)) {
          selectedSet.add(p);
          orderedPages.push(p);
        }
      }
      continue;
    }

    return {
      valid: false,
      pages: [],
      normalizedRange: '',
      error: `Invalid token "${token}". Use formats like 1-3, 5.`,
    };
  }

  if (orderedPages.length === 0) {
    return { valid: false, pages: [], normalizedRange: '', error: 'Select at least 1 page to print.' };
  }

  return {
    valid: true,
    pages: orderedPages,
    normalizedRange: trimmed,
  };
}

export interface PriceInput {
  selectedPageCount: number;
  copies: number;
  colorMode: ColorMode;
  sides: PrintSides;
  bwPricePerPage: number;
  colorPricePerPage: number;
  doubleSideDiscountPercent?: number;
}

/**
 * Calculates total order price in INR (₹), including optional double-sided discount %.
 */
export function calculatePrintPrice(input: PriceInput): number {
  const pages = Math.max(0, Math.floor(input.selectedPageCount));
  const copies = Math.max(1, Math.floor(input.copies));
  const baseRate = input.colorMode === 'color' ? input.colorPricePerPage : input.bwPricePerPage;
  const discountPct =
    input.sides === 'double'
      ? Math.max(0, Math.min(80, Number(input.doubleSideDiscountPercent ?? 0)))
      : 0;
  const multiplier = 1 - discountPct / 100;
  const raw = pages * copies * Math.max(0, baseRate) * multiplier;
  return Math.round(raw * 100) / 100;
}

/**
 * Validates a 10-digit Indian mobile number.
 */
export function normalizeAndValidatePhone(rawPhone: string): { valid: boolean; normalized: string; error?: string } {
  const digits = (rawPhone || '').replace(/[\s\-()]/g, '');
  if (!/^\d{10}$/.test(digits)) {
    return {
      valid: false,
      normalized: digits,
      error: 'Enter a valid 10-digit mobile number.',
    };
  }
  return { valid: true, normalized: digits };
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}
