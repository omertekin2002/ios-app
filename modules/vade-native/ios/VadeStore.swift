// Vade's native store: a key-value store kept in memory, the market and funds caches, and the
// downloads behind them. Foundation only, safe to call from any thread.

import CryptoKit
import Foundation

/// A result handed to JavaScript: a plain dictionary whose missing values are `NSNull` (`null` in JS).
public typealias VadeResult = [String: Any]

/**
 The one store behind the `VadeNative` module and the boot subscriber.

 - Key-value strings live in memory and are written to `Application Support/vade-store/` on a
   serial background queue, so `getString`/`setString` never wait for the disk. On first use it
   imports the values React Native's AsyncStorage left in
   `Application Support/<bundle id>/RCTAsyncLocalStorage_V1` (small values at once, large ones when
   first read), so switching storage keeps every saved preference and pin.
 - The market cache is `market.json` (the body exactly as served) plus `market_meta.json`
   (`savedAt`, `etag`).
 - The funds cache is a compact index (every fund without its `prices`, plus its `latestPrice`), a
   binary price matrix (`Float64`, little-endian, `NaN` for a missing price) and a map from fund
   code to matrix row, built off the JavaScript thread from a freshly downloaded `funds.json`.
 - Downloads use their own ephemeral `URLSession`, send `If-None-Match` when an ETag is known and
   time out over the whole response, like the JavaScript `fetchJson`. The session is created on
   first use, on a background queue at launch, so CFNetwork never starts up on the main thread.

 State is guarded by one lock that is never held across a download or a large file read.
 */
public final class VadeStore: @unchecked Sendable {
  public static let shared = VadeStore()

  /// The market feed the boot subscriber starts downloading before JavaScript asks for it.
  public static let marketURL = "https://omertekin2002.github.io/futuresyield/data/market.json"
  /// The time the launch download allows, the same as the app's `FETCH_TIMEOUT_MS`.
  public static let defaultTimeoutMs: Double = 10_000
  /// Values longer than this many UTF-8 bytes get their own file, so `kv.json` stays small.
  static let inlineValueLimit = 8 * 1024

  // MARK: - Files

  let directory: URL
  private let kvManifestURL: URL
  private let kvBlobDirectory: URL
  private let legacyDirectory: URL?
  private let marketBodyURL: URL
  private let marketMetaURL: URL
  private let fundsIndexURL: URL
  private let fundsPricesURL: URL
  private let fundsPricesIndexURL: URL
  private let fundsMetaURL: URL

  // MARK: - Queues

  private let lock = NSLock()
  /// Every disk write, in the order it was asked for.
  private let ioQueue = DispatchQueue(label: "vade.store.io", qos: .utility)
  /// Parsing, indexing and download deadlines.
  private let workQueue = DispatchQueue(label: "vade.store.work", qos: .userInitiated, attributes: .concurrent)
  /// Guards `sessionStorage` only, so creating the session never blocks a reader of the store.
  private let sessionLock = NSLock()
  /// Created by the first download (see `session`); `nil` until then.
  private var sessionStorage: URLSession?

  // MARK: - State (guarded by `lock`)

  private var didWarmBoot = false
  private var timings: [String: Double] = [:]

  private var kvLoaded = false
  private var legacyImported = false
  private var inlineValues: [String: String] = [:]
  /// Keys whose value is in its own file under `kv-blobs/`.
  private var blobKeys = Set<String>()
  /// Values of `blobKeys` already in memory (written or read this session).
  private var blobValues: [String: String] = [:]
  /// Keys whose value is still in AsyncStorage's own file; moved here when first read.
  private var legacyKeys = Set<String>()
  private var manifestFlushScheduled = false

  private var marketMetaLoaded = false
  private var marketMeta: MarketMeta?
  private var marketBody: String?

  private var fundsMetaLoaded = false
  private var fundsMeta: FundsMeta?
  private var fundsIndexLoaded = false
  private var fundsIndexJson: String?
  private var priceMatrixLoaded = false
  private var priceMatrix: PriceMatrix?

  private var earlyFetch: EarlyFetch?

  // MARK: - Init

  init() {
    let fileManager = FileManager.default
    let applicationSupport =
      fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
    directory = applicationSupport.appendingPathComponent("vade-store", isDirectory: true)
    kvManifestURL = directory.appendingPathComponent("kv.json")
    kvBlobDirectory = directory.appendingPathComponent("kv-blobs", isDirectory: true)
    marketBodyURL = directory.appendingPathComponent("market.json")
    marketMetaURL = directory.appendingPathComponent("market_meta.json")
    fundsIndexURL = directory.appendingPathComponent("funds_index.json")
    fundsPricesURL = directory.appendingPathComponent("funds_prices.bin")
    fundsPricesIndexURL = directory.appendingPathComponent("funds_prices_idx.json")
    fundsMetaURL = directory.appendingPathComponent("funds_meta.json")
    if let bundleIdentifier = Bundle.main.bundleIdentifier {
      legacyDirectory = applicationSupport
        .appendingPathComponent(bundleIdentifier, isDirectory: true)
        .appendingPathComponent("RCTAsyncLocalStorage_V1", isDirectory: true)
    } else {
      legacyDirectory = nil
    }
    try? fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
  }

