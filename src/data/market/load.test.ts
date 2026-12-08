import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { fetchJson, fetchJsonConditional, type FetchResponseLike } from '../http.ts';
import {
  CACHE_KEY,
  parseCachedMarketEntry,
  readCachedMarket,
  saveMarketIfNotOlder,
  type KeyValueStorage,
} from './cache.ts';
import {
  fetchMarket,
  fetchMarketConditional,
  HttpStatusError,
  MARKET_URL,
  NetworkError,
  TimeoutError,
  type FetchLike,
} from './fetch.ts';
import { loadCachedMarket, refreshMarket, refreshMarketWithEtag } from './load.ts';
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

// ETags: conditional refresh, HTTP 304 and the cache entry

/** Storage that counts its reads and writes. */
class CountingStorage extends MemoryStorage {
  reads = 0;
  writes = 0;
  override async getItem(key: string): Promise<string | null> {
    this.reads++;
    return super.getItem(key);
  }
  override async setItem(key: string, value: string): Promise<void> {
    this.writes++;
    return super.setItem(key, value);
  }
}

type Answer = { status: number; body?: string; etag?: string | null };

/**
 * A fetch that answers each call with the next of `answers` (the last one repeats) and records its
 * calls. A 304 answer's body throws when read, so a test fails if anything reads it.
 */
function etagFetch(...answers: Answer[]): FetchLike & { calls: Call[]; bodiesRead: number } {
  const calls: Call[] = [];
  const state = { bodiesRead: 0 };
  const fn = async (url: string, init: Call['init']): Promise<FetchResponseLike> => {
    const answer = answers[Math.min(calls.length, answers.length - 1)] as Answer;
    calls.push({ url, init });
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      text: async () => {
        if (answer.status === 304) throw new Error('a 304 body must not be read');
        state.bodiesRead++;
        return answer.body ?? '';
      },
      headers: { get: (name: string) => (name.toLowerCase() === 'etag' ? answer.etag ?? null : null) },
    };
  };
  return Object.defineProperties(Object.assign(fn, { calls }), {
    bodiesRead: { get: () => state.bodiesRead },
  }) as FetchLike & { calls: Call[]; bodiesRead: number };
}

const ETAG = '"6b17154c-6e5a"';

test('a plain fetch sends no If-None-Match and revalidates with no-cache, as before', async () => {
  const fetch = etagFetch({ status: 200, body: JSON.stringify(fixture(NEWER)), etag: ETAG });
  await fetchMarket({ fetch });
  await fetchJson({ fetch, url: MARKET_URL, invalidJson: () => new Error('bad') });
  for (const call of fetch.calls) {
    assert.equal(call.init.cache, 'no-cache');
    assert.deepEqual(call.init.headers, { Accept: 'application/json' });
  }
});

test('a conditional fetch sends If-None-Match and returns the body as served, parsed, with its ETag', async () => {
  const body = JSON.stringify(fixture(NEWER), null, 1);
  const fetch = etagFetch({ status: 200, body, etag: '"new"' });
  const result = await fetchJsonConditional({ fetch, url: MARKET_URL, ifNoneMatch: ETAG, invalidJson: () => new Error('bad') });
  assert.deepEqual(fetch.calls[0]?.init.headers, { Accept: 'application/json', 'If-None-Match': ETAG });
  assert.equal(fetch.calls[0]?.init.cache, 'no-store');
  assert.ok(result.kind === 'ok');
  assert.equal(result.raw, body);
  assert.deepEqual(result.data, fixture(NEWER));
  assert.equal(result.etag, '"new"');

  // Without an ETag to send (none, or empty) it is a plain request.
  for (const ifNoneMatch of [undefined, null, '']) {
    const plain = etagFetch({ status: 200, body: '{}' });
    const answer = await fetchJsonConditional({ fetch: plain, url: MARKET_URL, ifNoneMatch, invalidJson: () => new Error('bad') });
    assert.deepEqual(plain.calls[0]?.init.headers, { Accept: 'application/json' });
    assert.equal(plain.calls[0]?.init.cache, 'no-cache');
    assert.deepEqual(answer, { kind: 'ok', raw: '{}', data: {}, etag: null });
  }
});

test('HTTP 304 to a conditional fetch is not-modified, with no body read or parsed', async () => {
  const fetch = etagFetch({ status: 304, etag: '"same"' });
  const result = await fetchJsonConditional({
    fetch,
    url: MARKET_URL,
    ifNoneMatch: ETAG,
    invalidJson: () => {
      throw new Error('nothing to parse');
    },
  });
  assert.deepEqual(result, { kind: 'not-modified', etag: '"same"' });
  assert.equal(fetch.bodiesRead, 0);
  // A 304 without an ETag header keeps the one sent.
  const bare = await fetchMarketConditional({ fetch: etagFetch({ status: 304 }), ifNoneMatch: ETAG });
  assert.deepEqual(bare, { kind: 'not-modified', etag: ETAG });
});

