// The `VadeNative` Expo module: the store's synchronous reads and writes, its downloads, the chart
// view, the SF Symbol view, the Funds tab's list and the alerts' local notifications.

import ExpoModulesCore
import os.log
import UIKit

private let vadePerfLog = OSLog(subsystem: "io.github.omertekin2002.vade", category: "perf")

public final class VadeNativeModule: Module {
  /// Forwards `VadeNotifications.didTapAlert` as `onNotificationTap` while JavaScript listens.
  private var notificationTapObserver: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("VadeNative")

    // A tapped notification left a path for `consumeNotificationPathSync`.
    Events("onNotificationTap")

    OnStartObserving {
      guard self.notificationTapObserver == nil else {
        return
      }
      self.notificationTapObserver = NotificationCenter.default.addObserver(
        forName: VadeNotifications.didTapAlert,
        object: nil,
        queue: nil
      ) { [weak self] _ in
        self?.sendEvent("onNotificationTap", [:])
      }
    }

    OnStopObserving {
      if let observer = self.notificationTapObserver {
        NotificationCenter.default.removeObserver(observer)
        self.notificationTapObserver = nil
      }
    }

    Constant("marketURL") {
      return VadeStore.marketURL
    }

    // MARK: - Key-value strings (memory first; written to disk in the background)

    Function("getStringSync") { (key: String) -> String? in
      return VadeStore.shared.getString(key)
    }

    Function("setStringSync") { (key: String, value: String) in
      VadeStore.shared.setString(key, value)
    }

    Function("removeSync") { (key: String) in
      VadeStore.shared.remove(key)
    }

    Function("flushSync") {
      VadeStore.shared.flushPendingWrites()
    }

    // MARK: - Market cache

    Function("getMarketCacheSync") { () -> [String: Any]? in
      return VadeStore.shared.marketCache()
    }

    Function("saveMarketCacheSync") { (rawJson: String, savedAt: String, etag: String?) -> Bool in
      return VadeStore.shared.saveMarketCache(rawJson: rawJson, savedAt: savedAt, etag: etag)
    }

    // MARK: - Funds cache

    Function("getCachedFundsIndexSync") { () -> [String: Any]? in
      return VadeStore.shared.cachedFundsIndex()
    }

    Function("getFundPricesSync") { (code: String) -> [Double?]? in
      return VadeStore.shared.fundPrices(code: code)
    }

    // MARK: - Launch

    Function("getBootTimingsSync") { () -> [String: Double] in
      return VadeStore.shared.bootTimings()
    }

    Function("logPerf") { (message: String) in
      os_log("%{public}@", log: vadePerfLog, type: .default, message)
    }

    // The safe-area insets the app delegate saw at launch, so the first frame lays out without
    // waiting for React Native's safe-area provider.
    Function("getInitialSafeAreaInsetsSync") { () -> EdgeInsetsRecord in
      return EdgeInsetsRecord(VadeStore.shared.safeAreaInsets())
    }

    // The URL the app was opened with, once: the second call gets `null`.
    Function("consumeInitialURLSync") { () -> String? in
      return VadeStore.shared.consumeInitialURL()
    }

    // The board's first rows are on screen: drop the prewarmed bundle and start the early refresh.
    Function("markBoardReady") {
      VadeStore.shared.markBoardReady()
    }

    // MARK: - Market (parsed natively)

    Function("getMarketSnapshotSync") { () -> CachedMarketSnapshotRecord? in
      guard let cached = VadeStore.shared.marketSnapshot() else {
        return nil
      }
      return CachedMarketSnapshotRecord(snapshot: cached.snapshot, savedAt: cached.savedAt, etag: cached.etag)
    }

    // MARK: - Funds (indexed natively)

    Function("getFundsSummarySync") { () -> CachedFundsSummaryRecord? in
      return VadeStore.shared.fundsSummary().map { CachedFundsSummaryRecord($0) }
    }

    Function("getFundDetailSync") { (code: String) -> NativeFundDetailRecord? in
      return VadeStore.shared.fundDetail(code: code).map { NativeFundDetailRecord($0) }
    }

    // MARK: - Number separators

