// Vade's native store: a key-value store kept in memory, the market and funds caches, the
// downloads behind them, and what the launch learns before JavaScript runs. Foundation only (UIKit
// for the window's safe area and memory warnings), safe to call from any thread.

import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
#if canImport(UIKit)
import UIKit
#endif

/**
 The one store behind the `VadeNative` module, the boot subscriber and the funds list view.

 - Key-value strings live in memory and are written to `Application Support/vade-store/` on a
   serial background queue, so `getString`/`setString` never wait for the disk. On first use it
   imports the values React Native's AsyncStorage left in
   `Application Support/<bundle id>/RCTAsyncLocalStorage_V1` (small values at once, large ones when
   first read). Values over 64 KB are kept in memory only until written.
 - The market cache is `market.json` (the body exactly as served) plus `market_meta.json`
   (`savedAt`, `etag`). At launch it is read and parsed (`VadeMarketParser`) in the background, so
   JavaScript gets the parsed snapshot at once.
 - The funds cache is one binary archive, `funds_native.bin` (`VadeFundsArchive`), built off the
   JavaScript thread from a downloaded `funds.json` and memory-mapped once saved. Nothing about the
   funds is read at launch: the archive is opened the first time the Funds tab or a fund asks.
 - Downloads use their own `URLSession` (no cache, no cookies, no credentials), send
   `If-None-Match` when an ETag is known and time out over the whole response, like the JavaScript
   `fetchJson`. With no saved market feed the market download starts at launch; with one, it starts
   once the board is on screen (or JavaScript asks for it first).

 State is guarded by one lock that is never held across a download, a parse or a file read.
 */
public final class VadeStore: @unchecked Sendable {
  public static let shared = VadeStore()

  /// The market feed the store downloads before JavaScript asks for it.
  public static let marketURL = "https://omertekin2002.github.io/futuresyield/data/market.json"
  /// The time the launch download allows, the same as the app's `FETCH_TIMEOUT_MS`.
  public static let defaultTimeoutMs: Double = 10_000
  /// Values longer than this many UTF-8 bytes get their own file, so `kv.json` stays small.
  static let inlineValueLimit = 8 * 1024
  /// Values longer than this many UTF-8 bytes are read from their file each time, never kept.
  static let blobMemoryLimit = 64 * 1024
  /// Posted on the main queue when the funds archive is replaced (a new download, or the saved copy
  /// mapped in place of the one built in memory).
  public static let fundsArchiveDidChange = Notification.Name("VadeStoreFundsArchiveDidChange")

  // MARK: - Files

  let directory: URL
  /// The feed the launch download fetches (`marketURL`; another one in tests).
  private let earlyMarketURL: String
  private let kvManifestURL: URL
  private let kvBlobDirectory: URL
  private let legacyDirectory: URL?
  private let marketBodyURL: URL
  private let marketMetaURL: URL
  private let fundsArchiveURL: URL
  /// The funds files an earlier version wrote, deleted once the archive is saved.
  private let legacyFundsURLs: [URL]

  // MARK: - Queues and locks

  /// Guards every `var` below, never held across a download, a parse or a file read.
  private let lock = NSLock()
  /// Serializes the key-value manifest's first read, so it is read once.
  private let kvLoadLock = NSLock()
  /// Serializes the market cache's first read, so it is read and parsed once.
  private let marketLoadLock = NSLock()
  /// Serializes the funds archive's first read and each new archive's commit.
  private let fundsLock = NSLock()
  /// The launch's read and parse of the market cache; synchronous reads wait for it.
  private let marketLoadGroup = DispatchGroup()
  /// Every disk write, in the order it was asked for.
  private let ioQueue = DispatchQueue(label: "vade.store.io", qos: .utility)
  /// Parsing, indexing and download deadlines.
  private let workQueue = DispatchQueue(label: "vade.store.work", qos: .userInitiated, attributes: .concurrent)
  /// Guards `sessionStorage` only, so creating the session never blocks a reader of the store.
  private let sessionLock = NSLock()
  /// Created by the first download (see `session`); `nil` until then.
  private var sessionStorage: URLSession?

  // MARK: - State on `ioQueue` only

  private var didCreateDirectory = false
  private var didCreateBlobDirectory = false

  // MARK: - State (guarded by `lock`)

  private var didWarmBoot = false
  private var timings: [String: Double] = [:]

  private var kvLoaded = false
  private var legacyImported = false
  private var inlineValues: [String: String] = [:]
  /// Keys whose value is in its own file under `kv-blobs/`.
  private var blobKeys = Set<String>()
  /// Values of `blobKeys` up to `blobMemoryLimit`, already in memory.
  private var blobValues: [String: String] = [:]
  /// Values of `blobKeys` not written yet, any size, with the write that will save them.
  private var pendingBlobs: [String: (value: String, write: Int)] = [:]
  private var blobWriteCount = 0
  /// Keys whose value is still in AsyncStorage's own file; moved here when first read.
  private var legacyKeys = Set<String>()
  private var manifestFlushScheduled = false

  private var marketLoaded = false
  private var marketMeta: MarketMeta?
  /// The saved feed, parsed; `nil` when nothing is saved or the native reader doesn't take it.
  private var parsedMarket: NativeMarketSnapshotValue?
  /// The saved body, while it may still be needed in memory: not yet written, or unparsed.
  private var marketBodyData: Data?
  private var marketWrites = 0
  private var pendingMarketWrites = 0
  private var earlyFetch: EarlyFetch?

  private var fundsLoaded = false
  private var fundsArchive: VadeFundsArchive?
  /// Bumped each time a different archive is loaded or saved, so the list knows to reload.
  private var fundsRevision = 0

