import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { getDeliveryFeeQuote } from '../../../backend/api/src/delivery-pricing.ts';
import { api } from '../../../frontend/src/services/api-client.ts';
import { assertDestructiveTestAllowed } from '../lib/probe.ts';

const originalFetch = globalThis.fetch;
const originalGlobals = ['window', 'localStorage', 'sessionStorage'].map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)],
);

function createStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
    key: (index) => Array.from(values.keys())[index] ?? null,
    get length() {
      return values.size;
    },
  };
}

function makeOrder(id, createdAt) {
  return {
    id: `PJ-${id}`,
    numeric_id: id,
    order_number: `PJ-${id}`,
    customer: { name: 'Test customer', email: 'test@example.com' },
    createdAt,
    total: 100,
    total_cents: 10000,
    status: 'pending',
    items: [],
  };
}

after(() => {
  globalThis.fetch = originalFetch;
  for (const [key, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test('destructive tests refuse to run without both opt-ins', () => {
  const oldAllow = process.env.SHOP_ALLOW_DESTRUCTIVE_TESTS;
  const oldArgv = process.argv;
  delete process.env.SHOP_ALLOW_DESTRUCTIVE_TESTS;
  process.argv = process.argv.filter((arg) => arg !== '--confirm-destructive');

  try {
    assert.throws(assertDestructiveTestAllowed, /SHOP_ALLOW_DESTRUCTIVE_TESTS=1/);
  } finally {
    if (oldAllow === undefined) delete process.env.SHOP_ALLOW_DESTRUCTIVE_TESTS;
    else process.env.SHOP_ALLOW_DESTRUCTIVE_TESTS = oldAllow;
    process.argv = oldArgv;
  }
});

test('delivery estimates are read from the database rate table', async () => {
  let queriedWilaya;
  const quote = await getDeliveryFeeQuote(
    {
      query: async (sql, values) => {
        assert.match(sql, /FROM delivery_rates/);
        queriedWilaya = values[0];
        return {
          rows: [{
            fee_cents: 50000,
            delivery_fee_note:
              'Delivery estimates are based on distance from Algiers and may be confirmed by the courier before dispatch.',
          }],
        };
      },
    },
    '16',
  );

  assert.equal(queriedWilaya, '16');
  assert.equal(quote.delivery_fee_cents, 50000);
});

test('admin order retrieval follows cursor pages beyond the first 500', async () => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: createStorage(),
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: createStorage(),
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { setTimeout, clearTimeout },
  });

  const firstPage = Array.from({ length: 500 }, (_, index) =>
    makeOrder(
      1000 - index,
      new Date(Date.UTC(2025, 0, 1, 0, 0, 1000 - index)).toISOString(),
    ),
  );
  const secondPage = [
    makeOrder(500, new Date(Date.UTC(2025, 0, 1, 0, 0, 500)).toISOString()),
    makeOrder(499, new Date(Date.UTC(2025, 0, 1, 0, 0, 499)).toISOString()),
  ];
  const requestedUrls = [];

  globalThis.fetch = async (input) => {
    const url = new URL(String(input), 'http://localhost');
    requestedUrls.push(url);
    const orders = requestedUrls.length === 1 ? firstPage : secondPage;
    return new Response(JSON.stringify({ orders }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const orders = await api.getAdminOrders();

  assert.equal(orders.length, 502);
  assert.equal(requestedUrls.length, 2);
  assert.equal(requestedUrls[0].searchParams.get('limit'), '500');
  assert.equal(requestedUrls[1].searchParams.get('before_id'), '501');
  assert.equal(
    requestedUrls[1].searchParams.get('before_created_at'),
    firstPage[firstPage.length - 1].createdAt,
  );
});