  /**
   The downloads' session, created the first time it is needed. Creating a `URLSession` starts
   CFNetwork, which costs milliseconds, so it is never done in `init` (which runs on the main thread
   at launch): the launch download creates it on a background queue.
   */
  private var session: URLSession {
    sessionLock.lock()
    defer { sessionLock.unlock() }
    if let sessionStorage {
      return sessionStorage
    }
    let configuration = URLSessionConfiguration.ephemeral
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.urlCache = nil
    // Only HTTP/1.1 uses it (GitHub Pages answers over HTTP/2, which multiplexes anyway).
    configuration.httpShouldUsePipelining = true
    configuration.waitsForConnectivity = false
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    let created = URLSession(configuration: configuration)
    sessionStorage = created
    return created
  }

  // MARK: - Boot

  /**
   Loads the small startup state (the key-value manifest and the market cache's ETag) and starts
   the market download, so it is often finished before JavaScript asks for it. Safe to call more
   than once: only the first call does anything.

   Only the small file reads happen on the calling (main) thread, so `getString` and
   `marketCache()` are ready before JavaScript runs. The download is registered here, under the
   lock, so `consumeEarlyMarketFetch` always finds it and waits for it, but the session is created
   and the request started on a background queue.
   */
  public func warmBoot() {
    lock.lock()
    if didWarmBoot {
      lock.unlock()
      return
    }
    didWarmBoot = true
    timings["warmBootStartMs"] = Self.nowMs()
    ensureKVLoadedLocked()
    ensureMarketMetaLoadedLocked()
    let earlyFetch = registerEarlyMarketFetchLocked()
    timings["warmBootEndMs"] = Self.nowMs()
    lock.unlock()

    if let earlyFetch {
      runEarlyMarketFetchInBackground(earlyFetch)
    }

    // Read the larger caches into memory in the background, so the first synchronous read from
    // JavaScript finds them there.
    ioQueue.async { [self] in
      _ = loadMarketBody()
      _ = loadFundsIndex()
      _ = loadPriceMatrix()
    }
  }

  /// Records a launch milestone (milliseconds since 1970), for `bootTimings()`.
  public func recordTiming(_ name: String, _ epochMs: Double) {
    lock.lock()
    if timings[name] == nil {
      timings[name] = epochMs
    }
    lock.unlock()
  }

  /// Launch milestones in milliseconds since 1970, plus `nowMs`.
  public func bootTimings() -> [String: Double] {
    lock.lock()
    var result = timings
    lock.unlock()
    result["nowMs"] = Self.nowMs()
    return result
  }

  /// Waits until every disk write asked for so far has finished.
  public func flushPendingWrites() {
    ioQueue.sync {}
  }

  // MARK: - Key-value strings

  public func getString(_ key: String) -> String? {
    lock.lock()
    ensureKVLoadedLocked()
    if let value = inlineValues[key] {
      lock.unlock()
      return value
    }
    if blobKeys.contains(key) {
      if let value = blobValues[key] {
        lock.unlock()
        return value
      }
      lock.unlock()
      return readBlob(key)
    }
    if legacyKeys.contains(key) {
      lock.unlock()
      return readLegacy(key)
    }
    lock.unlock()
    return nil
  }

  public func setString(_ key: String, _ value: String) {
    lock.lock()
    ensureKVLoadedLocked()
    storeLocked(key, value)
    lock.unlock()
  }

  public func remove(_ key: String) {
    lock.lock()
    ensureKVLoadedLocked()
    let hadValue = inlineValues.removeValue(forKey: key) != nil
    let hadBlob = blobKeys.remove(key) != nil
    let hadLegacy = legacyKeys.remove(key) != nil
    blobValues[key] = nil
    if hadBlob {
      deleteBlobLater(key)
    }
    if hadValue || hadBlob || hadLegacy {
      scheduleManifestFlushLocked()
    }
    lock.unlock()
  }

  private func storeLocked(_ key: String, _ value: String) {
    legacyKeys.remove(key)
    if value.utf8.count <= Self.inlineValueLimit {
      inlineValues[key] = value
      if blobKeys.remove(key) != nil {
        blobValues[key] = nil
        deleteBlobLater(key)
      }
    } else {
      inlineValues[key] = nil
      blobKeys.insert(key)
      blobValues[key] = value
      writeBlobLater(key, value)
    }
    scheduleManifestFlushLocked()
  }

