import type { ColorMode, OrderStatus, PaymentMethod, PrintSides } from '../shared/printLogic';

export interface ShopkeeperUser {
  id: number;
  name: string;
  email: string;
  created_at: string;
}

export interface ShopProfile {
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

export interface PublicShopInfo {
  code: string;
  name: string;
  address: string;
  phone: string;
  bwPricePerPage: number;
  colorPricePerPage: number;
  doubleSideDiscountPercent: number;
  acceptingOrders: boolean;
}

export interface QrUrlMeta {
  baseUrl: string;
  encodedUrl: string;
  displayShortUrl: string;
  isTemporary: boolean;
}

export interface AuditLogItem {
  id?: number;
  actorType: 'shopkeeper' | 'customer' | 'system';
  actorLabel: string;
  action: string;
  details: string;
  createdAt: string;
}

export interface ShopOrder {
  id: number;
  shopId: number;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  originalFilename: string;
  hasFile: boolean;
  fileSizeBytes: number;
  totalPdfPages: number;
  colorMode: ColorMode;
  sides: PrintSides;
  pageRange: string;
  selectedPageCount: number;
  copies: number;
  totalPriceInr: number;
  paymentPreference: PaymentMethod;
  paymentReceivedMethod: PaymentMethod | null;
  status: OrderStatus;
  shopEdited: boolean;
  shopModifiedNote: string | null;
  rejectionReason: string | null;
  printCount: number;
  printedAt: string | null;
  fileDeletedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  auditLogs: AuditLogItem[];
}

export interface DashboardOrdersResponse {
  orders: ShopOrder[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  stats: {
    pending: number;
    ready: number;
    printedToday: number;
    todaysEarningsInr: number;
    pendingCollectionInr: number;
  };
}

export interface CustomerOrderView {
  orderNumber: string;
  secretToken: string;
  customerName: string;
  customerPhone: string;
  originalFilename: string;
  totalPdfPages: number;
  colorMode: ColorMode;
  sides: PrintSides;
  pageRange: string;
  selectedPageCount: number;
  copies: number;
  totalPriceInr: number;
  paymentPreference: PaymentMethod;
  paymentReceivedMethod: PaymentMethod | null;
  status: OrderStatus;
  shopEdited: boolean;
  shopModifiedNote: string | null;
  rejectionReason: string | null;
  queuePosition: number | null;
  queueLength: number;
  fileDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  shop: PublicShopInfo;
  timeline: AuditLogItem[];
}