  private var pendingInitialURL: String?
  /// Whether JavaScript has read the launch URL (`consumeInitialURL`); a tap after that goes to
  /// `pendingNotificationPath` instead.
  private var initialURLRead = false
  /// A tapped notification's screen path, for the running shell to take once.
  private var pendingNotificationPath: String?
  private var initialSafeAreaInsets: EdgeInsetsValue?
  /// The JavaScript bundle, mapped and paged in at launch; dropped once the board is on screen.
  private var prewarmedBundleData: Data?
  private var boardReady = false
  private var memoryWarningObserver: NSObjectProtocol?

  // MARK: - Init

  /// No disk access: the directory is created by the first write.
  convenience init() {
    let applicationSupport =
      FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
    var legacyDirectory: URL?
    if let bundleIdentifier = Bundle.main.bundleIdentifier {
      legacyDirectory = applicationSupport
        .appendingPathComponent(bundleIdentifier, isDirectory: true)
        .appendingPathComponent("RCTAsyncLocalStorage_V1", isDirectory: true)
    }
    self.init(directory: applicationSupport.appendingPathComponent("vade-store", isDirectory: true), legacyDirectory: legacyDirectory)
  }

  init(directory: URL, legacyDirectory: URL?, earlyMarketURL: String = VadeStore.marketURL) {
    self.directory = directory
    self.legacyDirectory = legacyDirectory
    self.earlyMarketURL = earlyMarketURL
    kvManifestURL = directory.appendingPathComponent("kv.json")
    kvBlobDirectory = directory.appendingPathComponent("kv-blobs", isDirectory: true)
    marketBodyURL = directory.appendingPathComponent("market.json")
    marketMetaURL = directory.appendingPathComponent("market_meta.json")
    fundsArchiveURL = directory.appendingPathComponent("funds_native.bin")
    legacyFundsURLs = ["funds_index.json", "funds_prices.bin", "funds_prices_idx.json", "funds_meta.json"].map {
      directory.appendingPathComponent($0)
    }
  }

  deinit {
    if let memoryWarningObserver {
      NotificationCenter.default.removeObserver(memoryWarningObserver)
    }
  }

  /**
   The downloads' session, created the first time it is needed (never in `init`, which runs on the
   main thread at launch: creating a `URLSession` starts CFNetwork).
   */
  private var session: URLSession {
    sessionLock.lock()
    defer { sessionLock.unlock() }
    if let sessionStorage {
      return sessionStorage
    }
    let configuration = URLSessionConfiguration.default
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    configuration.urlCredentialStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    #if !canImport(FoundationNetworking)
    configuration.waitsForConnectivity = false
    #endif
    let created = URLSession(configuration: configuration)
    sessionStorage = created
    return created
  }

  // MARK: - Boot

  /**
   Starts the launch work, all of it in the background, and returns at once. Safe to call more
   than once: only the first call does anything.

   - The key-value manifest is read, so the first `getString` finds it in memory.
   - The market cache is read and parsed. With nothing saved, the market download starts right
     away; with a saved feed, when the board is on screen (`markBoardReady`) or JavaScript asks for
     it (`consumeEarlyMarketFetch`), whichever comes first.
   - The JavaScript bundle is mapped and paged in ahead of React Native reading it.

   The funds are never read here: they load the first time they are asked for.
   */
  public func warmBoot() {
    lock.lock()
    if didWarmBoot {
      lock.unlock()
      return
    }
    didWarmBoot = true
    setTimingLocked("warmBootStartMs", VadeTime.nowMs())
    lock.unlock()

    observeMemoryWarnings()
    workQueue.async { [self] in
      ensureKVLoaded()
    }
    marketLoadGroup.enter()
    workQueue.async { [self] in
      ensureMarketLoaded()
      marketLoadGroup.leave()
      lock.lock()
      let nothingSaved = marketMeta == nil
      setTimingLocked("marketLoadedMs", VadeTime.nowMs())
      lock.unlock()
      if nothingSaved {
        startEarlyMarketFetchIfNeeded()
      }
    }
    prewarmBundle()

    lock.lock()
    setTimingLocked("warmBootEndMs", VadeTime.nowMs())
    lock.unlock()
  }

  /**
   The board has drawn its first frame: the bundle no longer needs holding in memory, and the
   saved market feed's revalidation can start.
   */
  public func markBoardReady() {
    lock.lock()
    boardReady = true
    prewarmedBundleData = nil
    setTimingLocked("boardReadyMs", VadeTime.nowMs())
    lock.unlock()
    startEarlyMarketFetchIfNeeded()
  }

  /// Records a launch milestone (milliseconds since 1970), for `bootTimings()`. The first one wins.
  public func recordTiming(_ name: String, ms epochMs: Double) {
    lock.lock()
    setTimingLocked(name, epochMs)
    lock.unlock()
  }

  /// `recordTiming(_:ms:)`, as earlier versions called it.
  public func recordTiming(_ name: String, _ epochMs: Double) {
    recordTiming(name, ms: epochMs)
  }

  private func setTimingLocked(_ name: String, _ epochMs: Double) {
    if timings[name] == nil {
      timings[name] = epochMs
    }
  }

  /// Launch milestones in milliseconds since 1970, plus `nowMs`.
  public func bootTimings() -> [String: Double] {
    lock.lock()
    var result = timings
    lock.unlock()
    result["nowMs"] = VadeTime.nowMs()
    return result
  }

  /// Waits until every disk write asked for so far has finished.
  public func flushPendingWrites() {
    ioQueue.sync {}
  }