test('HTTP 304 without an If-None-Match is an HttpStatusError, as every non-2xx was', async () => {
  await assert.rejects(fetchMarket({ fetch: etagFetch({ status: 304 }) }), (error: unknown) => error instanceof HttpStatusError && error.status === 304);
  await assert.rejects(
    fetchMarketConditional({ fetch: etagFetch({ status: 304 }) }),
    (error: unknown) => error instanceof HttpStatusError && error.status === 304,
  );
  const outcome = await refreshMarket({ fetch: etagFetch({ status: 304 }), storage: new MemoryStorage() });
  assert.ok(!outcome.ok && outcome.error instanceof HttpStatusError && outcome.error.status === 304);
});

test('a conditional fetch keeps the typed errors and the timeout', async () => {
  await assert.rejects(fetchMarketConditional({ fetch: etagFetch({ status: 500 }), ifNoneMatch: ETAG }), HttpStatusError);
  await assert.rejects(fetchMarketConditional({ fetch: etagFetch({ status: 200, body: '<html>' }), ifNoneMatch: ETAG }), InvalidMarketDataError);
  await assert.rejects(fetchMarketConditional({ fetch: hangingFetch, ifNoneMatch: ETAG, timeoutMs: 20 }), TimeoutError);
  const offline: FetchLike = async () => {
    throw new TypeError('Network request failed');
  };
  await assert.rejects(fetchMarketConditional({ fetch: offline, ifNoneMatch: ETAG }), NetworkError);
});

test('a refresh saves the ETag with the copy, and the next refresh sends it', async () => {
  const storage = new CountingStorage();
  const body = JSON.stringify(fixture(NEWER));
  const fetch = etagFetch({ status: 200, body, etag: ETAG }, { status: 304, etag: ETAG });

  const first = await refreshMarketWithEtag({ fetch, storage, now: () => new Date('2026-12-02T07:05:00Z') });
  assert.ok(first.ok && !first.notModified);
  assert.equal(first.snapshot.generatedAt, NEWER);
  assert.equal(first.saved, true);
  assert.equal(first.etag, ETAG);
  assert.equal(first.savedAt, '2026-12-02T07:05:00.000Z');
  const cached = await readCachedMarket(storage);
  assert.equal(cached?.etag, ETAG);
  assert.equal(cached?.savedAt, '2026-12-02T07:05:00.000Z');
  assert.equal(cached?.snapshot.generatedAt, NEWER);

  const reads = storage.reads;
  const writes = storage.writes;
  const before = storage.items.get(CACHE_KEY);
  const second = await refreshMarketWithEtag({ fetch, storage }, { ifNoneMatch: cached?.etag });
  assert.deepEqual(second, { ok: true, notModified: true, etag: ETAG });
  assert.equal(fetch.calls[1]?.init.headers?.['If-None-Match'], ETAG);
  // Nothing parsed, read or written for a 304.
  assert.equal(fetch.bodiesRead, 1);
  assert.equal(storage.reads, reads);
  assert.equal(storage.writes, writes);
  assert.equal(storage.items.get(CACHE_KEY), before);
});

test('a changed file answers 200 to If-None-Match and replaces the copy and its ETag', async () => {
  const storage = storageWith(fixture(OLDER));
  const fetch = etagFetch({ status: 200, body: JSON.stringify(fixture(NEWER)), etag: '"v2"' });
  const outcome = await refreshMarketWithEtag({ fetch, storage }, { ifNoneMatch: '"v1"' });
  assert.ok(outcome.ok && !outcome.notModified && outcome.saved);
  assert.equal(outcome.etag, '"v2"');
  const cached = await readCachedMarket(storage);
  assert.equal(cached?.snapshot.generatedAt, NEWER);
  assert.equal(cached?.etag, '"v2"');
});

test('a conditional refresh reports the same typed errors and keeps the cache', async () => {
  const storage = storageWith(fixture(OLDER));
  const before = storage.items.get(CACHE_KEY);
  const timeout = await refreshMarketWithEtag({ fetch: hangingFetch, storage, timeoutMs: 20 }, { ifNoneMatch: ETAG });
  assert.ok(!timeout.ok && timeout.error instanceof TimeoutError);
  const raw = fixture(NEWER);
  raw.schema_version = 5;
  const unsupported = await refreshMarketWithEtag({ fetch: etagFetch({ status: 200, body: JSON.stringify(raw) }), storage });
  assert.ok(!unsupported.ok && unsupported.error instanceof UnsupportedSchemaError);
  assert.equal(storage.items.get(CACHE_KEY), before);
});

