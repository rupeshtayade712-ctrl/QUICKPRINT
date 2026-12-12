/**
 * API client for QUICK with in-memory session token and automatic CSRF protection.
 */
import type {
  CustomerOrderView,
  DashboardOrdersResponse,
  PublicShopInfo,
  ShopOrder,
  ShopProfile,
  ShopkeeperUser,
} from '../types';

let memoryAuthToken: string | null = null;
let cachedCsrfToken: string | null = null;

export function setMemoryAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getMemoryAuthToken(): string | null {
  return memoryAuthToken;
}

async function getCsrfToken(): Promise<string> {
  if (cachedCsrfToken) return cachedCsrfToken;
  const res = await fetch('/api/auth/csrf', { credentials: 'include' });
  const data = await res.json();
  cachedCsrfToken = data.csrfToken;
  return cachedCsrfToken!;
}

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});

  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const csrf = await getCsrfToken();
    headers.set('X-CSRF-Token', csrf);
  }

  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 403 && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    cachedCsrfToken = null;
    const fresh = await getCsrfToken();
    headers.set('X-CSRF-Token', fresh);
    const retryRes = await fetch(url, { ...options, headers, credentials: 'include' });
    const retryBody = await retryRes.json().catch(() => ({}));
    if (!retryRes.ok) {
      const err = new Error(retryBody.error || 'Request failed') as Error & { status?: number; data?: unknown };
      err.status = retryRes.status;
      err.data = retryBody;
      throw err;
    }
    return retryBody as T;
  }

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || 'Request failed') as Error & { status?: number; data?: unknown };
    err.status = res.status;
    err.data = body;
    throw err;
  }
  return body as T;
}