  private func readBlob(_ key: String) -> String? {
    let url = blobURL(for: key)
    let data = try? Data(contentsOf: url)
    lock.lock()
    defer { lock.unlock() }
    // Changed while the file was read: the newer state wins.
    guard blobKeys.contains(key) else {
      return inlineValues[key]
    }
    if let value = blobValues[key] {
      return value
    }
    guard let data else {
      if !FileManager.default.fileExists(atPath: url.path) {
        blobKeys.remove(key)
        scheduleManifestFlushLocked()
      }
      return nil
    }
    let value = String(decoding: data, as: UTF8.self)
    blobValues[key] = value
    return value
  }

  private func readLegacy(_ key: String) -> String? {
    guard let url = legacyDirectory?.appendingPathComponent(Self.md5Hex(key)) else {
      return nil
    }
    let data = try? Data(contentsOf: url)
    lock.lock()
    defer { lock.unlock() }
    guard legacyKeys.contains(key) else {
      return inlineValues[key] ?? blobValues[key]
    }
    guard let data else {
      // Gone (AsyncStorage dropped it): forget it. Unreadable for now: try again on the next read.
      if !FileManager.default.fileExists(atPath: url.path) {
        legacyKeys.remove(key)
        scheduleManifestFlushLocked()
      }
      return nil
    }
    let value = String(decoding: data, as: UTF8.self)
    storeLocked(key, value)
    return value
  }

  private func ensureKVLoadedLocked() {
    guard !kvLoaded else {
      return
    }
    kvLoaded = true
    if let data = try? Data(contentsOf: kvManifestURL),
      let manifest = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    {
      if let values = manifest["values"] as? [String: Any] {
        for (key, value) in values {
          if let string = value as? String {
            inlineValues[key] = string
          }
        }
      }
      blobKeys = Set((manifest["files"] as? [Any])?.compactMap { $0 as? String } ?? [])
      legacyKeys = Set((manifest["legacy"] as? [Any])?.compactMap { $0 as? String } ?? [])
      legacyImported = manifest["legacyImported"] as? Bool ?? false
    }
    if !legacyImported {
      importLegacyAsyncStorageLocked()
    }
  }