    // The region settings' decimal and grouping separators: exactly what expo-localization's
    // `getLocales()` gives as every locale's `decimalSeparator` and `digitGroupingSeparator`
    // (`Locale.current`'s). A missing or empty one is left out; the app's `separatorsFromLocales`
    // treats a missing, empty or unusable separator alike and falls back to `.` and `,`.
    Function("getLocaleSeparatorsSync") { () -> [String: String] in
      let locale = Locale.current
      var separators: [String: String] = [:]
      if let decimal = locale.decimalSeparator, !decimal.isEmpty {
        separators["decimal"] = decimal
      }
      if let group = locale.groupingSeparator, !group.isEmpty {
        separators["group"] = group
      }
      return separators
    }

    // MARK: - Downloads (resolved off the JavaScript thread)

    AsyncFunction("fetchConditional") { (url: String, etag: String?, timeoutMs: Double, promise: Promise) in
      VadeStore.shared.fetchConditional(url: url, etag: etag, timeoutMs: timeoutMs) { outcome in
        promise.resolve(MarketFetchResultRecord(outcome))
      }
    }

    AsyncFunction("fetchMarket") {
      (url: String, etag: String?, currentGeneratedAt: String?, timeoutMs: Double, promise: Promise) in
      VadeStore.shared.fetchMarket(
        url: url,
        etag: etag,
        currentGeneratedAt: currentGeneratedAt,
        timeoutMs: timeoutMs
      ) { outcome in
        promise.resolve(MarketFetchResultRecord(outcome))
      }
    }

    AsyncFunction("consumeEarlyMarketFetch") { (url: String, timeoutMs: Double, promise: Promise) in
      VadeStore.shared.consumeEarlyMarketFetch(url: url, timeoutMs: timeoutMs) { outcome, source in
        promise.resolve(MarketFetchResultRecord(outcome, source: source))
      }
    }

    AsyncFunction("fetchAndIndexFunds") {
      (url: String, etag: String?, currentFetchedAt: String?, timeoutMs: Double, promise: Promise) in
      VadeStore.shared.fetchAndIndexFunds(
        url: url,
        etag: etag,
        currentFetchedAt: currentFetchedAt,
        timeoutMs: timeoutMs
      ) { outcome in
        promise.resolve(FundsIndexResultRecord(outcome))
      }
    }

    // MARK: - Local notifications (the alerts' "Notify me" switch)

    // Never prompts: "granted", "denied" or "undetermined".
    AsyncFunction("getNotificationPermission") { (promise: Promise) in
      VadeNotifications.shared.permission { status in
        promise.resolve(status)
      }
    }

    // The system prompt the first time; the earlier answer afterwards.
    AsyncFunction("requestNotificationPermission") { (promise: Promise) in
      VadeNotifications.shared.requestPermission { status in
        promise.resolve(status)
      }
    }

    // Posts at once; the same id replaces an earlier notification. `path` (the alert's screen) goes in
    // its `userInfo` for a tap to open. Resolves whether iOS accepted it.
    AsyncFunction("postNotification") { (id: String, title: String, body: String, path: String?, promise: Promise) in
      VadeNotifications.shared.post(id: id, title: title, body: body, path: path) { posted in
        promise.resolve(posted)
      }
    }

    // The screen path of a notification tapped while the app runs, once: the second call gets `null`.
    Function("consumeNotificationPathSync") { () -> String? in
      return VadeStore.shared.consumeNotificationPath()
    }

    // MARK: - Views