export const api = {
  async me(): Promise<{ user: ShopkeeperUser; shop: ShopProfile }> {
    return requestJson('/api/auth/me');
  },

  async register(payload: {
    name: string;
    email: string;
    password: string;
    shopName: string;
    shopAddress: string;
    shopPhone: string;
    bwPricePerPage: number;
    colorPricePerPage: number;
    doubleSideDiscountPercent?: number;
  }): Promise<{ token: string; user: ShopkeeperUser; shop: ShopProfile }> {
    const res = await requestJson<{ token: string; user: ShopkeeperUser; shop: ShopProfile }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setMemoryAuthToken(res.token);
    return res;
  },

  async login(payload: {
    shopCode: string;
    password: string;
  }): Promise<{ token: string; user: ShopkeeperUser; shop: ShopProfile }> {
    const res = await requestJson<{ token: string; user: ShopkeeperUser; shop: ShopProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setMemoryAuthToken(res.token);
    return res;
  },

  async logout(): Promise<void> {
    await requestJson('/api/auth/logout', { method: 'POST' });
    setMemoryAuthToken(null);
  },

  async updateShop(payload: Partial<ShopProfile>): Promise<{ shop: ShopProfile }> {
    return requestJson('/api/shop', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async fetchQrMeta(): Promise<import('../types').QrUrlMeta> {
    return requestJson('/api/shop/qr-meta');
  },

  async fetchQrBlobUrl(format: 'png' | 'svg' = 'png'): Promise<string> {
    const headers = new Headers();
    if (memoryAuthToken) headers.set('Authorization', `Bearer ${memoryAuthToken}`);
    const res = await fetch(`/api/shop/qr?format=${format}`, { headers, credentials: 'include' });
    if (!res.ok) throw new Error('Unable to load QR code.');
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async fetchPosterPdfBlobUrl(size: 'a4' | 'a5' = 'a4'): Promise<string> {
    const headers = new Headers();
    if (memoryAuthToken) headers.set('Authorization', `Bearer ${memoryAuthToken}`);
    const res = await fetch(`/api/shop/poster-pdf?size=${size}`, { headers, credentials: 'include' });
    if (!res.ok) throw new Error('Unable to generate poster PDF.');
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async listOrders(params?: {
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<DashboardOrdersResponse> {
    const sp = new URLSearchParams();
    if (params?.status) sp.set('status', params.status);
    if (params?.search) sp.set('search', params.search);
    if (params?.page) sp.set('page', String(params.page));
    if (params?.limit) sp.set('limit', String(params.limit));
    const qs = sp.toString();
    return requestJson(`/api/orders${qs ? `?${qs}` : ''}`);
  },

  async editOrder(
    id: number,
    payload: { colorMode: 'bw' | 'color'; sides: 'single' | 'double'; pageRange: string; copies: number; note?: string }
  ): Promise<{ order: ShopOrder }> {
    return requestJson(`/api/orders/${id}/edit`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async approveOrder(id: number): Promise<{ order: ShopOrder }> {
    return requestJson(`/api/orders/${id}/approve`, { method: 'POST' });
  },

  async rejectOrder(id: number, reason: string): Promise<{ order: ShopOrder }> {
    return requestJson(`/api/orders/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async printOrder(id: number): Promise<{ order: ShopOrder }> {
    return requestJson(`/api/orders/${id}/print`, { method: 'POST' });
  },

  async reprintOrder(id: number): Promise<{ order: ShopOrder }> {
    return requestJson(`/api/orders/${id}/reprint`, {
      method: 'POST',
      body: JSON.stringify({ confirmReprint: true }),
    });
  },

  async fetchPreviewPdfBlobUrl(id: number, pageRange: string): Promise<string> {
    const headers = new Headers();
    if (memoryAuthToken) headers.set('Authorization', `Bearer ${memoryAuthToken}`);
    const res = await fetch(
      `/api/orders/${id}/preview-pdf?pageRange=${encodeURIComponent(pageRange)}`,
      { headers, credentials: 'include' }
    );
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || 'Could not load PDF preview.');
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async fetchTrimmedPdfBlobUrl(id: number): Promise<string> {
    const headers = new Headers();
    if (memoryAuthToken) headers.set('Authorization', `Bearer ${memoryAuthToken}`);
    const res = await fetch(`/api/orders/${id}/print-pdf`, { headers, credentials: 'include' });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || 'Could not load trimmed PDF.');
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async markOrderCollected(id: number, paymentMethod: 'Cash' | 'UPI'): Promise<{ order: ShopOrder }> {
    return requestJson(`/api/orders/${id}/collect`, {
      method: 'POST',
      body: JSON.stringify({ paymentMethod }),
    });
  },

  // Public customer endpoints
  async getPublicShop(code: string): Promise<PublicShopInfo> {
    return requestJson(`/api/public/shops/${encodeURIComponent(code)}`);
  },

  async inspectPdf(code: string, file: File): Promise<{ pageCount: number; fileSizeBytes: number; originalFilename: string }> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`/api/public/shops/${encodeURIComponent(code)}/inspect-pdf`, {
      method: 'POST',
      body: form,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Could not read PDF file.');
    return body;
  },

  async submitCustomerOrder(
    code: string,
    payload: {
      file: File;
      customerName: string;
      customerPhone: string;
      colorMode: 'bw' | 'color';
      sides: 'single' | 'double';
      pageRange: string;
      copies: number;
      paymentPreference: 'Cash' | 'UPI';
    }
  ): Promise<{ secretToken: string; orderNumber: string; status: string; totalPriceInr: number }> {
    const form = new FormData();
    form.append('file', payload.file);
    form.append('customerName', payload.customerName);
    form.append('customerPhone', payload.customerPhone);
    form.append('colorMode', payload.colorMode);
    form.append('sides', payload.sides);
    form.append('pageRange', payload.pageRange);
    form.append('copies', String(payload.copies));
    form.append('paymentPreference', payload.paymentPreference);

    const res = await fetch(`/api/public/shops/${encodeURIComponent(code)}/orders`, {
      method: 'POST',
      body: form,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Failed to submit print order.');
    return body;
  },

  async getPublicOrder(token: string): Promise<CustomerOrderView> {
    return requestJson(`/api/public/orders/${encodeURIComponent(token)}`);
  },

  async cancelPublicOrder(token: string): Promise<CustomerOrderView> {
    const res = await fetch(`/api/public/orders/${encodeURIComponent(token)}/cancel`, {
      method: 'POST',
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Unable to cancel order.');
    return body;
  },
};
