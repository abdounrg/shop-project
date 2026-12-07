import type {
  AdminCustomer,
  AuditReport,
  AuthUser,
  CartState,
  ClusterTelemetry,
  FulfillmentDetails,
  HopTrace,
  Order,
  OrderStatus,
  Product,
  ProductReview,
  SupportCategory,
  SupportTicket,
  StorefrontNewsItem,
} from '../types';

const STORAGE_KEYS = {
  token: 'pixel-jinx:jwt:v3',
  user: 'pixel-jinx:user:v3',
  lastWriteLsn: 'pixel-jinx:last-write-lsn:v3',
  checkoutIkey: 'pixel-jinx:checkout-ikey:v3',
} as const;

export class ApiProblemError extends Error {
  readonly status: number;
  readonly type: string;
  readonly title: string;
  readonly detail: string;
  readonly extra: Record<string, unknown>;

  constructor(
    status: number,
    type: string,
    title: string,
    detail: string,
    extra: Record<string, unknown> = {},
  ) {
    super(detail || title);
    this.status = status;
    this.type = type;
    this.title = title;
    this.detail = detail;
    this.extra = extra;
  }
}

interface StoredIdempotencyTicket {
  key: string;
  snapshotHash: string;
}

function comparePgLsn(a: string, b: string): number {
  const parse = (s: string) => {
    const [hi, lo] = s.split('/');
    return (BigInt(`0x${hi || '0'}`) << 32n) | BigInt(`0x${lo || '0'}`);
  };
  try {
    const va = parse(a);
    const vb = parse(b);
    return va > vb ? 1 : va < vb ? -1 : 0;
  } catch {
    return 0;
  }
}

type HopListener = (trace: HopTrace) => void;
type ModeListener = (degraded: boolean) => void;

class DistributedApiClient {
  private hopListeners = new Set<HopListener>();
  private modeListeners = new Set<ModeListener>();

  onHop(fn: HopListener): () => void {
    this.hopListeners.add(fn);
    return () => this.hopListeners.delete(fn);
  }

  onModeChange(fn: ModeListener): () => void {
    this.modeListeners.add(fn);
    return () => this.modeListeners.delete(fn);
  }

  getToken(): string | null {
    return localStorage.getItem(STORAGE_KEYS.token);
  }