  /**
   Takes over AsyncStorage's values once: small ones (kept in its `manifest.json`) are copied now,
   large ones (a file named by the MD5 of the key, `null` in the manifest) are remembered and moved
   when first read. A key this store already has keeps its value. AsyncStorage's files are left
   untouched.
   */
  private func importLegacyAsyncStorageLocked() {
    guard let legacyDirectory else {
      legacyImported = true
      return
    }
    let manifestURL = legacyDirectory.appendingPathComponent("manifest.json")
    guard FileManager.default.fileExists(atPath: manifestURL.path) else {
      legacyImported = true
      scheduleManifestFlushLocked()
      return
    }
    // Unreadable now (e.g. data protection before the first unlock): try again on the next launch.
    guard let data = try? Data(contentsOf: manifestURL) else {
      return
    }
    if let manifest = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
      for (key, value) in manifest {
        if inlineValues[key] != nil || blobKeys.contains(key) {
          continue
        }
        if let string = value as? String {
          storeLocked(key, string)
        } else if value is NSNull {
          legacyKeys.insert(key)
        }
      }
    }
    legacyImported = true
    scheduleManifestFlushLocked()
  }

  private func scheduleManifestFlushLocked() {
    guard !manifestFlushScheduled else {
      return
    }
    manifestFlushScheduled = true
    ioQueue.async { [self] in
      lock.lock()
      manifestFlushScheduled = false
      let manifest: [String: Any] = [
        "version": 1,
        "legacyImported": legacyImported,
        "values": inlineValues,
        "files": blobKeys.sorted(),
        "legacy": legacyKeys.sorted(),
      ]
      lock.unlock()
      if let data = try? JSONSerialization.data(withJSONObject: manifest) {
        write(data, to: kvManifestURL)
      }
    }
  }

  private func blobURL(for key: String) -> URL {
    return kvBlobDirectory.appendingPathComponent(Self.md5Hex(key))
  }

  private func writeBlobLater(_ key: String, _ value: String) {
    let url = blobURL(for: key)
    let directory = kvBlobDirectory
    ioQueue.async {
      try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      try? Data(value.utf8).write(to: url, options: .atomic)
    }
  }

  private func deleteBlobLater(_ key: String) {
    let url = blobURL(for: key)
    ioQueue.async {
      try? FileManager.default.removeItem(at: url)
    }
  }

  // MARK: - Market cache

  /**
   Saves the market feed's body exactly as served, with when it was saved and its ETag. Memory is
   updated at once; the files are written in the background, body first, so an ETag on disk never
   describes an older body.
   */
  @discardableResult
  public func saveMarketCache(rawJson: String, savedAt: String, etag: String?) -> Bool {
    let meta = MarketMeta(savedAt: savedAt, etag: etag)
    lock.lock()
    marketBody = rawJson
    marketMeta = meta
    marketMetaLoaded = true
    lock.unlock()
    let bodyURL = marketBodyURL
    let metaURL = marketMetaURL
    ioQueue.async { [self] in
      write(Data(rawJson.utf8), to: bodyURL)
      if let data = try? JSONSerialization.data(withJSONObject: meta.dictionary) {
        write(data, to: metaURL)
      }
    }
    return true
  }

  /// `{ rawJson, savedAt, etag }`, or `nil` with no saved market feed.
  public func marketCache() -> VadeResult? {
    lock.lock()
    ensureMarketMetaLoadedLocked()
    guard let meta = marketMeta else {
      lock.unlock()
      return nil
    }
    let body = marketBody
    lock.unlock()
    guard let rawJson = body ?? loadMarketBody() else {
      return nil
    }
    return ["rawJson": rawJson, "savedAt": meta.savedAt ?? NSNull(), "etag": meta.etag ?? NSNull()]
  }

  /// The ETag of the saved market feed, only when its body is saved too.
  func cachedMarketEtag() -> String? {
    lock.lock()
    defer { lock.unlock() }
    ensureMarketMetaLoadedLocked()
    return marketMeta?.etag
  }

  private func ensureMarketMetaLoadedLocked() {
    guard !marketMetaLoaded else {
      return
    }
    marketMetaLoaded = true
    guard FileManager.default.fileExists(atPath: marketBodyURL.path),
      let data = try? Data(contentsOf: marketMetaURL),
      let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else {
      return
    }
    marketMeta = MarketMeta(savedAt: object["savedAt"] as? String, etag: object["etag"] as? String)
  }

  /// Reads `market.json` into memory if it isn't there yet; the file read happens outside the lock.
  private func loadMarketBody() -> String? {
    lock.lock()
    if let body = marketBody {
      lock.unlock()
      return body
    }
    lock.unlock()
    guard let data = try? Data(contentsOf: marketBodyURL) else {
      return nil
    }
    let body = String(decoding: data, as: UTF8.self)
    lock.lock()
    defer { lock.unlock() }
    if marketBody == nil {
      marketBody = body
    }
    return marketBody
  }

  // MARK: - Downloads

  /**
   A GET for `url`, with `If-None-Match: etag` when `etag` is given. Calls `completion` once, on a
   background queue, with one of:
   `{ kind: "ok", body, etag }`, `{ kind: "not-modified", etag }`, `{ kind: "http-error", status }`,
   `{ kind: "timeout" }` or `{ kind: "network-error", message }`.
   */
  public func fetchConditional(
    url: String,
    etag: String?,
    timeoutMs: Double,
    completion: @escaping @Sendable (VadeResult) -> Void
  ) {
    download(url: url, etag: etag, timeoutMs: timeoutMs) { outcome in
      completion(outcome.result)
    }
  }

  /**
   Starts the launch download of the market feed (once), with the saved feed's ETag. Returns at
   once: the download is registered now and started on a background queue.
   */
  public func startEarlyMarketFetch() {
    lock.lock()
    let fetch = registerEarlyMarketFetchLocked()
    lock.unlock()
    if let fetch {
      runEarlyMarketFetchInBackground(fetch)
    }
  }

  /**
   Registers the launch download as pending, so `consumeEarlyMarketFetch` waits for it even before
   its request has started, and records `earlyFetchStartMs`. `nil` when it is already registered.
   */
  private func registerEarlyMarketFetchLocked() -> EarlyFetch? {
    guard earlyFetch == nil else {
      return nil
    }
    ensureMarketMetaLoadedLocked()
    let fetch = EarlyFetch(url: Self.marketURL, etag: marketMeta?.etag)
    earlyFetch = fetch
    timings["earlyFetchStartMs"] = Self.nowMs()
    return fetch
  }

  /**
   Creates the session (the first time) and sends the launch download's request on a background
   queue, then hands the result to everyone waiting for it. Records `earlyFetchRequestMs` once the
   request is sent and `earlyFetchEndMs` when the result is in.
   */
  private func runEarlyMarketFetchInBackground(_ fetch: EarlyFetch) {
    DispatchQueue.global(qos: .userInitiated).async { [self] in
      download(
        url: fetch.url,
        etag: fetch.etag,
        timeoutMs: Self.defaultTimeoutMs,
        onRequestSent: { [self] in
          recordTiming("earlyFetchRequestMs", Self.nowMs())
        },
        completion: { [self] outcome in
          let result = outcome.result
          lock.lock()
          fetch.result = result
          timings["earlyFetchEndMs"] = Self.nowMs()
          let waiters = fetch.waiters
          fetch.waiters = []
          lock.unlock()
          for waiter in waiters {
            waiter(result)
          }
        }
      )
    }
  }

  /**
   The launch download's result for `url`, the first time it is asked for (waiting for it if it is
   still running, up to `timeoutMs`). Later calls, or another URL, start a new conditional GET with
   the saved market feed's ETag. Either way the result has `source: "early"` or `"fresh"`, and a
   `not-modified` result means the saved feed (`marketCache()`) is current.
   */
  public func consumeEarlyMarketFetch(url: String, timeoutMs: Double, completion: @escaping @Sendable (VadeResult) -> Void) {
    lock.lock()
    if let fetch = earlyFetch, fetch.url == url, !fetch.consumed {
      fetch.consumed = true
      if let result = fetch.result {
        lock.unlock()
        completion(Self.tagged(result, source: "early"))
        return
      }
      let once = Once()
      fetch.waiters.append { result in
        if once.claim() {
          completion(Self.tagged(result, source: "early"))
        }
      }
      lock.unlock()
      workQueue.asyncAfter(deadline: .now() + Self.interval(timeoutMs)) {
        if once.claim() {
          completion(["kind": "timeout", "source": "early"])
        }
      }
      return
    }
    lock.unlock()
    fetchConditional(url: url, etag: cachedMarketEtag(), timeoutMs: timeoutMs) { result in
      completion(Self.tagged(result, source: "fresh"))
    }
  }

  /// A conditional GET; `onRequestSent` runs right after the request is handed to the session.
  private func download(
    url urlString: String,
    etag: String?,
    timeoutMs: Double,
    onRequestSent: (@Sendable () -> Void)? = nil,
    completion: @escaping @Sendable (DownloadOutcome) -> Void
  ) {
    guard let url = URL(string: urlString), url.scheme == "https" || url.scheme == "http" else {
      completion(.networkError("Invalid URL: \(urlString)"))
      return
    }
    let seconds = max(timeoutMs, 1) / 1000
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: seconds)
    request.httpMethod = "GET"
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let etag, !etag.isEmpty {
      request.setValue(etag, forHTTPHeaderField: "If-None-Match")
    }
    let once = Once()
    let task = session.dataTask(with: request) { data, response, error in
      guard once.claim() else {
        return
      }
      completion(Self.outcome(data: data, response: response, error: error, requestEtag: etag))
    }
    // `timeoutInterval` only limits the gap between packets: this deadline covers the whole response.
    workQueue.asyncAfter(deadline: .now() + Self.interval(timeoutMs)) { [weak task] in
      guard once.claim() else {
        return
      }
      task?.cancel()
      completion(.timeout)
    }
    task.resume()
    onRequestSent?()
  }

  private static func outcome(data: Data?, response: URLResponse?, error: Error?, requestEtag: String?) -> DownloadOutcome {
    if let error {
      let nsError = error as NSError
      if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorTimedOut {
        return .timeout
      }
      return .networkError(nsError.localizedDescription)
    }
    guard let http = response as? HTTPURLResponse else {
      return .networkError("No HTTP response")
    }
    let responseEtag = http.value(forHTTPHeaderField: "ETag")
    switch http.statusCode {
    case 304:
      return .notModified(etag: responseEtag ?? requestEtag)
    case 200...299:
      return .ok(data ?? Data(), etag: responseEtag)
    default:
      return .httpError(http.statusCode)
    }
  }

  // MARK: - Funds

  /**
   Downloads `funds.json` (conditionally, with `etag`) and indexes it on a background queue.

   - `{ kind: "not-modified", etag }` on HTTP 304: the saved index (`cachedFundsIndex()`) is current.
   - `{ kind: "invalid-json" }` when the body is not JSON.
   - `{ kind: "ok", indexed: true, indexJson, savedAt, fetchedAt, etag, saved }`: `indexJson` is
     `{ fetchedAt, priceDates, funds }` with every fund's fields except `prices`, plus `latestPrice`
     (`{ price, date }` or `null`, by the app's `latestPriceOf` rules). It replaces the saved index
     (`saved: true`) unless `currentFetchedAt`, or the saved index's `fetchedAt`, is newer.
   - `{ kind: "ok", indexed: false, indexJson, ... }`: the top level is not `{ fetchedAt, funds }`;
     `indexJson` is the body as served, so the app's own parser reports the exact error. Not saved.
   - The download's `http-error`, `timeout` and `network-error` results as they are.
   */
  public func fetchAndIndexFunds(
    url: String,
    etag: String?,
    currentFetchedAt: String?,
    timeoutMs: Double,
    completion: @escaping @Sendable (VadeResult) -> Void
  ) {
    download(url: url, etag: etag, timeoutMs: timeoutMs) { [self] outcome in
      guard case .ok(let data, let responseEtag) = outcome else {
        completion(outcome.result)
        return
      }
      workQueue.async { [self] in
        completion(indexFunds(data: data, etag: responseEtag, currentFetchedAt: currentFetchedAt))
      }
    }
  }

  /// `{ indexJson, savedAt, fetchedAt, etag }` for the saved funds index, or `nil` with none.
  public func cachedFundsIndex() -> VadeResult? {
    guard let indexJson = loadFundsIndex() else {
      return nil
    }
    lock.lock()
    let meta = fundsMeta
    lock.unlock()
    return [
      "indexJson": indexJson,
      "savedAt": meta?.savedAt ?? NSNull(),
      "fetchedAt": meta?.fetchedAt ?? NSNull(),
      "etag": meta?.etag ?? NSNull(),
    ]
  }

  /**
   A fund's daily prices from the saved matrix, one per entry of `priceDates` (oldest first), `nil`
   for a missing price. `nil` when the fund has no usable price series (as `priceHistoryOf` would
   give no points) or nothing is saved.
   */
  public func fundPrices(code: String) -> [Double?]? {
    guard let matrix = loadPriceMatrix(), let row = matrix.rows[code] else {
      return nil
    }
    let count = matrix.dateCount
    let rowBytes = count * MemoryLayout<Double>.size
    let start = row * rowBytes
    guard count > 0, start >= 0, start + rowBytes <= matrix.data.count else {
      return count == 0 ? [] : nil
    }
    return matrix.data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> [Double?] in
      var prices = [Double?]()
      prices.reserveCapacity(count)
      for index in 0..<count {
        let value = raw.loadUnaligned(fromByteOffset: start + index * MemoryLayout<Double>.size, as: Double.self)
        prices.append(value.isFinite ? value : nil)
      }
      return prices
    }
  }

  private func indexFunds(data: Data, etag: String?, currentFetchedAt: String?) -> VadeResult {
    guard let object = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else {
      return ["kind": "invalid-json"]
    }
    guard let top = object as? [String: Any],
      let fetchedAt = top["fetchedAt"] as? String,
      Self.parseDate(fetchedAt) != nil,
      let funds = top["funds"] as? [Any]
    else {
      return Self.passthrough(data: data, etag: etag)
    }

    // The same rules as the app's `parseFundsSnapshot`: `priceDates` must be a list to date a
    // latest price, and every entry a non-empty string for a price series.
    let priceDates = top["priceDates"] as? [Any]
    let dates: [String]? = priceDates.flatMap { list in
      let strings = list.compactMap { Self.nonEmptyString($0) }
      return strings.count == list.count ? strings : nil
    }
    let dateCount = dates?.count ?? 0

    var indexFunds = [Any]()
    indexFunds.reserveCapacity(funds.count)
    var rows = [String: Int]()
    var matrix = [Double]()
    if dateCount > 0 {
      matrix.reserveCapacity(funds.count * dateCount)
    }
    for entry in funds {
      guard var fund = entry as? [String: Any] else {
        // Kept, so the app counts it as skipped exactly as before.
        indexFunds.append(entry)
        continue
      }
      let prices = fund.removeValue(forKey: "prices")
      fund["latestPrice"] = Self.latestPrice(prices: prices, priceDates: priceDates) ?? NSNull()
      indexFunds.append(fund)

      if let dates, let code = Self.nonEmptyString(fund["code"]), rows[code] == nil,
        let list = prices as? [Any], list.count == dates.count
      {
        rows[code] = rows.count
        for value in list {
          matrix.append(Self.finiteNumber(value) ?? .nan)
        }
      }
    }

    var index: [String: Any] = ["fetchedAt": fetchedAt, "funds": indexFunds]
    if let priceDates {
      index["priceDates"] = priceDates
    }
    guard let indexData = try? JSONSerialization.data(withJSONObject: index, options: [.withoutEscapingSlashes]) else {
      return Self.passthrough(data: data, etag: etag)
    }
    let indexJson = String(decoding: indexData, as: UTF8.self)
    let pricesData = matrix.withUnsafeBufferPointer { Data(buffer: $0) }
    let savedAt = Self.isoNow()
    let meta = FundsMeta(savedAt: savedAt, fetchedAt: fetchedAt, etag: etag)
    let saved = commitFunds(
      indexJson: indexJson,
      indexData: indexData,
      meta: meta,
      matrix: PriceMatrix(data: pricesData, dateCount: dateCount, rows: rows),
      currentFetchedAt: currentFetchedAt
    )
    return [
      "kind": "ok",
      "indexed": true,
      "indexJson": indexJson,
      "savedAt": savedAt,
      "fetchedAt": fetchedAt,
      "etag": etag ?? NSNull(),
      "saved": saved,
    ]
  }

  /// Replaces the saved funds unless what is saved (or what the app holds) is newer.
  private func commitFunds(indexJson: String, indexData: Data, meta: FundsMeta, matrix: PriceMatrix, currentFetchedAt: String?) -> Bool {
    guard let fetchedAt = meta.fetchedAt else {
      return false
    }
    if let currentFetchedAt, Self.isStrictlyNewer(currentFetchedAt, than: fetchedAt) {
      return false
    }
    lock.lock()
    ensureFundsMetaLoadedLocked()
    if let savedFetchedAt = fundsMeta?.fetchedAt, Self.isStrictlyNewer(savedFetchedAt, than: fetchedAt) {
      lock.unlock()
      return false
    }
    fundsMeta = meta
    fundsIndexJson = indexJson
    fundsIndexLoaded = true
    priceMatrix = matrix
    priceMatrixLoaded = true
    lock.unlock()

    let pricesURL = fundsPricesURL
    let pricesIndexURL = fundsPricesIndexURL
    let indexURL = fundsIndexURL
    let metaURL = fundsMetaURL
    ioQueue.async { [self] in
      write(matrix.data, to: pricesURL)
      let pricesIndex: [String: Any] = [
        "version": 1,
        "fetchedAt": fetchedAt,
        "dateCount": matrix.dateCount,
        "rows": matrix.rows,
        "checksum": Self.checksum(matrix.data),
      ]
      if let data = try? JSONSerialization.data(withJSONObject: pricesIndex) {
        write(data, to: pricesIndexURL)
      }
      write(indexData, to: indexURL)
      // Last, so a saved meta always describes files that are already written.
      if let data = try? JSONSerialization.data(withJSONObject: meta.dictionary) {
        write(data, to: metaURL)
      }
    }
    return true
  }

  private func ensureFundsMetaLoadedLocked() {
    guard !fundsMetaLoaded else {
      return
    }
    fundsMetaLoaded = true
    guard let data = try? Data(contentsOf: fundsMetaURL),
      let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else {
      return
    }
    fundsMeta = FundsMeta(
      savedAt: object["savedAt"] as? String,
      fetchedAt: object["fetchedAt"] as? String,
      etag: object["etag"] as? String
    )
  }

  /// The saved index JSON, read from disk (outside the lock) the first time.
  private func loadFundsIndex() -> String? {
    lock.lock()
    ensureFundsMetaLoadedLocked()
    if fundsIndexLoaded || fundsMeta == nil {
      let json = fundsMeta == nil ? nil : fundsIndexJson
      lock.unlock()
      return json
    }
    lock.unlock()
    let data = try? Data(contentsOf: fundsIndexURL)
    lock.lock()
    defer { lock.unlock() }
    if !fundsIndexLoaded {
      fundsIndexLoaded = true
      fundsIndexJson = data.map { String(decoding: $0, as: UTF8.self) }
    }
    return fundsIndexJson
  }

  /// The saved price matrix, memory-mapped from disk the first time.
  private func loadPriceMatrix() -> PriceMatrix? {
    lock.lock()
    ensureFundsMetaLoadedLocked()
    if priceMatrixLoaded || fundsMeta == nil {
      let matrix = fundsMeta == nil ? nil : priceMatrix
      lock.unlock()
      return matrix
    }
    lock.unlock()
    var loaded: PriceMatrix?
    if let indexData = try? Data(contentsOf: fundsPricesIndexURL),
      let object = (try? JSONSerialization.jsonObject(with: indexData)) as? [String: Any],
      let dateCount = (object["dateCount"] as? NSNumber)?.intValue,
      let rawRows = object["rows"] as? [String: Any],
      let checksum = object["checksum"] as? String,
      let data = try? Data(contentsOf: fundsPricesURL, options: .mappedIfSafe)
    {
      var rows = [String: Int]()
      for (code, value) in rawRows {
        if let row = (value as? NSNumber)?.intValue {
          rows[code] = row
        }
      }
      // Only a matrix that matches its index is used: its size, so a row read never leaves the
      // file, and its checksum, so a launch that stopped between the two writes never pairs a
      // new matrix with an old row map.
      if dateCount >= 0, data.count == rows.count * dateCount * MemoryLayout<Double>.size,
        Self.checksum(data) == checksum
      {
        loaded = PriceMatrix(data: data, dateCount: dateCount, rows: rows)
      }
    }
    lock.lock()
    defer { lock.unlock() }
    if !priceMatrixLoaded {
      priceMatrixLoaded = true
      priceMatrix = loaded
    }
    return priceMatrix
  }

  // MARK: - Helpers

  private func write(_ data: Data, to url: URL) {
    try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try? data.write(to: url, options: .atomic)
  }

  private static func passthrough(data: Data, etag: String?) -> VadeResult {
    return [
      "kind": "ok",
      "indexed": false,
      "indexJson": String(decoding: data, as: UTF8.self),
      "savedAt": NSNull(),
      "fetchedAt": NSNull(),
      "etag": etag ?? NSNull(),
      "saved": false,
    ]
  }

  private static func tagged(_ result: VadeResult, source: String) -> VadeResult {
    var tagged = result
    tagged["source"] = source
    return tagged
  }

  /// The app's `latestPriceOf`: the last price, dated by `priceDates` at the same index.
  static func latestPrice(prices: Any?, priceDates: [Any]?) -> [String: Any]? {
    guard let prices = prices as? [Any], !prices.isEmpty, let priceDates, prices.count == priceDates.count else {
      return nil
    }
    let last = prices.count - 1
    guard let price = finiteNumber(prices[last]), let date = nonEmptyString(priceDates[last]) else {
      return nil
    }
    return ["price": price, "date": date]
  }

  /// A JSON number that is finite; never a boolean (JavaScript's `typeof` tells them apart too).
  static func finiteNumber(_ value: Any?) -> Double? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
      return nil
    }
    let double = number.doubleValue
    return double.isFinite ? double : nil
  }

  static func nonEmptyString(_ value: Any?) -> String? {
    guard let string = value as? String, !string.isEmpty else {
      return nil
    }
    return string
  }

  static func parseDate(_ string: String) -> Date? {
    let withFraction = ISO8601DateFormatter()
    withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = withFraction.date(from: string) {
      return date
    }
    let plain = ISO8601DateFormatter()
    plain.formatOptions = [.withInternetDateTime]
    if let date = plain.date(from: string) {
      return date
    }
    let day = ISO8601DateFormatter()
    day.formatOptions = [.withFullDate]
    return day.date(from: string)
  }

  /// True when `candidate` is a later time than `reference`; false when either can't be read.
  static func isStrictlyNewer(_ candidate: String, than reference: String) -> Bool {
    if let candidateDate = parseDate(candidate), let referenceDate = parseDate(reference) {
      return candidateDate > referenceDate
    }
    if candidate.hasSuffix("Z") && reference.hasSuffix("Z") && candidate.count == reference.count {
      return candidate > reference
    }
    return false
  }

  /// Now as JavaScript's `toISOString()` writes it, e.g. `2026-12-07T08:15:32.123Z`.
  static func isoNow() -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.string(from: Date())
  }

  static func nowMs() -> Double {
    return Date().timeIntervalSince1970 * 1000
  }

  static func interval(_ ms: Double) -> DispatchTimeInterval {
    return .milliseconds(Int(max(ms, 1).rounded(.up)))
  }

  /// FNV-1a over the matrix's 64-bit words, as 16 hex digits.
  static func checksum(_ data: Data) -> String {
    var hash: UInt64 = 0xcbf2_9ce4_8422_2325
    data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
      let wordCount = raw.count / 8
      for index in 0..<wordCount {
        hash = (hash ^ raw.loadUnaligned(fromByteOffset: index * 8, as: UInt64.self)) &* 0x0000_0100_0000_01b3
      }
      for index in (wordCount * 8)..<raw.count {
        hash = (hash ^ UInt64(raw[index])) &* 0x0000_0100_0000_01b3
      }
    }
    return String(format: "%016llx", hash)
  }

  /// AsyncStorage's file name for a key: the lowercase hex MD5 of its UTF-8 bytes (`RCTMD5Hash`).
  static func md5Hex(_ key: String) -> String {
    return Insecure.MD5.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
  }
}