  /// Maps `main.jsbundle` and asks the kernel to read it ahead, on a low-priority queue.
  private func prewarmBundle() {
    DispatchQueue.global(qos: .utility).async { [self] in
      guard let url = Bundle.main.url(forResource: "main", withExtension: "jsbundle"),
        let data = try? Data(contentsOf: url, options: .mappedIfSafe)
      else {
        return
      }
      data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
        if let base = raw.baseAddress, raw.count > 0 {
          _ = posix_madvise(UnsafeMutableRawPointer(mutating: base), raw.count, POSIX_MADV_WILLNEED)
        }
      }
      lock.lock()
      if !boardReady {
        prewarmedBundleData = data
      }
      lock.unlock()
    }
  }

  // MARK: - Launch values

  /// A URL the app was opened with, kept for JavaScript to read at startup.
  public func setPendingInitialURL(_ url: String) {
    lock.lock()
    pendingInitialURL = url
    lock.unlock()
  }

  /// The URL the app was opened with, once: later calls return `nil`.
  public func consumeInitialURL() -> String? {
    lock.lock()
    defer { lock.unlock() }
    initialURLRead = true
    let url = pendingInitialURL
    pendingInitialURL = nil
    return url
  }

  /**
   A tapped notification's screen `path` (already checked by `VadeNotifications.alertPath`). Before
   JavaScript has read the launch URL (a tap that launched the app), it becomes that URL, as
   `vade://<path>`, so the first frame opens the screen; returns `false`. After that, it waits for the
   running shell (`consumeNotificationPath`, replacing an earlier one not yet taken); returns `true`,
   and the caller tells JavaScript.
   */
  public func openNotificationPath(_ path: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if !initialURLRead {
      pendingInitialURL = "vade://" + String(path.drop(while: { $0 == "/" }))
      return false
    }
    pendingNotificationPath = path
    return true
  }

  /// The screen path of a notification tapped while the app runs, once: later calls return `nil`.
  public func consumeNotificationPath() -> String? {
    lock.lock()
    defer { lock.unlock() }
    let path = pendingNotificationPath
    pendingNotificationPath = nil
    return path
  }

  /// The window's safe-area insets, in points, as the scene delegate measured them.
  public func setInitialSafeAreaInsets(top: Double, right: Double, bottom: Double, left: Double) {
    lock.lock()
    initialSafeAreaInsets = EdgeInsetsValue(top: top, right: right, bottom: bottom, left: left)
    lock.unlock()
  }

  /**
   The window's safe-area insets: as recorded at launch, else read from the key window on the main
   thread (waiting at most 50 ms when called from another thread, so a busy main thread can never
   block JavaScript), else zeros.
   */
  public func safeAreaInsets() -> EdgeInsetsValue {
    lock.lock()
    if let insets = initialSafeAreaInsets {
      lock.unlock()
      return insets
    }
    lock.unlock()
    #if canImport(UIKit)
    var measured: EdgeInsetsValue?
    if Thread.isMainThread {
      measured = MainActor.assumeIsolated { Self.keyWindowInsets() }
    } else {
      let box = InsetsBox()
      let semaphore = DispatchSemaphore(value: 0)
      DispatchQueue.main.async {
        box.value = MainActor.assumeIsolated { Self.keyWindowInsets() }
        semaphore.signal()
      }
      if semaphore.wait(timeout: .now() + .milliseconds(50)) == .success {
        measured = box.value
      }
    }
    if let measured {
      lock.lock()
      if initialSafeAreaInsets == nil {
        initialSafeAreaInsets = measured
      }
      lock.unlock()
      return measured
    }
    #endif
    return EdgeInsetsValue(top: 0, right: 0, bottom: 0, left: 0)
  }

  #if canImport(UIKit)
  @MainActor
  private static func keyWindowInsets() -> EdgeInsetsValue? {
    var fallback: UIWindow?
    for scene in UIApplication.shared.connectedScenes {
      guard let windowScene = scene as? UIWindowScene else {
        continue
      }
      for window in windowScene.windows {
        if window.isKeyWindow {
          return EdgeInsetsValue(window.safeAreaInsets)
        }
        if fallback == nil {
          fallback = window
        }
      }
    }
    return fallback.map { EdgeInsetsValue($0.safeAreaInsets) }
  }
  #endif

  // MARK: - Memory

  private func observeMemoryWarnings() {
    #if canImport(UIKit)
    let observer = NotificationCenter.default.addObserver(
      forName: NSNotification.Name("UIApplicationDidReceiveMemoryWarningNotification"),
      object: nil,
      queue: nil
    ) { [weak self] _ in
      self?.handleMemoryWarning()
    }
    lock.lock()
    memoryWarningObserver = observer
    lock.unlock()
    #endif
  }

  /// Drops what can be read again from disk: large values, the market body, the prewarmed bundle.
  func handleMemoryWarning() {
    lock.lock()
    blobValues.removeAll()
    if pendingMarketWrites == 0 {
      marketBodyData = nil
    }
    prewarmedBundleData = nil
    lock.unlock()
  }

  // MARK: - Key-value strings

  public func getString(_ key: String) -> String? {
    ensureKVLoaded()
    lock.lock()
    if let value = inlineValues[key] {
      lock.unlock()
      return value
    }
    if let pending = pendingBlobs[key] {
      lock.unlock()
      return pending.value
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
    ensureKVLoaded()
    lock.lock()
    storeLocked(key, value)
    lock.unlock()
  }

  public func remove(_ key: String) {
    ensureKVLoaded()
    lock.lock()
    let hadValue = inlineValues.removeValue(forKey: key) != nil
    let hadBlob = blobKeys.remove(key) != nil
    let hadLegacy = legacyKeys.remove(key) != nil
    blobValues[key] = nil
    pendingBlobs[key] = nil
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
        pendingBlobs[key] = nil
        deleteBlobLater(key)
      }
    } else {
      inlineValues[key] = nil
      blobKeys.insert(key)
      blobValues[key] = nil
      blobWriteCount += 1
      pendingBlobs[key] = (value, blobWriteCount)
      writeBlobLater(key, value, write: blobWriteCount)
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
    if let pending = pendingBlobs[key] {
      return pending.value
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
    if data.count <= Self.blobMemoryLimit {
      blobValues[key] = value
    }
    return value
  }

  private func readLegacy(_ key: String) -> String? {
    guard let url = legacyDirectory?.appendingPathComponent(VadeMD5.hex(key)) else {
      return nil
    }
    let data = try? Data(contentsOf: url)
    lock.lock()
    defer { lock.unlock() }
    guard legacyKeys.contains(key) else {
      return inlineValues[key] ?? pendingBlobs[key]?.value ?? blobValues[key]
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

  /// Reads the manifest (and, once, AsyncStorage's) the first time; the files are read outside `lock`.
  private func ensureKVLoaded() {
    lock.lock()
    let loaded = kvLoaded
    lock.unlock()
    if loaded {
      return
    }
    kvLoadLock.lock()
    defer { kvLoadLock.unlock() }
    lock.lock()
    let loadedMeanwhile = kvLoaded
    lock.unlock()
    if loadedMeanwhile {
      return
    }

    var values: [String: String] = [:]
    var files = Set<String>()
    var legacy = Set<String>()
    var imported = false
    if let data = try? Data(contentsOf: kvManifestURL),
      let manifest = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    {
      if let stored = manifest["values"] as? [String: Any] {
        for (key, value) in stored {
          if let string = value as? String {
            values[key] = string
          }
        }
      }
      files = Set((manifest["files"] as? [Any])?.compactMap { $0 as? String } ?? [])
      legacy = Set((manifest["legacy"] as? [Any])?.compactMap { $0 as? String } ?? [])
      imported = manifest["legacyImported"] as? Bool ?? false
    }
    // AsyncStorage's manifest, read once: `nil` when it can't be read now (e.g. data protection
    // before the first unlock), so it is tried again on the next launch.
    var legacyManifest: [String: Any]?
    var legacyMissing = false
    if !imported {
      if let legacyDirectory {
        let manifestURL = legacyDirectory.appendingPathComponent("manifest.json")
        if FileManager.default.fileExists(atPath: manifestURL.path) {
          if let data = try? Data(contentsOf: manifestURL) {
            legacyManifest = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
          }
        } else {
          legacyMissing = true
        }
      } else {
        legacyMissing = true
      }
    }

    lock.lock()
    kvLoaded = true
    inlineValues = values
    blobKeys = files
    legacyKeys = legacy
    legacyImported = imported
    if !imported {
      if let legacyManifest {
        importLegacyLocked(legacyManifest)
        legacyImported = true
        scheduleManifestFlushLocked()
      } else if legacyMissing {
        legacyImported = true
        scheduleManifestFlushLocked()
      }
    }
    lock.unlock()
  }

  /**
   Takes over AsyncStorage's values: small ones (kept in its `manifest.json`) are copied now, large
   ones (a file named by the MD5 of the key, `null` in the manifest) are remembered and moved when
   first read. A key this store already has keeps its value. AsyncStorage's files are left untouched.
   */
  private func importLegacyLocked(_ manifest: [String: Any]) {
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
        writeOnIOQueue(data, to: kvManifestURL)
      }
    }
  }

  private func blobURL(for key: String) -> URL {
    return kvBlobDirectory.appendingPathComponent(VadeMD5.hex(key))
  }

  private func writeBlobLater(_ key: String, _ value: String, write: Int) {
    let url = blobURL(for: key)
    ioQueue.async { [self] in
      ensureDirectoriesOnIOQueue(blobs: true)
      try? Data(value.utf8).write(to: url, options: .atomic)
      lock.lock()
      // Written: kept in memory only if small, and only if no newer value replaced it meanwhile.
      if pendingBlobs[key]?.write == write {
        pendingBlobs[key] = nil
        if value.utf8.count <= Self.blobMemoryLimit {
          blobValues[key] = value
        }
      }
      lock.unlock()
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
   Reads `market_meta.json` and `market.json` and parses the feed, once; the files are read and
   parsed outside `lock`. A save made meanwhile wins over what was read.
   */
  private func ensureMarketLoaded() {
    lock.lock()
    let loaded = marketLoaded
    lock.unlock()
    if loaded {
      return
    }
    marketLoadLock.lock()
    defer { marketLoadLock.unlock() }
    lock.lock()
    let loadedMeanwhile = marketLoaded
    lock.unlock()
    if loadedMeanwhile {
      return
    }
    var meta: MarketMeta?
    var body: Data?
    var parsed: NativeMarketSnapshotValue?
    if let metaData = try? Data(contentsOf: marketMetaURL),
      let object = (try? JSONSerialization.jsonObject(with: metaData)) as? [String: Any],
      let data = try? Data(contentsOf: marketBodyURL)
    {
      meta = MarketMeta(savedAt: object["savedAt"] as? String, etag: object["etag"] as? String)
      body = data
      parsed = VadeMarketParser.parse(data)
    }
    lock.lock()
    if !marketLoaded {
      marketLoaded = true
      marketMeta = meta
      parsedMarket = parsed
      // Kept only when JavaScript must read it (the native reader didn't take it).
      marketBodyData = parsed == nil ? body : nil
    }
    lock.unlock()
  }

  /// The saved feed, parsed, with when it was saved and its ETag; `nil` when there is none the
  /// native reader takes (JavaScript then reads `marketCache()`).
  func marketSnapshot() -> (snapshot: NativeMarketSnapshotValue, savedAt: String?, etag: String?)? {
    // The launch's read and parse is usually done; if it is under way, wait for it.
    _ = marketLoadGroup.wait(timeout: .now() + .seconds(3))
    ensureMarketLoaded()
    lock.lock()
    defer { lock.unlock() }
    guard let snapshot = parsedMarket, let meta = marketMeta else {
      return nil
    }
    return (snapshot, meta.savedAt, meta.etag)
  }

  /**
   Saves a feed body JavaScript read itself (one the native reader didn't take), exactly as served,
   with when it was saved and its ETag. Memory is updated at once; the files are written in the
   background, body first, so an ETag on disk never describes an older body.
   */
  @discardableResult
  public func saveMarketCache(rawJson: String, savedAt: String, etag: String?) -> Bool {
    ensureMarketLoaded()
    commitMarket(body: Data(rawJson.utf8), parsed: nil, meta: MarketMeta(savedAt: savedAt, etag: etag))
    return true
  }

  /// `{ rawJson, savedAt, etag }`, or `nil` with no saved market feed.
  public func marketCache() -> [String: Any]? {
    ensureMarketLoaded()
    lock.lock()
    guard let meta = marketMeta else {
      lock.unlock()
      return nil
    }
    let body = marketBodyData
    lock.unlock()
    guard let data = body ?? (try? Data(contentsOf: marketBodyURL)) else {
      return nil
    }
    return ["rawJson": Self.text(data), "savedAt": meta.savedAt ?? NSNull(), "etag": meta.etag ?? NSNull()]
  }

  /// The saved market feed's ETag.
  func cachedMarketEtag() -> String? {
    ensureMarketLoaded()
    lock.lock()
    defer { lock.unlock() }
    return marketMeta?.etag
  }

  /// Replaces the saved feed in memory and writes it in the background.
  private func commitMarket(body: Data, parsed: NativeMarketSnapshotValue?, meta: MarketMeta) {
    lock.lock()
    marketLoaded = true
    marketMeta = meta
    parsedMarket = parsed
    marketBodyData = body
    marketWrites += 1
    pendingMarketWrites += 1
    let write = marketWrites
    lock.unlock()
    let bodyURL = marketBodyURL
    let metaURL = marketMetaURL
    ioQueue.async { [self] in
      writeOnIOQueue(body, to: bodyURL)
      if let data = try? JSONSerialization.data(withJSONObject: meta.dictionary) {
        writeOnIOQueue(data, to: metaURL)
      }
      lock.lock()
      pendingMarketWrites -= 1
      // On disk now: a parsed feed needs no copy of its body in memory.
      if write == marketWrites && parsedMarket != nil {
        marketBodyData = nil
      }
      lock.unlock()
    }
  }

  /**
   A downloaded feed for JavaScript: parsed and saved (unless it was published before the shown
   one, `currentGeneratedAt`, or the saved one), or the body as served when the native reader
   doesn't take it.
   */
  private func marketOutcome(_ download: DownloadOutcome, currentGeneratedAt: String?) -> MarketFetchOutcome {
    switch download {
    case .ok(let data, let etag):
      guard let snapshot = VadeMarketParser.parse(data) else {
        return .unparsed(body: Self.text(data), etag: etag)
      }
      let savedAt = VadeTime.isoNow()
      saveMarketUnlessOlder(snapshot, body: data, meta: MarketMeta(savedAt: savedAt, etag: etag), currentGeneratedAt: currentGeneratedAt)
      return .parsed(snapshot, savedAt: savedAt, etag: etag)
    case .notModified(let etag):
      return .notModified(etag: etag)
    case .httpError(let status):
      return .httpError(status)
    case .timeout:
      return .timeout
    case .networkError(let message):
      return .networkError(message)
    }
  }

  /// `newerFromRefresh`: saves unless the candidate was published strictly before what is shown or saved.
  private func saveMarketUnlessOlder(
    _ snapshot: NativeMarketSnapshotValue,
    body: Data,
    meta: MarketMeta,
    currentGeneratedAt: String?
  ) {
    if let currentGeneratedAt, let currentMs = VadeTime.epochMs(currentGeneratedAt), snapshot.generatedAtMs < currentMs {
      return
    }
    ensureMarketLoaded()
    lock.lock()
    let saved = parsedMarket
    lock.unlock()
    if let saved, snapshot.generatedAtMs < saved.generatedAtMs {
      return
    }
    commitMarket(body: body, parsed: snapshot, meta: meta)
  }

  // MARK: - Market downloads

  /**
   Downloads the market feed (with `If-None-Match: etag` when given) and parses it off the
   JavaScript thread: parsed and saved unless older than `currentGeneratedAt` or the saved feed.
   */
  func fetchMarket(
    url: String,
    etag: String?,
    currentGeneratedAt: String?,
    timeoutMs: Double,
    completion: @escaping @Sendable (MarketFetchOutcome) -> Void
  ) {
    download(url: url, etag: etag, timeoutMs: timeoutMs) { [self] outcome in
      workQueue.async { [self] in
        completion(marketOutcome(outcome, currentGeneratedAt: currentGeneratedAt))
      }
    }
  }

  /// A plain conditional GET: `{ kind: "ok", body, etag }` and the other `FetchResult`s.
  func fetchConditional(
    url: String,
    etag: String?,
    timeoutMs: Double,
    completion: @escaping @Sendable (MarketFetchOutcome) -> Void
  ) {
    download(url: url, etag: etag, timeoutMs: timeoutMs) { outcome in
      switch outcome {
      case .ok(let data, let etag):
        completion(.raw(body: Self.text(data), etag: etag))
      case .notModified(let etag):
        completion(.notModified(etag: etag))
      case .httpError(let status):
        completion(.httpError(status))
      case .timeout:
        completion(.timeout)
      case .networkError(let message):
        completion(.networkError(message))
      }
    }
  }

  /**
   Starts the launch download of the market feed, once, with the saved feed's ETag. The request is
   sent from a background queue; `consumeEarlyMarketFetch` waits for its result.
   */
  private func startEarlyMarketFetchIfNeeded() {
    ensureMarketLoaded()
    lock.lock()
    guard earlyFetch == nil else {
      lock.unlock()
      return
    }
    let fetch = EarlyFetch(url: earlyMarketURL, etag: marketMeta?.etag)
    earlyFetch = fetch
    setTimingLocked("earlyFetchStartMs", VadeTime.nowMs())
    lock.unlock()
    workQueue.async { [self] in
      download(
        url: fetch.url,
        etag: fetch.etag,
        timeoutMs: Self.defaultTimeoutMs,
        onRequestSent: { [self] in
          recordTiming("earlyFetchRequestMs", ms: VadeTime.nowMs())
        },
        completion: { [self] outcome in
          workQueue.async { [self] in
            finishEarlyFetch(fetch, marketOutcome(outcome, currentGeneratedAt: nil))
          }
        }
      )
    }
  }

  /// Hands the launch download's result to whoever waits for it, else keeps it until it is asked for.
  private func finishEarlyFetch(_ fetch: EarlyFetch, _ outcome: MarketFetchOutcome) {
    lock.lock()
    setTimingLocked("earlyFetchEndMs", VadeTime.nowMs())
    fetch.finished = true
    let waiters = fetch.waiters
    fetch.waiters = []
    // Kept only while nobody has asked yet: once asked (and answered or timed out), dropped.
    if waiters.isEmpty && !fetch.consumed {
      fetch.outcome = outcome
    }
    lock.unlock()
    for waiter in waiters {
      waiter.deliver(outcome)
    }
  }

  /**
   The launch download's result for `url`, the first time it is asked for (starting it if it
   hasn't started, waiting for it up to `timeoutMs`), with `source: "early"`. Later calls, or
   another URL, download again with the saved feed's ETag, with `source: "fresh"`. A
   `not-modified` result means the saved feed is current.
   */
  func consumeEarlyMarketFetch(
    url: String,
    timeoutMs: Double,
    completion: @escaping @Sendable (MarketFetchOutcome, _ source: String) -> Void
  ) {
    if url == earlyMarketURL {
      startEarlyMarketFetchIfNeeded()
    }
    lock.lock()
    if let fetch = earlyFetch, fetch.url == url, !fetch.consumed {
      fetch.consumed = true
      if let outcome = fetch.outcome {
        fetch.outcome = nil
        lock.unlock()
        completion(outcome, "early")
        return
      }
      let waiter = EarlyFetchWaiter { outcome in
        completion(outcome, "early")
      }
      fetch.waiters.append(waiter)
      lock.unlock()
      let deadline = DispatchWorkItem { [weak self, weak waiter, weak fetch] in
        guard let self, let waiter else {
          return
        }
        self.lock.lock()
        fetch?.waiters.removeAll { $0 === waiter }
        self.lock.unlock()
        waiter.deliver(.timeout)
      }
      waiter.setDeadline(deadline)
      workQueue.asyncAfter(deadline: .now() + Self.interval(timeoutMs), execute: deadline)
      return
    }
    lock.unlock()
    fetchMarket(url: url, etag: cachedMarketEtag(), currentGeneratedAt: nil, timeoutMs: timeoutMs) { outcome in
      completion(outcome, "fresh")
    }
  }

  // MARK: - Downloads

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
    let pending = PendingDownload(completion)
    let task = session.dataTask(with: request) { data, response, error in
      pending.finish(Self.outcome(data: data, response: response, error: error, requestEtag: etag))
    }
    // `timeoutInterval` only limits the gap between packets: this deadline covers the whole response.
    let deadline = DispatchWorkItem { [weak pending, weak task] in
      task?.cancel()
      pending?.finish(.timeout)
    }
    pending.setDeadline(deadline)
    workQueue.asyncAfter(deadline: .now() + Self.interval(timeoutMs), execute: deadline)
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
   Downloads `funds.json` (conditionally, with `etag`) and indexes it on a background queue into a
   new archive, which replaces the saved one (`saved: true`) unless `currentFetchedAt` or the saved
   archive was published later. A body that is not JSON is `invalid-json`; JSON the reader doesn't
   index comes back as served (`indexed: false`), so the app's reader reports what is wrong.
   */
  func fetchAndIndexFunds(
    url: String,
    etag: String?,
    currentFetchedAt: String?,
    timeoutMs: Double,
    completion: @escaping @Sendable (FundsIndexOutcome) -> Void
  ) {
    download(url: url, etag: etag, timeoutMs: timeoutMs) { [self] outcome in
      switch outcome {
      case .ok(let data, let responseEtag):
        workQueue.async { [self] in
          completion(indexFunds(data: data, etag: responseEtag, currentFetchedAt: currentFetchedAt))
        }
      case .notModified(let etag):
        completion(.notModified(etag: etag))
      case .httpError(let status):
        completion(.httpError(status))
      case .timeout:
        completion(.timeout)
      case .networkError(let message):
        completion(.networkError(message))
      }
    }
  }

  private func indexFunds(data: Data, etag: String?, currentFetchedAt: String?) -> FundsIndexOutcome {
    switch VadeFundsBuilder.build(body: data, savedAt: VadeTime.isoNow(), etag: etag) {
    case .invalidJSON:
      return .invalidJSON
    case .unsupported:
      return .unindexed(rawBody: Self.text(data), etag: etag)
    case .archive(let bytes):
      guard let archive = VadeFundsArchive(storage: bytes) else {
        return .unindexed(rawBody: Self.text(data), etag: etag)
      }
      return commitFunds(archive, currentFetchedAt: currentFetchedAt)
    }
  }

  /// `isOlderFunds`: published strictly before (`false` when either time can't be read).
  private static func isOlder(_ candidateMs: Double?, than referenceMs: Double?) -> Bool {
    guard let candidateMs, let referenceMs else {
      return false
    }
    return candidateMs < referenceMs
  }

  /// Makes `archive` the current one and saves it, unless what is shown or saved is newer.
  private func commitFunds(_ archive: VadeFundsArchive, currentFetchedAt: String?) -> FundsIndexOutcome {
    fundsLock.lock()
    ensureFundsLoadedHoldingFundsLock()
    lock.lock()
    var saved = !Self.isOlder(archive.fetchedAtMs, than: currentFetchedAt.flatMap(VadeTime.epochMs))
    if saved, let current = fundsArchive, Self.isOlder(archive.fetchedAtMs, than: current.fetchedAtMs) {
      saved = false
    }
    if saved {
      fundsArchive = archive
      fundsRevision += 1
    }
    let revision = fundsRevision
    lock.unlock()
    fundsLock.unlock()

    if saved {
      postFundsArchiveChange()
      let url = fundsArchiveURL
      let legacyURLs = legacyFundsURLs
      ioQueue.async { [self] in
        ensureDirectoriesOnIOQueue(blobs: false)
        guard (try? archive.storage.write(to: url, options: .atomic)) != nil else {
          return
        }
        for legacyURL in legacyURLs {
          try? FileManager.default.removeItem(at: legacyURL)
        }
        // Saved: read it from the file from now on, so the copy built in memory is freed.
        guard let mapped = VadeFundsArchive.open(url: url) else {
          return
        }
        lock.lock()
        let replaced = fundsArchive === archive
        if replaced {
          fundsArchive = mapped
        }
        lock.unlock()
        if replaced {
          postFundsArchiveChange()
        }
      }
    }
    return .indexed(FundsSummaryValue(archive: archive, revision: revision), saved: saved)
  }

  /// Opens the saved archive the first time the funds are asked for.
  private func ensureFundsLoaded() {
    lock.lock()
    let loaded = fundsLoaded
    lock.unlock()
    if loaded {
      return
    }
    fundsLock.lock()
    ensureFundsLoadedHoldingFundsLock()
    fundsLock.unlock()
  }

  private func ensureFundsLoadedHoldingFundsLock() {
    lock.lock()
    let loaded = fundsLoaded
    lock.unlock()
    if loaded {
      return
    }
    let archive = VadeFundsArchive.open(url: fundsArchiveURL)
    lock.lock()
    if !fundsLoaded {
      fundsLoaded = true
      fundsArchive = archive
      if archive != nil {
        fundsRevision += 1
      }
    }
    lock.unlock()
  }

  private func postFundsArchiveChange() {
    DispatchQueue.main.async {
      NotificationCenter.default.post(name: Self.fundsArchiveDidChange, object: nil)
    }
  }

  /// The current archive and its revision, or `nil` with none saved.
  func currentFundsArchive() -> (archive: VadeFundsArchive, revision: Int)? {
    ensureFundsLoaded()
    lock.lock()
    defer { lock.unlock() }
    return fundsArchive.map { ($0, fundsRevision) }
  }

  /// `CachedFundsSummary` of the saved archive, or `nil` with none.
  func fundsSummary() -> FundsSummaryValue? {
    return currentFundsArchive().map { FundsSummaryValue(archive: $0.archive, revision: $0.revision) }
  }

  /// One fund of the saved archive (the first with `code`), or `nil`.
  func fundDetail(code: String) -> FundDetailValue? {
    guard let current = currentFundsArchive(), let index = current.archive.index(ofCode: code) else {
      return nil
    }
    return FundDetailValue(archive: current.archive, index: index)
  }

  /// A fund's daily prices (a gap as `nil`), or `nil` when it has no series or nothing is saved.
  public func fundPrices(code: String) -> [Double?]? {
    guard let current = currentFundsArchive(), let index = current.archive.index(ofCode: code) else {
      return nil
    }
    return current.archive.prices(index)
  }

  /// `{ indexJson, savedAt, fetchedAt, etag }`, the index an earlier version read, rebuilt from the archive.
  public func cachedFundsIndex() -> [String: Any]? {
    guard let archive = currentFundsArchive()?.archive else {
      return nil
    }
    return [
      "indexJson": archive.legacyIndexJSON(),
      "savedAt": archive.savedAt ?? NSNull(),
      "fetchedAt": archive.fetchedAt,
      "etag": archive.etag ?? NSNull(),
    ]
  }

  // MARK: - Helpers

  /// Creates the store's directory (and the blobs' one) the first time a file is written.
  private func ensureDirectoriesOnIOQueue(blobs: Bool) {
    if !didCreateDirectory {
      try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      didCreateDirectory = true
    }
    if blobs && !didCreateBlobDirectory {
      try? FileManager.default.createDirectory(at: kvBlobDirectory, withIntermediateDirectories: true)
      didCreateBlobDirectory = true
    }
  }

  private func writeOnIOQueue(_ data: Data, to url: URL) {
    ensureDirectoriesOnIOQueue(blobs: false)
    try? data.write(to: url, options: .atomic)
  }

  /// A body as `fetch`'s `text()` reads it: invalid UTF-8 replaced, a byte order mark dropped.
  static func text(_ data: Data) -> String {
    let text = String(decoding: data, as: UTF8.self)
    return text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
  }

  static func interval(_ ms: Double) -> DispatchTimeInterval {
    return .milliseconds(Int(min(max(ms, 1), 86_400_000).rounded(.up)))
  }
}

// MARK: - Types

/// Safe-area insets in points.
public struct EdgeInsetsValue: Equatable, Sendable {
  public var top: Double
  public var right: Double
  public var bottom: Double
  public var left: Double

  public init(top: Double, right: Double, bottom: Double, left: Double) {
    self.top = top
    self.right = right
    self.bottom = bottom
    self.left = left
  }

  #if canImport(UIKit)
  init(_ insets: UIEdgeInsets) {
    self.init(top: Double(insets.top), right: Double(insets.right), bottom: Double(insets.bottom), left: Double(insets.left))
  }
  #endif
}

private final class InsetsBox: @unchecked Sendable {
  var value: EdgeInsetsValue?
}

private struct MarketMeta {
  let savedAt: String?
  let etag: String?

  var dictionary: [String: Any] {
    return ["savedAt": savedAt ?? NSNull(), "etag": etag ?? NSNull()]
  }
}

/// The launch download and whoever waits for it. Its `var`s are guarded by the store's lock.
private final class EarlyFetch: @unchecked Sendable {
  let url: String
  /// The saved market feed's ETag when the download started, sent as `If-None-Match`.
  let etag: String?
  /// The result, kept until it is asked for.
  var outcome: MarketFetchOutcome?
  var finished = false
  var waiters: [EarlyFetchWaiter] = []
  var consumed = false

  init(url: String, etag: String?) {
    self.url = url
    self.etag = etag
  }
}

/// One wait for the launch download: answered once, by the result or its deadline.
private final class EarlyFetchWaiter: @unchecked Sendable {
  private let lock = NSLock()
  private var completion: (@Sendable (MarketFetchOutcome) -> Void)?
  private var deadline: DispatchWorkItem?

  init(_ completion: @escaping @Sendable (MarketFetchOutcome) -> Void) {
    self.completion = completion
  }

  func setDeadline(_ deadline: DispatchWorkItem) {
    lock.lock()
    if completion == nil {
      deadline.cancel()
    } else {
      self.deadline = deadline
    }
    lock.unlock()
  }

  func deliver(_ outcome: MarketFetchOutcome) {
    lock.lock()
    let completion = self.completion
    self.completion = nil
    let deadline = self.deadline
    self.deadline = nil
    lock.unlock()
    deadline?.cancel()
    completion?(outcome)
  }
}

/// A download in flight: finished once, by its response or its deadline, which then lets go of
/// the completion (and whatever it holds) at once.
private final class PendingDownload: @unchecked Sendable {
  private let lock = NSLock()
  private var completion: (@Sendable (DownloadOutcome) -> Void)?
  private var deadline: DispatchWorkItem?

  init(_ completion: @escaping @Sendable (DownloadOutcome) -> Void) {
    self.completion = completion
  }

  func setDeadline(_ deadline: DispatchWorkItem) {
    lock.lock()
    if completion == nil {
      deadline.cancel()
    } else {
      self.deadline = deadline
    }
    lock.unlock()
  }

  func finish(_ outcome: DownloadOutcome) {
    lock.lock()
    let completion = self.completion
    self.completion = nil
    let deadline = self.deadline
    self.deadline = nil
    lock.unlock()
    deadline?.cancel()
    completion?(outcome)
  }
}

private enum DownloadOutcome {
  case ok(Data, etag: String?)
  case notModified(etag: String?)
  case httpError(Int)
  case timeout
  case networkError(String)
}

/// MD5 (RFC 1321), only to name files as AsyncStorage did: the lowercase hex digest of a key's UTF-8.
enum VadeMD5 {
  private static let shifts: [UInt32] = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]

  private static let constants: [UInt32] = (0..<64).map { index in
    UInt32(truncatingIfNeeded: Int64(abs(sin(Double(index + 1))) * 4_294_967_296))
  }

  static func hex(_ text: String) -> String {
    var message = Array(text.utf8)
    let bitLength = UInt64(message.count) &* 8
    message.append(0x80)
    while message.count % 64 != 56 {
      message.append(0)
    }
    withUnsafeBytes(of: bitLength.littleEndian) { message.append(contentsOf: $0) }

    var a0: UInt32 = 0x6745_2301
    var b0: UInt32 = 0xEFCD_AB89
    var c0: UInt32 = 0x98BA_DCFE
    var d0: UInt32 = 0x1032_5476
    var words = [UInt32](repeating: 0, count: 16)
    for chunk in stride(from: 0, to: message.count, by: 64) {
      for index in 0..<16 {
        let at = chunk + index * 4
        words[index] =
          UInt32(message[at]) | UInt32(message[at + 1]) << 8 | UInt32(message[at + 2]) << 16 | UInt32(message[at + 3]) << 24
      }
      var a = a0
      var b = b0
      var c = c0
      var d = d0
      for index in 0..<64 {
        var f: UInt32
        let g: Int
        switch index {
        case 0..<16:
          f = (b & c) | (~b & d)
          g = index
        case 16..<32:
          f = (d & b) | (~d & c)
          g = (5 * index + 1) % 16
        case 32..<48:
          f = b ^ c ^ d
          g = (3 * index + 5) % 16
        default:
          f = c ^ (b | ~d)
          g = (7 * index) % 16
        }
        f = f &+ a &+ constants[index] &+ words[g]
        a = d
        d = c
        c = b
        b = b &+ (f << shifts[index] | f >> (32 - shifts[index]))
      }
      a0 = a0 &+ a
      b0 = b0 &+ b
      c0 = c0 &+ c
      d0 = d0 &+ d
    }
    var out = ""
    out.reserveCapacity(32)
    let digits = Array("0123456789abcdef")
    for word in [a0, b0, c0, d0] {
      for shift in stride(from: 0, to: 32, by: 8) {
        let byte = Int((word >> UInt32(shift)) & 0xFF)
        out.append(digits[byte >> 4])
        out.append(digits[byte & 0x0F])
      }
    }
    return out
  }
}