    View(VadeChartView.self) {
      Events("onSelectKey", "onStep")

      Prop("chartWidth", 0.0) { (view: VadeChartView, value: Double) in
        view.chartWidth = CGFloat(value)
      }
      Prop("chartHeight", 0.0) { (view: VadeChartView, value: Double) in
        view.chartHeight = CGFloat(value)
      }
      Prop("plotLeft", 0.0) { (view: VadeChartView, value: Double) in
        view.plotLeft = CGFloat(value)
      }
      Prop("plotRight", 0.0) { (view: VadeChartView, value: Double) in
        view.plotRight = CGFloat(value)
      }
      Prop("plotTop", 0.0) { (view: VadeChartView, value: Double) in
        view.plotTop = CGFloat(value)
      }
      Prop("plotBottom", 0.0) { (view: VadeChartView, value: Double) in
        view.plotBottom = CGFloat(value)
      }

      Prop("segments") { (view: VadeChartView, value: [Any]?) in
        view.segments = ChartProps.polylines(value)
      }
      Prop("dots") { (view: VadeChartView, value: [Any]?) in
        view.dots = ChartProps.points(value)
      }
      Prop("touchPoints") { (view: VadeChartView, value: [Any]?) in
        view.touchPoints = ChartProps.touchPoints(value)
      }
      Prop("gridLines") { (view: VadeChartView, value: [Any]?) in
        view.gridLines = ChartProps.horizontalLines(value, drawsLine: true)
      }
      Prop("yLabels") { (view: VadeChartView, value: [Any]?) in
        view.yLabels = ChartProps.horizontalLines(value, drawsLine: false)
      }
      Prop("xLabels") { (view: VadeChartView, value: [Any]?) in
        view.xLabels = ChartProps.textLabels(value)
      }
      Prop("spotLine") { (view: VadeChartView, value: [String: Any]?) in
        view.spotLine = ChartProps.spot(value)
      }

      // The packed drawing: flat number arrays, read without a dictionary per point.
      Prop("segmentXY") { (view: VadeChartView, value: [Double]?) in
        view.segmentXY = value ?? []
      }
      Prop("segmentCounts") { (view: VadeChartView, value: [Double]?) in
        view.segmentCounts = ChartProps.counts(value)
      }
      Prop("dotXY") { (view: VadeChartView, value: [Double]?) in
        view.dotXY = value ?? []
      }
      Prop("touchXY") { (view: VadeChartView, value: [Double]?) in
        view.touchXY = value ?? []
      }
      Prop("touchKeys") { (view: VadeChartView, value: [String]?) in
        view.touchKeys = value ?? []
      }
      Prop("a11yValues") { (view: VadeChartView, value: [String]?) in
        view.a11yValues = value ?? []
      }
      Prop("resetKey") { (view: VadeChartView, value: String?) in
        view.resetKey = value
      }
      Prop("selectedKey") { (view: VadeChartView, value: String?) in
        view.setSelectedKeyFromProps(value)
      }

      Prop("lineColor") { (view: VadeChartView, value: UIColor?) in
        view.lineColor = value ?? ChartDefaults.lineColor
      }
      Prop("gridColor") { (view: VadeChartView, value: UIColor?) in
        view.gridColor = value ?? ChartDefaults.gridColor
      }
      Prop("labelColor") { (view: VadeChartView, value: UIColor?) in
        view.labelColor = value ?? ChartDefaults.labelColor
      }
      Prop("spotColor") { (view: VadeChartView, value: UIColor?) in
        view.spotColor = value ?? ChartDefaults.spotColor
      }
      Prop("guideColor") { (view: VadeChartView, value: UIColor?) in
        view.guideColor = value ?? ChartDefaults.guideColor
      }
      Prop("dotStrokeColor") { (view: VadeChartView, value: UIColor?) in
        view.dotStrokeColor = value ?? ChartDefaults.dotStrokeColor
      }

      Prop("labelFontSize", 11.0) { (view: VadeChartView, value: Double) in
        view.labelFontSize = CGFloat(value)
      }
      Prop("lineWidth", 2.0) { (view: VadeChartView, value: Double) in
        view.lineWidth = CGFloat(value)
      }
      Prop("dotRadius", 3.0) { (view: VadeChartView, value: Double) in
        view.dotRadius = CGFloat(value)
      }
      Prop("selectedDotRadius", 6.0) { (view: VadeChartView, value: Double) in
        view.selectedDotRadius = CGFloat(value)
      }

      Prop("a11yLabel") { (view: VadeChartView, value: String?) in
        view.a11yLabel = value
      }
      Prop("a11yHint") { (view: VadeChartView, value: String?) in
        view.a11yHint = value
      }
      Prop("a11yValue") { (view: VadeChartView, value: String?) in
        view.a11yValue = value
      }
      Prop("adjustable", false) { (view: VadeChartView, value: Bool) in
        view.adjustable = value
      }
      Prop("chartTestID") { (view: VadeChartView, value: String?) in
        view.chartTestID = value
      }

      OnViewDidUpdateProps { (view: VadeChartView) in
        view.commitProps()
      }
    }