test('the cache stores the body as served, and an entry without an ETag is what earlier versions wrote', async () => {
  const body = `${JSON.stringify(fixture(NEWER), null, 2)}\n`;
  const storage = new MemoryStorage();
  const outcome = await refreshMarketWithEtag({
    fetch: etagFetch({ status: 200, body, etag: ETAG }),
    storage,
    now: () => new Date('2026-12-02T07:05:00Z'),
  });
  assert.ok(outcome.ok && !outcome.notModified && outcome.saved);
  const text = storage.items.get(CACHE_KEY) as string;
  assert.equal(text, `{"savedAt":"2026-12-02T07:05:00.000Z","etag":${JSON.stringify(ETAG)},"raw":${body}}`);
  assert.deepEqual(JSON.parse(text), { savedAt: '2026-12-02T07:05:00.000Z', etag: ETAG, raw: fixture(NEWER) });

  const raw = fixture(NEWER);
  const plain = new MemoryStorage();
  await saveMarketIfNotOlder(plain, { raw, snapshot: parseMarketSnapshot(raw) }, new Date('2026-12-02T07:05:00Z'));
  assert.equal(plain.items.get(CACHE_KEY), JSON.stringify({ savedAt: '2026-12-02T07:05:00.000Z', raw }));
  assert.equal((await readCachedMarket(plain))?.etag, null);
});

test('an entry saved before ETags reads with no ETag; parseCachedMarketEntry reads an entry synchronously', async () => {
  const storage = storageWith(fixture(OLDER), '2026-12-01T19:00:00.000Z');
  const cached = await readCachedMarket(storage);
  assert.equal(cached?.etag, null);
  assert.equal(cached?.snapshot.generatedAt, OLDER);

  const text = storage.items.get(CACHE_KEY) as string;
  const entry = parseCachedMarketEntry(text);
  assert.equal(entry?.savedAt, '2026-12-01T19:00:00.000Z');
  assert.equal(entry?.snapshot.generatedAt, OLDER);
  assert.equal(entry?.etag, null);
  assert.deepEqual(entry?.snapshot, cached?.snapshot);

  const tagged = parseCachedMarketEntry(JSON.stringify({ savedAt: 'x', etag: ETAG, raw: fixture(NEWER) }));
  assert.equal(tagged?.etag, ETAG);
  for (const etag of ['', 7, null, {}]) {
    assert.equal(parseCachedMarketEntry(JSON.stringify({ savedAt: 'x', etag, raw: fixture() }))?.etag, null, String(etag));
  }
  for (const bad of ['{not json', 'null', '[]', JSON.stringify({ raw: fixture() }), JSON.stringify({ savedAt: 'x', raw: { schema_version: 4 } })]) {
    assert.equal(parseCachedMarketEntry(bad), null, bad);
  }
});

test('with the cached generated_at known, saving neither reads nor parses the cache', async () => {
  const storage = new CountingStorage();
  storage.items.set(CACHE_KEY, JSON.stringify({ savedAt: 'x', raw: fixture(NEWER) }));
  const older = fixture(OLDER);
  const olderFetched = { raw: older, snapshot: parseMarketSnapshot(older) };
  assert.equal(await saveMarketIfNotOlder(storage, olderFetched, new Date(), { knownGeneratedAt: NEWER }), false);
  assert.equal(storage.reads, 0);
  assert.equal(storage.writes, 0);

  const newer = fixture(NEWER);
  const newerFetched = { raw: newer, snapshot: parseMarketSnapshot(newer) };
  // Same generated_at: saved again, as without knownGeneratedAt.
  assert.equal(await saveMarketIfNotOlder(storage, newerFetched, new Date(), { knownGeneratedAt: NEWER }), true);
  // `null`: the caller knows the cache holds nothing.
  assert.equal(await saveMarketIfNotOlder(storage, olderFetched, new Date(), { knownGeneratedAt: null }), true);
  assert.equal(storage.reads, 0);
  assert.equal(storage.writes, 2);
  assert.equal((await readCachedMarket(storage))?.snapshot.generatedAt, OLDER);

  // Left out, the cache is read as before.
  assert.equal(await saveMarketIfNotOlder(storage, olderFetched), true);
  assert.equal(storage.reads, 2);

  const refreshStorage = new CountingStorage();
  const outcome = await refreshMarketWithEtag(
    { fetch: etagFetch({ status: 200, body: JSON.stringify(older) }), storage: refreshStorage },
    { knownGeneratedAt: NEWER },
  );
  assert.ok(outcome.ok && !outcome.notModified);
  assert.equal(outcome.saved, false);
  assert.equal(refreshStorage.reads, 0);
  assert.equal(refreshStorage.writes, 0);
});

test('refreshMarket keeps its outcome shape', async () => {
  const outcome = await refreshMarket({
    fetch: etagFetch({ status: 200, body: JSON.stringify(fixture(NEWER)), etag: ETAG }),
    storage: new MemoryStorage(),
  });
  assert.ok(outcome.ok);
  assert.deepEqual(Object.keys(outcome).sort(), ['ok', 'saved', 'snapshot']);
});
