import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { CACHE_KEY, readCachedMarket, saveMarketIfNotOlder, type KeyValueStorage } from './cache.ts';
import {
  fetchMarket,
  HttpStatusError,
  MARKET_URL,
  NetworkError,
  TimeoutError,
  type FetchLike,
} from './fetch.ts';
import { loadCachedMarket, refreshMarket } from './load.ts';
import { InvalidMarketDataError, parseMarketSnapshot, UnsupportedSchemaError } from './schema.ts';

function fixture(generatedAt?: string): any {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/market.v4.json', import.meta.url), 'utf8'));
  if (generatedAt !== undefined) raw.generated_at = generatedAt;
  return raw;
}

const OLDER = '2026-12-01T18:00:00+03:00';
const NEWER = '2026-12-02T10:00:00+03:00';

class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>();
  async getItem(key: string): Promise<string | null> {
    return this.items.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    this.items.set(key, value);
  }
}

function storageWith(raw: unknown, savedAt = '2026-12-01T19:00:00.000Z'): MemoryStorage {
  const storage = new MemoryStorage();
  storage.items.set(CACHE_KEY, JSON.stringify({ savedAt, raw }));
  return storage;
}

type Call = { url: string; init: Parameters<FetchLike>[1] };

/** A fetch that answers with `body` (JSON-encoded unless a string) and records its calls. */
function fakeFetch(body: unknown, status = 200): FetchLike & { calls: Call[] } {
  const calls: Call[] = [];
  const fn = async (url: string, init: Call['init']) => {
    calls.push({ url, init });
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    };
  };
  return Object.assign(fn, { calls });
}

/** A fetch that never answers on its own and rejects like the platform's when aborted. */
const hangingFetch: FetchLike = (_url, { signal }) =>
  new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });

// fetch.ts

test('fetches the public URL and reads the snapshot', async () => {
  const fetch = fakeFetch(fixture(NEWER));
  const result = await fetchMarket({ fetch });
  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0].url, MARKET_URL);
  assert.equal(MARKET_URL, 'https://omertekin2002.github.io/futuresyield/data/market.json');
  assert.ok(fetch.calls[0].init.signal instanceof AbortSignal);
  assert.equal(result.snapshot.generatedAt, NEWER);
  assert.equal((result.raw as any).generated_at, NEWER);
});

test('a request with no answer times out with TimeoutError and is aborted', async () => {
  let signal: AbortSignal | undefined;
  const fetch: FetchLike = (url, init) => {
    signal = init.signal;
    return hangingFetch(url, init);
  };
  await assert.rejects(fetchMarket({ fetch, timeoutMs: 20 }), TimeoutError);
  assert.equal(signal?.aborted, true);
});

test('times out even when the fetch ignores the abort signal', async () => {
  const fetch: FetchLike = () => new Promise(() => {});
  await assert.rejects(fetchMarket({ fetch, timeoutMs: 20 }), TimeoutError);
});

test('a failed request is a NetworkError', async () => {
  const fetch: FetchLike = async () => {
    throw new TypeError('Network request failed');
  };
  await assert.rejects(fetchMarket({ fetch }), (error: unknown) => {
    assert.ok(error instanceof NetworkError);
    assert.match(error.message, /Network request failed/);
    return true;
  });
});

test('a non-2xx answer is an HttpStatusError with the status', async () => {
  await assert.rejects(fetchMarket({ fetch: fakeFetch('Not Found', 404) }), (error: unknown) => {
    assert.ok(error instanceof HttpStatusError);
    assert.equal(error.status, 404);
    return true;
  });
});

test('a body that is not JSON is invalid data', async () => {
  await assert.rejects(fetchMarket({ fetch: fakeFetch('<html>') }), InvalidMarketDataError);
});

test('an unsupported schema version is an UnsupportedSchemaError', async () => {
  const raw = fixture();
  raw.schema_version = 5;
  await assert.rejects(fetchMarket({ fetch: fakeFetch(raw) }), UnsupportedSchemaError);
});

// cache.ts

test('reads nothing from empty storage', async () => {
  assert.equal(await readCachedMarket(new MemoryStorage()), null);
});