    View(VadeSymbolView.self) {
      Prop("name") { (view: VadeSymbolView, value: String?) in
        view.symbolName = value ?? ""
      }
      Prop("size", 24.0) { (view: VadeSymbolView, value: Double) in
        view.pointSize = CGFloat(value)
      }
      Prop("weight") { (view: VadeSymbolView, value: String?) in
        view.weight = VadeSymbolView.symbolWeight(value)
      }
      Prop("color") { (view: VadeSymbolView, value: UIColor?) in
        view.color = value
      }

      OnViewDidUpdateProps { (view: VadeSymbolView) in
        view.commitProps()
      }
    }

    View(VadeFundsListView.self) {
      Events("onPressFund", "onRefresh", "onClearFilters", "onResultsChange")

      Prop("dataRevision", 0.0) { (view: VadeFundsListView, value: Double) in
        view.dataRevision = value.isFinite ? Int(max(min(value, 1e15), -1e15)) : 0
      }
      Prop("query") { (view: VadeFundsListView, value: String?) in
        view.query = value ?? ""
      }
      Prop("horizon") { (view: VadeFundsListView, value: String?) in
        view.horizon = value.map { VadeFundsText.horizonIndex($0) } ?? VadeFundsText.defaultHorizon
      }
      Prop("umbrella") { (view: VadeFundsListView, value: String?) in
        view.umbrella = value
      }
      Prop("risks") { (view: VadeFundsListView, value: [Double]?) in
        view.risks = value ?? []
      }
      Prop("pinnedCodes") { (view: VadeFundsListView, value: [String]?) in
        view.pinnedCodes = value ?? []
      }
      Prop("refreshing", false) { (view: VadeFundsListView, value: Bool) in
        view.refreshing = value
      }
      Prop("footerText") { (view: VadeFundsListView, value: String?) in
        view.footerText = value ?? ""
      }
      Prop("fontScale", 1.0) { (view: VadeFundsListView, value: Double) in
        view.fontScale = value
      }
      Prop("stacked", false) { (view: VadeFundsListView, value: Bool) in
        view.stacked = value
      }

      Prop("textColor") { (view: VadeFundsListView, value: UIColor?) in
        view.colors.text = value ?? FundsListColors().text
      }
      Prop("borderColor") { (view: VadeFundsListView, value: UIColor?) in
        view.colors.border = value ?? FundsListColors().border
      }
      Prop("primaryColor") { (view: VadeFundsListView, value: UIColor?) in
        view.colors.primary = value ?? FundsListColors().primary
      }
      Prop("positiveColor") { (view: VadeFundsListView, value: UIColor?) in
        view.colors.positive = value ?? FundsListColors().positive
      }
      Prop("negativeColor") { (view: VadeFundsListView, value: UIColor?) in
        view.colors.negative = value ?? FundsListColors().negative
      }

      Prop("decimalSeparator") { (view: VadeFundsListView, value: String?) in
        view.decimalSeparator = value ?? "."
      }
      Prop("groupingSeparator") { (view: VadeFundsListView, value: String?) in
        view.groupingSeparator = value ?? ","
      }
      Prop("headerHeight", 0.0) { (view: VadeFundsListView, value: Double) in
        view.headerHeight = value.isFinite ? CGFloat(max(value, 0)) : 0
      }
      Prop("scrollToTopToken") { (view: VadeFundsListView, value: Double?) in
        if let value {
          view.scrollToTopToken = value
        }
      }

      OnViewDidUpdateProps { (view: VadeFundsListView) in
        view.commitProps()
      }
    }
  }
}

/// `EdgeInsets`: safe-area insets in points.
struct EdgeInsetsRecord: Record {
  var insets = EdgeInsetsValue(top: 0, right: 0, bottom: 0, left: 0)

  init() {}

  init(_ insets: EdgeInsetsValue) {
    self.insets = insets
  }

  @JavaScriptActor
  func toObject(appContext: AppContext) throws -> JavaScriptObject {
    let object = try appContext.runtime.createObject()
    object.setProperty("top", value: insets.top)
    object.setProperty("right", value: insets.right)
    object.setProperty("bottom", value: insets.bottom)
    object.setProperty("left", value: insets.left)
    return object
  }

  func toDictionary(appContext: AppContext? = nil) -> Dict {
    return ["top": insets.top, "right": insets.right, "bottom": insets.bottom, "left": insets.left]
  }
}