// MARK: - Types

private struct MarketMeta {
  let savedAt: String?
  let etag: String?

  var dictionary: [String: Any] {
    return ["savedAt": savedAt ?? NSNull(), "etag": etag ?? NSNull()]
  }
}

private struct FundsMeta {
  let savedAt: String?
  let fetchedAt: String?
  let etag: String?

  var dictionary: [String: Any] {
    return ["savedAt": savedAt ?? NSNull(), "fetchedAt": fetchedAt ?? NSNull(), "etag": etag ?? NSNull()]
  }
}

private struct PriceMatrix {
  /// `rows.count * dateCount` doubles, row by row.
  let data: Data
  let dateCount: Int
  let rows: [String: Int]
}

/// The launch download and whoever waits for it. Its `var`s are guarded by the store's lock.
private final class EarlyFetch: @unchecked Sendable {
  let url: String
  /// The saved market feed's ETag when the download was registered, sent as `If-None-Match`.
  let etag: String?
  var result: VadeResult?
  var waiters: [@Sendable (VadeResult) -> Void] = []
  var consumed = false

  init(url: String, etag: String?) {
    self.url = url
    self.etag = etag
  }
}

private enum DownloadOutcome {
  case ok(Data, etag: String?)
  case notModified(etag: String?)
  case httpError(Int)
  case timeout
  case networkError(String)

  var result: VadeResult {
    switch self {
    case .ok(let data, let etag):
      return ["kind": "ok", "body": String(decoding: data, as: UTF8.self), "etag": etag ?? NSNull()]
    case .notModified(let etag):
      return ["kind": "not-modified", "etag": etag ?? NSNull()]
    case .httpError(let status):
      return ["kind": "http-error", "status": status]
    case .timeout:
      return ["kind": "timeout"]
    case .networkError(let message):
      return ["kind": "network-error", "message": message]
    }
  }
}

/// Lets exactly one of several racing callbacks (a response and its deadline) run.
final class Once: @unchecked Sendable {
  private let lock = NSLock()
  private var claimed = false

  func claim() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if claimed {
      return false
    }
    claimed = true
    return true
  }
}