  getStoredUser(): AuthUser | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.user);
      return raw ? (JSON.parse(raw) as AuthUser) : null;
    } catch {
      return null;
    }
  }

  setSession(token: string | null, user: AuthUser | null): void {
    if (token && user) {
      localStorage.setItem(STORAGE_KEYS.token, token);
      localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(user));
    } else {
      localStorage.removeItem(STORAGE_KEYS.token);
      localStorage.removeItem(STORAGE_KEYS.user);
    }
  }

  getLastWriteLsn(): string | null {
    return sessionStorage.getItem(STORAGE_KEYS.lastWriteLsn);
  }

  private recordWriteLsn(lsn: string | null): void {
    if (!lsn) return;
    const prev = this.getLastWriteLsn();
    if (!prev || comparePgLsn(lsn, prev) > 0) {
      sessionStorage.setItem(STORAGE_KEYS.lastWriteLsn, lsn);
    }
  }

  /**
   * Generates ONE deterministic UUIDv4 Idempotency-Key per cart snapshot and persists
   * it in sessionStorage across double-clicks, page reloads, or 503 failover retries.
   * Cleared ONLY after confirmed order (201 or 200 replayed) or cart modification.
   */
  getOrCreateCheckoutIdempotencyKey(
    cart: CartState,
    fulfillment?: FulfillmentDetails,
  ): string {
    const snapshotHash = JSON.stringify({
      items: cart.items
        .map((i) => ({ p: i.product_id, q: i.quantity }))
        .sort((a, b) => a.p - b.p),
      total_cents: cart.total_cents,
      fulfillment: fulfillment ?? null,
    });

    try {
      const raw = sessionStorage.getItem(STORAGE_KEYS.checkoutIkey);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredIdempotencyTicket;
        if (parsed.snapshotHash === snapshotHash && parsed.key) {
          return parsed.key;
        }
      }
    } catch {
      // ignore malformed storage
    }

    const freshKey = crypto.randomUUID();
    const ticket: StoredIdempotencyTicket = { key: freshKey, snapshotHash };
    sessionStorage.setItem(STORAGE_KEYS.checkoutIkey, JSON.stringify(ticket));
    return freshKey;
  }

  clearCheckoutIdempotencyKey(): void {
    sessionStorage.removeItem(STORAGE_KEYS.checkoutIkey);
  }

  private async request<T>(
    method: string,
    path: string,
    options: {
      body?: unknown;
      headers?: Record<string, string>;
      silentHop?: boolean;
    } = {},
  ): Promise<{ data: T; trace: HopTrace }> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options.headers ?? {}),
    };

    const token = this.getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const minLsn = method === 'GET' ? this.getLastWriteLsn() : null;
    if (minLsn && method === 'GET') {
      headers['X-Min-LSN'] = minLsn;
    }

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const t0 = performance.now();
    const maxAttempts = method === 'GET' ? 3 : 1;
    let resp: Response;
    for (let attempt = 0; ; attempt += 1) {
      const controller = new AbortController();
      const timeout = method === 'GET'
        ? window.setTimeout(() => controller.abort(), 5000)
        : null;
      try {
        resp = await fetch(path, {
          method,
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: controller.signal,
        });
      } catch (error) {
        if (attempt + 1 >= maxAttempts) throw error;
        await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)));
        continue;
      } finally {
        if (timeout !== null) window.clearTimeout(timeout);
      }

      const retryableStatus = [429, 502, 503, 504].includes(resp.status);
      if (!retryableStatus || attempt + 1 >= maxAttempts) break;
      await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)));
    }
    const clientMs = Math.round((performance.now() - t0) * 10) / 10;

    const writeLsn = resp.headers.get('x-write-lsn');
    if (writeLsn) {
      this.recordWriteLsn(writeLsn);
    }

    const systemMode = resp.headers.get('x-system-mode') ?? undefined;
    if (systemMode) {
      this.modeListeners.forEach((fn) => fn(systemMode === 'degraded-read-only'));
    }

    const serverMs = Number(resp.headers.get('x-response-time-ms'));
    const trace: HopTrace = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      method,
      path,
      status: resp.status,
      durationMs: Number.isFinite(serverMs) && serverMs > 0 ? serverMs : clientMs,
      edgeRouter: resp.headers.get('x-edge-router') ?? undefined,
      lbNode: resp.headers.get('x-lb-node') ?? undefined,
      webNode:
        resp.headers.get('x-web-node') ??
        resp.headers.get('x-web-instance') ??
        undefined,
      appNode:
        resp.headers.get('x-app-node') ??
        resp.headers.get('x-app-instance') ??
        undefined,
      dbNode: resp.headers.get('x-db-node') ?? undefined,
      dbRole: resp.headers.get('x-db-role') ?? undefined,
      dbRoute: resp.headers.get('x-db-route') ?? undefined,
      dbLsn: resp.headers.get('x-db-lsn') ?? writeLsn ?? undefined,
      writeLsn: writeLsn ?? undefined,
      minLsnSent: minLsn ?? undefined,
      systemMode,
      requestId: resp.headers.get('x-request-id') ?? undefined,
      replayed: resp.headers.get('idempotent-replayed') === 'true',
    };

    if (!options.silentHop) {
      this.hopListeners.forEach((fn) => fn(trace));
    }

    if (!resp.ok) {
      let problem: Record<string, unknown> = {};
      try {
        problem = (await resp.json()) as Record<string, unknown>;
      } catch {
        // non-JSON error
      }
      if (
        problem.mode === 'degraded_read_only' ||
        problem.type === 'urn:shop:read-only-mode'
      ) {
        this.modeListeners.forEach((fn) => fn(true));
      }
      throw new ApiProblemError(
        resp.status,
        String(problem.type ?? 'urn:shop:http-error'),
        String(problem.title ?? `HTTP ${resp.status}`),
        String(problem.detail ?? `Request failed with status ${resp.status}`),
        problem,
      );
    }

    const data = (await resp.json()) as T;
    return { data, trace };
  }

  // --- Catalogue ---
  async getProducts(): Promise<Product[]> {
    const { data } = await this.request<{ products: Product[] }>('GET', '/api/products');
    return data.products;
  }

  async getStorefrontNews(): Promise<StorefrontNewsItem[]> {
    const { data } = await this.request<{ stories: StorefrontNewsItem[] }>(
      'GET',
      '/api/storefront-news',
    );
    return data.stories;
  }

  async getProductReviews(productId: number): Promise<{ count: number; average: number; reviews: ProductReview[] }> {
    const { data } = await this.request<{ count: number; average: number; reviews: ProductReview[] }>(
      'GET',
      `/api/reviews/products/${productId}`,
    );
    return data;
  }

  async submitProductReview(productId: number, payload: { rating: number; body: string }): Promise<ProductReview> {
    const { data } = await this.request<{ review: ProductReview }>(
      'POST',
      `/api/reviews/products/${productId}`,
      { body: payload },
    );
    return data.review;
  }

  async getSupportTickets(): Promise<SupportTicket[]> {
    const { data } = await this.request<{ tickets: SupportTicket[] }>('GET', '/api/support');
    return data.tickets;
  }

  async createSupportTicket(payload: { category: SupportCategory; subject: string; message: string; order_number?: string }): Promise<SupportTicket> {
    const { data } = await this.request<{ ticket: SupportTicket }>('POST', '/api/support', { body: payload });
    return data.ticket;
  }

  // --- Authentication & Profile ---
  async login(
    emailOrUsername: string,
    password: string,
  ): Promise<{ token: string; user: AuthUser }> {
    const { data } = await this.request<{ token: string; user: AuthUser }>(
      'POST',
      '/api/auth/login',
      { body: { email: emailOrUsername, password } },
    );
    this.setSession(data.token, data.user);
    return data;
  }

  async register(
    name: string,
    email: string,
    password: string,
  ): Promise<{ token: string; user: AuthUser }> {
    const { data } = await this.request<{ token: string; user: AuthUser }>(
      'POST',
      '/api/auth/register',
      { body: { name, email, password } },
    );
    this.setSession(data.token, data.user);
    return data;
  }

  async getMe(): Promise<AuthUser> {
    const { data } = await this.request<{ user: AuthUser }>('GET', '/api/auth/me');
    const token = this.getToken();
    if (token) this.setSession(token, data.user);
    return data.user;
  }

  async updateProfile(payload: {
    name: string;
    email: string;
    currentPassword: string;
    newPassword?: string;
  }): Promise<AuthUser> {
    const { data } = await this.request<{ token: string; user: AuthUser }>(
      'PUT',
      '/api/auth/profile',
      { body: payload },
    );
    this.setSession(data.token, data.user);
    return data.user;
  }

  // --- Idempotent Server-Backed Shopping Bag ---
  async getCart(): Promise<CartState> {
    const { data } = await this.request<CartState>('GET', '/api/cart');
    return data;
  }

  async setCartQuantity(productId: number, quantity: number): Promise<CartState> {
    const { data } =
      quantity <= 0
        ? await this.request<CartState>('DELETE', `/api/cart/${productId}`)
        : await this.request<CartState>('PUT', `/api/cart/${productId}`, {
            body: { quantity },
          });
    this.clearCheckoutIdempotencyKey();
    return data;
  }

  // --- Idempotent Claim-First Checkout & Orders ---
  async placeOrder(
    cart: CartState,
    explicitIdempotencyKey?: string,
    clearKeyOnSuccess = true,
    fulfillment?: FulfillmentDetails,
  ): Promise<{ order: Order; replayed: boolean; idempotencyKey: string; trace: HopTrace }> {
    const idempotencyKey =
      explicitIdempotencyKey ?? this.getOrCreateCheckoutIdempotencyKey(cart, fulfillment);
    const body = {
      expected_items: cart.items.map((item) => ({
        product_id: item.product_id,
        quantity: item.quantity,
      })),
      expected_total_cents: cart.total_cents,
      ...(fulfillment ? { fulfillment } : {}),
    };

    const { data, trace } = await this.request<{ replayed: boolean; order: Order }>(
      'POST',
      '/api/orders',
      {
        body,
        headers: { 'Idempotency-Key': idempotencyKey },
      },
    );

    if (clearKeyOnSuccess) {
      this.clearCheckoutIdempotencyKey();
    }
    return {
      order: { ...data.order, replayed: data.replayed },
      replayed: data.replayed,
      idempotencyKey,
      trace,
    };
  }

  async getMyOrders(): Promise<Order[]> {
    const { data } = await this.request<{ orders: Order[] }>('GET', '/api/orders');
    return data.orders;
  }

  async getDeliveryFeeQuote(
    wilayaCode: string,
  ): Promise<{ delivery_fee_cents: number; delivery_fee_note: string }> {
    const query = new URLSearchParams({ wilaya_code: wilayaCode });
    const { data } = await this.request<{
      delivery_fee_cents: number;
      delivery_fee_note: string;
    }>('GET', `/api/orders/delivery-fee?${query.toString()}`);
    return data;
  }

  // --- Admin Operations & Cryptographic Ledger Reconciliation ---
  async getAdminOrders(): Promise<Order[]> {
    const pageSize = 500;
    const orders: Order[] = [];
    let cursor: Order | null = null;

    while (true) {
      const query = new URLSearchParams({ limit: String(pageSize) });
      if (cursor) {
        if (!cursor.numeric_id) {
          throw new Error('The admin order page is missing its cursor ID.');
        }
        query.set('before_created_at', cursor.createdAt);
        query.set('before_id', String(cursor.numeric_id));
      }
      const { data } = await this.request<{ orders: Order[] }>(
        'GET',
        `/api/admin/orders?${query.toString()}`,
      );
      orders.push(...data.orders);
      if (data.orders.length < pageSize) return orders;
      cursor = data.orders[data.orders.length - 1];
    }
  }

  async updateAdminOrderStatus(
    orderId: number,
    status: OrderStatus,
    message?: string,
  ): Promise<void> {
    await this.request('PATCH', '/api/admin/orders/' + orderId + '/status', {
      body: { status, message },
    });
  }

  async getAdminCustomers(): Promise<AdminCustomer[]> {
    const { data } = await this.request<{ customers: AdminCustomer[] }>(
      'GET',
      '/api/admin/customers',
    );
    return data.customers;
  }

  async getAdminSupportTickets(): Promise<SupportTicket[]> {
    const { data } = await this.request<{ tickets: SupportTicket[] }>('GET', '/api/admin/support');
    return data.tickets;
  }

  async getAdminStorefrontNews(): Promise<StorefrontNewsItem[]> {
    const { data } = await this.request<{ stories: StorefrontNewsItem[] }>(
      'GET',
      '/api/admin/news',
    );
    return data.stories;
  }

  async importAdminStorefrontNews(
    stories: Array<Omit<StorefrontNewsItem, 'id'>>,
  ): Promise<StorefrontNewsItem[]> {
    const { data } = await this.request<{ stories: StorefrontNewsItem[] }>(
      'POST',
      '/api/admin/news/import-local',
      { body: { stories } },
    );
    return data.stories;
  }

  async createAdminStorefrontNews(
    story: Omit<StorefrontNewsItem, 'id'>,
  ): Promise<StorefrontNewsItem> {
    const { data } = await this.request<{ story: StorefrontNewsItem }>(
      'POST',
      '/api/admin/news',
      { body: story },
    );
    return data.story;
  }

  async updateAdminStorefrontNews(
    id: string,
    story: Omit<StorefrontNewsItem, 'id'>,
  ): Promise<StorefrontNewsItem> {
    const { data } = await this.request<{ story: StorefrontNewsItem }>(
      'PUT',
      `/api/admin/news/${id}`,
      { body: story },
    );
    return data.story;
  }

  async deleteAdminStorefrontNews(id: string): Promise<void> {
    await this.request('DELETE', `/api/admin/news/${id}`);
  }

  async reorderAdminStorefrontNews(ids: string[]): Promise<void> {
    await this.request('PUT', '/api/admin/news/order', { body: { ids } });
  }

  async updateAdminSupportTicket(id: number, payload: { status: SupportTicket['status']; admin_reply?: string }): Promise<SupportTicket> {
    const { data } = await this.request<{ ticket: SupportTicket }>('PATCH', `/api/admin/support/${id}`, { body: payload });
    return data.ticket;
  }

  async createProduct(payload: Partial<Product>): Promise<Product> {
    const { data } = await this.request<{ product: Product }>(
      'POST',
      '/api/admin/products',
      { body: payload },
    );
    return data.product;
  }

  async updateProduct(id: number, payload: Partial<Product>): Promise<Product> {
    const { data } = await this.request<{ product: Product }>(
      'PUT',
      `/api/admin/products/${id}`,
      { body: payload },
    );
    return data.product;
  }

  async adjustStock(id: number, delta: number): Promise<Product> {
    const { data } = await this.request<{ product: Product }>(
      'PATCH',
      `/api/admin/products/${id}/stock`,
      { body: { delta } },
    );
    return data.product;
  }

  async deleteProduct(id: number): Promise<void> {
    await this.request('DELETE', `/api/admin/products/${id}`);
  }

  async getAuditReport(): Promise<AuditReport> {
    const { data } = await this.request<AuditReport>(
      'GET',
      '/api/admin/audit?format=json',
    );
    return data;
  }

  async downloadAuditExport(format: 'csv' | 'json'): Promise<void> {
    const token = this.getToken();
    const resp = await fetch(`/api/admin/audit?format=${format}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) throw new Error(`Audit export failed (HTTP ${resp.status})`);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pixel-jinx-reconciliation-audit-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // --- Live Cluster Telemetry ---
  async getTelemetry(silentHop = true): Promise<ClusterTelemetry> {
    const { data } = await this.request<ClusterTelemetry>(
      'GET',
      '/api/system/telemetry',
      { silentHop },
    );
    this.modeListeners.forEach((fn) => fn(data.mode === 'degraded_read_only'));
    return data;
  }

  async runLoadBalancerBurst(count = 8): Promise<HopTrace[]> {
    const traces: HopTrace[] = [];
    await Promise.all(
      Array.from({ length: count }, async (_, i) => {
        const { trace } = await this.request<{ count: number }>(
          'GET',
          `/api/products?probe=${i + 1}`,
        );
        traces.push(trace);
      }),
    );
    return traces;
  }
}

export const api = new DistributedApiClient();
