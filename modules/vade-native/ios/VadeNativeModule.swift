// The `VadeNative` Expo module: the store's synchronous reads and writes, its downloads, the chart
// view and the SF Symbol view.

import ExpoModulesCore
import os.log
import UIKit

private let vadePerfLog = OSLog(subsystem: "io.github.omertekin2002.vade", category: "perf")

public final class VadeNativeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VadeNative")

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
      VadeStore.shared.fetchConditional(url: url, etag: etag, timeoutMs: timeoutMs) { result in
        promise.resolve(result as Any)
      }
    }

    AsyncFunction("consumeEarlyMarketFetch") { (url: String, timeoutMs: Double, promise: Promise) in
      VadeStore.shared.consumeEarlyMarketFetch(url: url, timeoutMs: timeoutMs) { result in
        promise.resolve(result as Any)
      }
    }

    AsyncFunction("fetchAndIndexFunds") {
      (url: String, etag: String?, currentFetchedAt: String?, timeoutMs: Double, promise: Promise) in
      VadeStore.shared.fetchAndIndexFunds(
        url: url,
        etag: etag,
        currentFetchedAt: currentFetchedAt,
        timeoutMs: timeoutMs
      ) { result in
        promise.resolve(result as Any)
      }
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
  }
}