test('a saved snapshot reads back with its save time', async () => {
  const storage = new MemoryStorage();
  const raw = fixture(NEWER);
  assert.equal(await saveMarketIfNotOlder(storage, { raw, snapshot: parseMarketSnapshot(raw) }, new Date('2026-12-02T07:05:00Z')), true);
  const cached = await readCachedMarket(storage);
  assert.equal(cached?.snapshot.generatedAt, NEWER);
  assert.equal(cached?.savedAt, '2026-12-02T07:05:00.000Z');
});

test('a corrupt or unreadable cache entry is ignored, never thrown', async () => {
  const unsupported = fixture();
  unsupported.schema_version = 3;
  const entries = [
    '{not json',
    'null',
    '[]',
    JSON.stringify({ raw: fixture() }), // no savedAt
    JSON.stringify({ savedAt: 'x', raw: { schema_version: 4 } }),
    JSON.stringify({ savedAt: 'x', raw: unsupported }),
  ];
  for (const text of entries) {
    const storage = new MemoryStorage();
    storage.items.set(CACHE_KEY, text);
    assert.equal(await readCachedMarket(storage), null, text);
  }

  const broken: KeyValueStorage = {
    getItem: async () => {
      throw new Error('disk error');
    },
    setItem: async () => {
      throw new Error('disk error');
    },
  };
  assert.equal(await readCachedMarket(broken), null);
  const raw = fixture();
  assert.equal(await saveMarketIfNotOlder(broken, { raw, snapshot: parseMarketSnapshot(raw) }), false);
});

test('a corrupt cache entry is replaced by the next good fetch', async () => {
  const storage = new MemoryStorage();
  storage.items.set(CACHE_KEY, '{not json');
  const outcome = await refreshMarket({ fetch: fakeFetch(fixture(NEWER)), storage });
  assert.deepEqual(outcome.ok && outcome.saved, true);
  assert.equal((await readCachedMarket(storage))?.snapshot.generatedAt, NEWER);
});

// load.ts: cache first, then the network

test('cache first, then a newer fetch replaces it', async () => {
  const storage = storageWith(fixture(OLDER));
  const cached = await loadCachedMarket({ storage });
  assert.equal(cached?.snapshot.generatedAt, OLDER);

  const outcome = await refreshMarket({ fetch: fakeFetch(fixture(NEWER)), storage });
  assert.ok(outcome.ok);
  assert.equal(outcome.snapshot.generatedAt, NEWER);
  assert.equal(outcome.saved, true);
  assert.equal((await readCachedMarket(storage))?.snapshot.generatedAt, NEWER);
});

test('a fetched copy with the same generated_at is saved again', async () => {
  const storage = storageWith(fixture(NEWER));
  const outcome = await refreshMarket({ fetch: fakeFetch(fixture(NEWER)), storage });
  assert.ok(outcome.ok && outcome.saved);
});

test('an older fetch does not replace the cache', async () => {
  const storage = storageWith(fixture(NEWER));
  const before = storage.items.get(CACHE_KEY);
  const outcome = await refreshMarket({ fetch: fakeFetch(fixture(OLDER)), storage });
  assert.ok(outcome.ok);
  assert.equal(outcome.saved, false);
  assert.equal(storage.items.get(CACHE_KEY), before);
});

test('a timeout keeps the cache and reports TimeoutError', async () => {
  const storage = storageWith(fixture(OLDER));
  const before = storage.items.get(CACHE_KEY);
  const outcome = await refreshMarket({ fetch: hangingFetch, storage, timeoutMs: 20 });
  assert.equal(outcome.ok, false);
  assert.ok(!outcome.ok && outcome.error instanceof TimeoutError);
  assert.equal(storage.items.get(CACHE_KEY), before);
});

test('an unsupported schema is reported and nothing is saved', async () => {
  const storage = storageWith(fixture(OLDER));
  const before = storage.items.get(CACHE_KEY);
  const raw = fixture(NEWER);
  raw.schema_version = 5;
  const outcome = await refreshMarket({ fetch: fakeFetch(raw), storage });
  assert.ok(!outcome.ok && outcome.error instanceof UnsupportedSchemaError);
  assert.equal(storage.items.get(CACHE_KEY), before);
});

test('anything else thrown while loading becomes a NetworkError', async () => {
  const fetch: FetchLike = () => {
    throw new Error('synchronous failure');
  };
  const outcome = await refreshMarket({ fetch, storage: new MemoryStorage() });
  assert.ok(!outcome.ok && outcome.error instanceof NetworkError);
});
