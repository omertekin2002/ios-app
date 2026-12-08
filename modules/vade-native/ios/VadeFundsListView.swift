// The Funds tab's list on iOS: a table over the engine's own copy of the funds (`VadeFundsArchive`).
// It sorts, searches and filters the funds itself, so no fund row, no list of rows and no query
// result ever crosses into JavaScript. It draws what the JavaScript list (`FundsList.tsx`, `FundRow`,
// `PinnedFunds`, `SectionHeader`) draws, with the same texts, sizes, test IDs and VoiceOver labels.

import ExpoModulesCore
import UIKit

// MARK: - Colours and sizes

/// The colours the list draws with, from the app's theme.
struct FundsListColors: Equatable {
  var text: UIColor = .label
  var border: UIColor = .separator
  var primary: UIColor = .systemBlue
  /// `POSITIVE`, #34C759.
  var positive = UIColor(red: 0x34 / 255.0, green: 0xC7 / 255.0, blue: 0x59 / 255.0, alpha: 1)
  /// `NEGATIVE`, #FF3B30.
  var negative = UIColor(red: 1, green: 0x3B / 255.0, blue: 0x30 / 255.0, alpha: 1)

  /// `changeColor`: green up, red down, the text colour for zero or missing.
  func change(_ value: Double?) -> UIColor {
    guard let value, value != 0 else {
      return text
    }
    return value > 0 ? positive : negative
  }
}

/// Where one fund row's texts go, and its height.
struct FundRowFrames {
  var code = CGRect.zero
  var name = CGRect.zero
  var meta = CGRect.zero
  var value = CGRect.zero
  var horizon = CGRect.zero
  var nameFont: UIFont
  var metaFont: UIFont
  var height: CGFloat = 0
}

/// Where a pinned code no longer listed puts its texts, and its height.
struct UnlistedRowFrames {
  var name = CGRect.zero
  var status = CGRect.zero
  var height: CGFloat = 0
}

/**
 The list's fonts and fixed heights at one text size and screen scale. React Native draws a font
 size `s` at `s × fontScale` (capped by a `maxFontSizeMultiplier`), and so does this.
 */
final class FundsListMetrics {
  /// The row's side padding (`paddingHorizontal: 20`).
  static let sidePadding: CGFloat = 20
  static let secondarySize: CGFloat = 13

  let fontScale: Double
  let stacked: Bool
  /// The window's width less both side margins: the line `wholeWordCap` fits a word in.
  let capWidth: Double
  let scale: CGFloat
  let hairline: CGFloat

  let codeFont: UIFont
  let valueFont: UIFont
  let secondaryFont: UIFont
  let headerFont: UIFont
  let countFont: UIFont
  let captionFont: UIFont
  let emptyFont: UIFont
  let actionFont: UIFont

  /// Every fund row's height at the standard sizes, where each text is one line.
  let fundRowHeight: CGFloat
  /// A pinned code no longer listed, at the standard sizes.
  let unlistedRowHeight: CGFloat
  /// A rough stacked fund row, for the table's scroll bar until a row is measured.
  let estimatedStackedRowHeight: CGFloat

  private var secondaryFonts: [String: UIFont] = [:]

  init(fontScale rawScale: Double, stacked: Bool, windowWidth: CGFloat, scale rawPixelScale: CGFloat) {
    let fontScale = VadeFundsText.fontScaleOf(rawScale)
    let multiplier = CGFloat(fontScale)
    let pixelScale = rawPixelScale > 0 ? rawPixelScale : 3
    self.fontScale = fontScale
    self.stacked = stacked
    self.capWidth = Double(windowWidth) - Double(Self.sidePadding * 2)
    self.scale = pixelScale
    self.hairline = 1 / pixelScale
    codeFont = UIFont.systemFont(ofSize: 17 * multiplier, weight: .semibold)
    valueFont = UIFont.monospacedDigitSystemFont(ofSize: 17 * multiplier, weight: .semibold)
    secondaryFont = UIFont.systemFont(ofSize: Self.secondarySize * multiplier)
    headerFont = UIFont.systemFont(ofSize: 13 * multiplier, weight: .semibold)
    countFont = UIFont.systemFont(ofSize: 13 * multiplier)
    captionFont = UIFont.systemFont(ofSize: 12 * multiplier)
    emptyFont = UIFont.systemFont(ofSize: 15 * multiplier)
    actionFont = UIFont.systemFont(ofSize: 15 * multiplier, weight: .semibold)

    let codeLine = Self.pixelCeil(codeFont.lineHeight, pixelScale)
    let valueLine = Self.pixelCeil(valueFont.lineHeight, pixelScale)
    let secondaryLine = Self.pixelCeil(secondaryFont.lineHeight, pixelScale)
    // Code, name and umbrella (gap 2) beside the return and horizon (gap 2), 10 above and below,
    // and the hairline border under the row.
    let left = codeLine + 2 + secondaryLine + 2 + secondaryLine
    let right = valueLine + 2 + secondaryLine
    fundRowHeight = 20 + max(left, right) + hairline
    unlistedRowHeight = 20 + max(codeLine, secondaryLine) + hairline
    estimatedStackedRowHeight = 20 + codeLine + 2 + secondaryLine * 2 + 2 + secondaryLine * 2 + 4 + valueLine + 2 + secondaryLine + hairline
  }

  static func pixelCeil(_ value: CGFloat, _ scale: CGFloat) -> CGFloat {
    return ceil(value * scale - 0.001) / scale
  }

  static func pixelRound(_ value: CGFloat, _ scale: CGFloat) -> CGFloat {
    return (value * scale).rounded() / scale
  }

  func pixelCeil(_ value: CGFloat) -> CGFloat {
    return Self.pixelCeil(value, scale)
  }

  func lineHeight(_ font: UIFont) -> CGFloat {
    return pixelCeil(font.lineHeight)
  }

  func textWidth(_ text: String, font: UIFont) -> CGFloat {
    return pixelCeil((text as NSString).size(withAttributes: [.font: font]).width)
  }

  /// The height of `text` wrapped at word boundaries in `width` points.
  func textHeight(_ text: String, font: UIFont, width: CGFloat) -> CGFloat {
    guard !text.isEmpty else {
      return lineHeight(font)
    }
    let rect = (text as NSString).boundingRect(
      with: CGSize(width: max(width, 1), height: .greatestFiniteMagnitude),
      options: [.usesLineFragmentOrigin],
      attributes: [.font: font],
      context: nil
    )
    return max(pixelCeil(rect.height), lineHeight(font))
  }

  /**
   The name or umbrella line's font in a stacked row: `maxFontSizeMultiplier={wholeWordCap(text, 13)}`,
   so the text's longest word stays whole on a line.
   */
  func stackedSecondaryFont(_ text: String) -> UIFont {
    guard let cap = VadeFundsText.wholeWordCap(text, fontSize: Double(Self.secondarySize), fontScale: fontScale, width: capWidth) else {
      return secondaryFont
    }
    if let font = secondaryFonts[text] {
      return font
    }
    let font = UIFont.systemFont(ofSize: Self.secondarySize * CGFloat(cap))
    if secondaryFonts.count >= 4_096 {
      secondaryFonts.removeAll()
    }
    secondaryFonts[text] = font
    return font
  }

  /// `${umbrella} · ${risk}`.
  static func metaText(_ row: VadeFundRowText) -> String {
    return "\(row.umbrella) \u{00B7} \(row.risk)"
  }

  /**
   `FundRow`'s layout. At the standard sizes: code, name and umbrella on the left (one line each,
   cut to fit), the return and horizon right-aligned on the right, centred in a row of fixed height.
   Stacked: every text on its own lines, full width, the return under the umbrella.
   */
  func fundFrames(_ row: VadeFundRowText, width: CGFloat) -> FundRowFrames {
    let inner = max(width - Self.sidePadding * 2, 0)
    let x = Self.sidePadding
    let meta = Self.metaText(row)
    if !stacked {
      var frames = FundRowFrames(nameFont: secondaryFont, metaFont: secondaryFont, height: fundRowHeight)
      let codeLine = lineHeight(codeFont)
      let valueLine = lineHeight(valueFont)
      let secondaryLine = lineHeight(secondaryFont)
      let rightWidth = min(max(textWidth(row.returnText, font: valueFont), textWidth(row.horizonLabel, font: secondaryFont)), inner)
      let leftWidth = max(inner - 12 - rightWidth, 0)
      let content = fundRowHeight - 20 - hairline
      let leftTop = 10 + Self.pixelRound((content - (codeLine + 2 + secondaryLine * 2 + 2)) / 2, scale)
      let rightTop = 10 + Self.pixelRound((content - (valueLine + 2 + secondaryLine)) / 2, scale)
      let rightX = width - Self.sidePadding - rightWidth
      frames.code = CGRect(x: x, y: leftTop, width: leftWidth, height: codeLine)
      frames.name = CGRect(x: x, y: leftTop + codeLine + 2, width: leftWidth, height: secondaryLine)
      frames.meta = CGRect(x: x, y: leftTop + codeLine + 2 + secondaryLine + 2, width: leftWidth, height: secondaryLine)
      frames.value = CGRect(x: rightX, y: rightTop, width: rightWidth, height: valueLine)
      frames.horizon = CGRect(x: rightX, y: rightTop + valueLine + 2, width: rightWidth, height: secondaryLine)
      return frames
    }
    let nameFont = stackedSecondaryFont(row.name)
    let metaFont = stackedSecondaryFont(row.umbrella)
    var frames = FundRowFrames(nameFont: nameFont, metaFont: metaFont)
    var y: CGFloat = 10
    let codeHeight = textHeight(row.code, font: codeFont, width: inner)
    frames.code = CGRect(x: x, y: y, width: inner, height: codeHeight)
    y += codeHeight + 2
    let nameHeight = textHeight(row.name, font: nameFont, width: inner)
    frames.name = CGRect(x: x, y: y, width: inner, height: nameHeight)
    y += nameHeight + 2
    let metaHeight = textHeight(meta, font: metaFont, width: inner)
    frames.meta = CGRect(x: x, y: y, width: inner, height: metaHeight)
    y += metaHeight + 4
    let valueHeight = textHeight(row.returnText, font: valueFont, width: inner)
    frames.value = CGRect(x: x, y: y, width: inner, height: valueHeight)
    y += valueHeight + 2
    let horizonHeight = textHeight(row.horizonLabel, font: secondaryFont, width: inner)
    frames.horizon = CGRect(x: x, y: y, width: inner, height: horizonHeight)
    y += horizonHeight + 10
    frames.height = y + hairline
    return frames
  }

  /// `UnlistedPinRow`: the code and "No longer listed" apart on one line, or the status under the code.
  func unlistedFrames(code: String, width: CGFloat) -> UnlistedRowFrames {
    let inner = max(width - Self.sidePadding * 2, 0)
    let status = VadeFundsListModel.pinNotListed
    var frames = UnlistedRowFrames()
    if !stacked {
      let codeLine = lineHeight(codeFont)
      let secondaryLine = lineHeight(secondaryFont)
      let statusWidth = min(textWidth(status, font: secondaryFont), inner)
      let nameWidth = min(textWidth(code, font: codeFont), max(inner - 12 - statusWidth, 0))
      let content = unlistedRowHeight - 20 - hairline
      frames.name = CGRect(x: Self.sidePadding, y: 10 + Self.pixelRound((content - codeLine) / 2, scale), width: nameWidth, height: codeLine)
      frames.status = CGRect(
        x: width - Self.sidePadding - statusWidth,
        y: 10 + Self.pixelRound((content - secondaryLine) / 2, scale),
        width: statusWidth,
        height: secondaryLine
      )
      frames.height = unlistedRowHeight
      return frames
    }
    let nameHeight = textHeight(code, font: codeFont, width: inner)
    let statusHeight = textHeight(status, font: secondaryFont, width: inner)
    frames.name = CGRect(x: Self.sidePadding, y: 10, width: inner, height: nameHeight)
    frames.status = CGRect(x: Self.sidePadding, y: 10 + nameHeight + 4, width: inner, height: statusHeight)
    frames.height = 10 + nameHeight + 4 + statusHeight + 10 + hairline
    return frames
  }

  /// A heading, the count or the caption: one wrapping text with padding.
  func textRowHeight(_ text: String, font: UIFont, insets: UIEdgeInsets, width: CGFloat) -> CGFloat {
    return insets.top + textHeight(text, font: font, width: width - insets.left - insets.right) + insets.bottom
  }

  /// The no-match text (centred, wrapping), then "Clear filters" 12 points under it.
  func emptyLayout(text: String, showsClear: Bool, width: CGFloat) -> (text: CGRect, action: CGRect, height: CGFloat) {
    let inner = max(width - Self.sidePadding * 2, 0)
    let textHeight = self.textHeight(text, font: emptyFont, width: inner)
    let textFrame = CGRect(x: Self.sidePadding, y: 24, width: inner, height: textHeight)
    guard showsClear else {
      return (textFrame, .zero, 24 + textHeight + 24)
    }
    let actionWidth = min(textWidth(Self.clearFiltersTitle, font: actionFont), inner)
    let actionHeight = lineHeight(actionFont)
    let action = CGRect(
      x: Self.pixelRound((width - actionWidth) / 2, scale),
      y: 24 + textHeight + 12,
      width: actionWidth,
      height: actionHeight
    )
    return (textFrame, action, 24 + textHeight + 12 + actionHeight + 24)
  }

  /// The empty state's action.
  static let clearFiltersTitle = "Clear filters"

  static let headerInsets = UIEdgeInsets(top: 8, left: sidePadding, bottom: 4, right: sidePadding)
  static let spacedHeaderInsets = UIEdgeInsets(top: 16, left: sidePadding, bottom: 4, right: sidePadding)
  static let countInsets = UIEdgeInsets(top: 8, left: sidePadding, bottom: 8, right: sidePadding)
  static let captionInsets = UIEdgeInsets(top: 16, left: sidePadding, bottom: 16, right: sidePadding)
}

// MARK: - The view

public final class VadeFundsListView: ExpoView, UITableViewDataSource, UITableViewDelegate {
  // MARK: Events

  /// `{ code }`: a fund row, a pinned row or a pinned code no longer listed was pressed.
  let onPressFund = EventDispatcher()
  /// A pull to refresh started.
  let onRefresh = EventDispatcher()
  /// The no-match text's "Clear filters" was pressed.
  let onClearFilters = EventDispatcher()
  /// `{ shown, total }`: how many funds the list shows after a change, of how many.
  let onResultsChange = EventDispatcher()

  // MARK: Props (each one marks only what it changes; `commitProps` applies them together)

  var dataRevision = -1 { didSet { if oldValue != dataRevision { dataDirty = true } } }
  var query = "" { didSet { if oldValue != query { filterDirty = true } } }
  var horizon = VadeFundsText.defaultHorizon {
    didSet {
      if oldValue != horizon {
        formatDirty = true
      }
    }
  }
  var umbrella: String? { didSet { if oldValue != umbrella { filterDirty = true } } }
  var risks: [Double] = [] { didSet { if oldValue != risks { filterDirty = true } } }
  var pinnedCodes: [String] = [] { didSet { if oldValue != pinnedCodes { filterDirty = true } } }
  var refreshing = false { didSet { if oldValue != refreshing { refreshDirty = true } } }
  var footerText = "" { didSet { if oldValue != footerText { reloadDirty = true } } }
  var fontScale = 1.0 { didSet { if oldValue != fontScale { layoutDirty = true } } }
  var stacked = false {
    didSet {
      if oldValue != stacked {
        layoutDirty = true
        headerDirty = true
      }
    }
  }
  var colors = FundsListColors() { didSet { if oldValue != colors { reloadDirty = true } } }
  var decimalSeparator = "." { didSet { if oldValue != decimalSeparator { formatDirty = true } } }
  var groupingSeparator = "," { didSet { if oldValue != groupingSeparator { formatDirty = true } } }
  var headerHeight: CGFloat = 0 { didSet { if oldValue != headerHeight { headerDirty = true } } }
  var scrollToTopToken: Double? {
    didSet {
      // The first token is where the list starts, not a change.
      if let oldValue, oldValue != scrollToTopToken {
        scrollDirty = true
      }
    }
  }

  private var dataDirty = true
  private var filterDirty = true
  /// The horizon or a separator changed: every row's text is new.
  private var formatDirty = false
  private var layoutDirty = true
  private var headerDirty = false
  private var refreshDirty = false
  private var reloadDirty = false
  private var scrollDirty = false

  // MARK: State

  private let tableView = UITableView(frame: .zero, style: .plain)
  private let pullToRefresh = UIRefreshControl()
  /// A pull started and JavaScript hasn't yet said a refresh is running.
  private var refreshAwaitingProp = false

  private var archive: VadeFundsArchive?
  private var archiveRevision: Int?
  private var content = VadeFundsListContent()
  private var lastResults: (shown: Int, total: Int)?

  private var metrics: FundsListMetrics?
  private var metricsWidth: CGFloat = -1
  private var metricsWindowWidth: CGFloat = -1
  private var metricsScale: CGFloat = 0

  /// Each fund's row text at the current horizon and separators, made the first time it shows.
  private var rowTexts: [Int: VadeFundRowText] = [:]
  /// Each fund's stacked row height at the current width and text size.
  private var fundHeights: [Int: CGFloat] = [:]

  /// The React view shown above the rows at the accessibility text sizes (the screen's controls).
  private var headerChild: UIView?
  private let headerContainer = UIView()

  // MARK: Init

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    tableView.dataSource = self
    tableView.delegate = self
    tableView.backgroundColor = .clear
    tableView.separatorStyle = .none
    tableView.contentInsetAdjustmentBehavior = .automatic
    tableView.keyboardDismissMode = .onDrag
    tableView.insetsContentViewsToSafeArea = false
    tableView.cellLayoutMarginsFollowReadableWidth = false
    tableView.sectionHeaderTopPadding = 0
    tableView.sectionHeaderHeight = 0
    tableView.sectionFooterHeight = 0
    tableView.estimatedSectionHeaderHeight = 0
    tableView.estimatedSectionFooterHeight = 0
    tableView.estimatedRowHeight = 0
    tableView.register(FundsFundCell.self, forCellReuseIdentifier: FundsFundCell.reuseIdentifier)
    tableView.register(FundsUnlistedCell.self, forCellReuseIdentifier: FundsUnlistedCell.reuseIdentifier)
    tableView.register(FundsTextCell.self, forCellReuseIdentifier: FundsTextCell.reuseIdentifier)
    tableView.register(FundsEmptyCell.self, forCellReuseIdentifier: FundsEmptyCell.reuseIdentifier)
    pullToRefresh.addTarget(self, action: #selector(handleRefresh), for: .valueChanged)
    tableView.refreshControl = pullToRefresh
    headerContainer.backgroundColor = .clear
    addSubview(tableView)

    NotificationCenter.default.addObserver(
      self,
      selector: #selector(fundsArchiveDidChange(_:)),
      name: VadeStore.fundsArchiveDidChange,
      object: nil
    )
  }

  // MARK: Children

  /// The one React child (the controls at the accessibility sizes) goes in the table's header.
  public override func mountChildComponentView(_ childComponentView: UIView, index: Int) {
    if let previous = headerChild, previous !== childComponentView {
      previous.removeFromSuperview()
    }
    headerChild = childComponentView
    headerContainer.addSubview(childComponentView)
    headerDirty = true
    setNeedsLayout()
  }

  public override func unmountChildComponentView(_ childComponentView: UIView, index: Int) {
    // React Native asserts the view has no superview once unmounted.
    childComponentView.removeFromSuperview()
    if headerChild === childComponentView {
      headerChild = nil
      headerDirty = true
      setNeedsLayout()
    }
  }

  // MARK: Updates

  public override func layoutSubviews() {
    super.layoutSubviews()
    if tableView.frame != bounds {
      tableView.frame = bounds
    }
    let windowWidth = window?.bounds.width ?? bounds.width
    let scale = currentScale
    if bounds.width != metricsWidth || windowWidth != metricsWindowWidth || scale != metricsScale {
      layoutDirty = true
      headerDirty = true
    }
    commitProps()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      setNeedsLayout()
    }
  }

  private var currentScale: CGFloat {
    let scale = window?.screen.scale ?? traitCollection.displayScale
    return scale > 0 ? scale : 3
  }

  @objc private func fundsArchiveDidChange(_ notification: Notification) {
    dataDirty = true
    commitProps()
  }

  /// Applies every changed prop at once; called after each batch of props and on layout.
  func commitProps() {
    var reload = false
    if dataDirty {
      dataDirty = false
      let current = VadeStore.shared.currentFundsArchive()
      if current?.archive !== archive || current?.revision != archiveRevision {
        archive = current?.archive
        archiveRevision = current?.revision
        formatDirty = true
      }
    }
    if formatDirty {
      formatDirty = false
      rowTexts.removeAll(keepingCapacity: true)
      fundHeights.removeAll(keepingCapacity: true)
      filterDirty = true
    }
    if filterDirty {
      filterDirty = false
      updateContent()
      reload = true
    }
    if layoutDirty {
      layoutDirty = false
      let windowWidth = window?.bounds.width ?? bounds.width
      let scale = currentScale
      metricsWidth = bounds.width
      metricsWindowWidth = windowWidth
      metricsScale = scale
      let metrics = FundsListMetrics(fontScale: fontScale, stacked: stacked, windowWidth: windowWidth, scale: scale)
      self.metrics = metrics
      fundHeights.removeAll(keepingCapacity: true)
      // Every row's height is known at once at the standard sizes; stacked rows are measured as they show.
      tableView.estimatedRowHeight = stacked ? metrics.estimatedStackedRowHeight : 0
      reload = true
    }
    if reloadDirty {
      reloadDirty = false
      reload = true
    }
    if reload {
      tableView.reloadData()
    }
    // After the reload: a new header can make the table lay its rows out at once.
    if headerDirty {
      headerDirty = false
      updateHeader()
    }
    if refreshDirty {
      refreshDirty = false
      applyRefreshing()
    }
    if scrollDirty {
      scrollDirty = false
      tableView.setContentOffset(CGPoint(x: tableView.contentOffset.x, y: -tableView.adjustedContentInset.top), animated: false)
    }
  }

  private var filter: VadeFundsFilter {
    return VadeFundsFilter(query: query, horizon: horizon, umbrella: umbrella, risks: risks, pinnedCodes: pinnedCodes)
  }

  private func updateContent() {
    guard let archive else {
      content = VadeFundsListContent()
      return
    }
    content = VadeFundsListModel.content(archive: archive, filter: filter, decimal: decimalSeparator, grouping: groupingSeparator)
    let shown = content.rows.count
    let total = content.total
    if let last = lastResults, last.shown == shown && last.total == total {
      return
    }
    lastResults = (shown: shown, total: total)
    onResultsChange(["shown": shown, "total": total])
  }

  private func updateHeader() {
    guard stacked, let headerChild else {
      if tableView.tableHeaderView != nil {
        tableView.tableHeaderView = nil
      }
      return
    }
    if headerChild.superview !== headerContainer {
      headerContainer.addSubview(headerChild)
    }
    let frame = CGRect(x: 0, y: 0, width: bounds.width, height: max(headerHeight, 0))
    if tableView.tableHeaderView !== headerContainer || headerContainer.frame != frame {
      headerContainer.frame = frame
      // Set again so the table reads the new height.
      tableView.tableHeaderView = headerContainer
    }
  }

  // MARK: Refresh

  private func applyRefreshing() {
    if refreshing {
      refreshAwaitingProp = false
      if !pullToRefresh.isRefreshing {
        pullToRefresh.beginRefreshing()
      }
    } else if pullToRefresh.isRefreshing && !refreshAwaitingProp {
      pullToRefresh.endRefreshing()
    }
  }

  @objc private func handleRefresh() {
    refreshAwaitingProp = true
    onRefresh([:])
    // If JavaScript never reports a refresh running, the spinner stops after a second.
    NSObject.cancelPreviousPerformRequests(withTarget: self, selector: #selector(endUnacknowledgedRefresh), object: nil)
    perform(#selector(endUnacknowledgedRefresh), with: nil, afterDelay: 1)
  }

  @objc private func endUnacknowledgedRefresh() {
    guard refreshAwaitingProp else {
      return
    }
    refreshAwaitingProp = false
    if !refreshing && pullToRefresh.isRefreshing {
      pullToRefresh.endRefreshing()
    }
  }

  // MARK: Rows

  private enum Section: Int {
    case head = 0
    case funds = 1
    case tail = 2
  }

  /// What one row of the table shows.
  private enum RowItem {
    case head(VadeFundsHeadItem)
    /// A fund row of the full list (an archive index).
    case fund(Int)
    case empty(String)
    case footer
  }

  /// The row at `indexPath`, or `nil` for one the content no longer has.
  private func item(at indexPath: IndexPath) -> RowItem? {
    let row = indexPath.row
    guard row >= 0 else {
      return nil
    }
    switch Section(rawValue: indexPath.section) {
    case .head:
      return row < content.head.count ? .head(content.head[row]) : nil
    case .funds:
      return row < content.rows.count ? .fund(Int(content.rows[row])) : nil
    case .tail:
      if let emptyText = content.emptyText {
        return row == 0 ? .empty(emptyText) : row == 1 ? .footer : nil
      }
      return row == 0 ? .footer : nil
    case nil:
      return nil
    }
  }

  private func rowText(_ index: Int) -> VadeFundRowText? {
    if let text = rowTexts[index] {
      return text
    }
    guard let archive, index >= 0 && index < archive.fundCount else {
      return nil
    }
    let text = archive.rowText(index, horizon: horizon, decimal: decimalSeparator, grouping: groupingSeparator)
    if rowTexts.count >= 8_192 {
      rowTexts.removeAll(keepingCapacity: true)
    }
    rowTexts[index] = text
    return text
  }

  private func fundHeight(_ index: Int, metrics: FundsListMetrics) -> CGFloat {
    if !metrics.stacked {
      return metrics.fundRowHeight
    }
    if let height = fundHeights[index] {
      return height
    }
    guard let row = rowText(index) else {
      return 0
    }
    let height = metrics.fundFrames(row, width: tableView.bounds.width).height
    fundHeights[index] = height
    return height
  }

  /// The code a pressed row opens: a fund's, a pinned fund's or a pinned code no longer listed.
  private func fundCode(at indexPath: IndexPath) -> String? {
    switch item(at: indexPath) {
    case .head(.pinnedFund(let index)), .fund(let index):
      return rowText(index)?.code
    case .head(.unlisted(let code)):
      return code
    default:
      return nil
    }
  }

  // MARK: UITableViewDataSource

  public func numberOfSections(in tableView: UITableView) -> Int {
    return 3
  }

  public func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
    switch Section(rawValue: section) {
    case .head:
      return content.head.count
    case .funds:
      return content.rows.count
    case .tail:
      return content.emptyText == nil ? 1 : 2
    case nil:
      return 0
    }
  }

  public func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
    let metrics = self.metrics ?? FundsListMetrics(fontScale: fontScale, stacked: stacked, windowWidth: bounds.width, scale: currentScale)
    switch item(at: indexPath) {
    case .head(.header(let title, let testID, let spaced)):
      let cell = textCell(indexPath)
      cell.configure(
        text: title,
        font: metrics.headerFont,
        color: colors.text,
        alpha: 0.6,
        insets: spaced ? FundsListMetrics.spacedHeaderInsets : FundsListMetrics.headerInsets,
        traits: .header,
        testID: testID
      )
      return cell
    case .head(.count(let text)):
      let cell = textCell(indexPath)
      cell.configure(
        text: text,
        font: metrics.countFont,
        color: colors.text,
        alpha: 0.6,
        insets: FundsListMetrics.countInsets,
        traits: .staticText,
        testID: "funds-count"
      )
      return cell
    case .head(.pinnedFund(let index)):
      return fundCell(indexPath, index: index, metrics: metrics, testID: "pinned-row")
    case .head(.unlisted(let code)):
      let cell = tableView.dequeueReusableCell(withIdentifier: FundsUnlistedCell.reuseIdentifier, for: indexPath)
      (cell as? FundsUnlistedCell)?.configure(code: code, metrics: metrics, colors: colors)
      return cell
    case .fund(let index):
      return fundCell(indexPath, index: index, metrics: metrics, testID: "fund-row")
    case .empty(let text):
      let cell = tableView.dequeueReusableCell(withIdentifier: FundsEmptyCell.reuseIdentifier, for: indexPath)
      if let empty = cell as? FundsEmptyCell {
        empty.configure(text: text, showsClear: content.showsClearFilters, metrics: metrics, colors: colors)
        empty.onClear = { [weak self] in
          self?.onClearFilters([:])
        }
      }
      return cell
    case .footer:
      let cell = textCell(indexPath)
      cell.configure(
        text: footerText,
        font: metrics.captionFont,
        color: colors.text,
        alpha: 0.6,
        insets: FundsListMetrics.captionInsets,
        traits: .staticText,
        testID: "funds-caption"
      )
      return cell
    case nil:
      // A row the content no longer has (the table reloads at once): an empty text row.
      let cell = textCell(indexPath)
      cell.configure(text: "", font: metrics.countFont, color: colors.text, alpha: 0.6, insets: .zero, traits: .staticText, testID: "")
      return cell
    }
  }

  private func textCell(_ indexPath: IndexPath) -> FundsTextCell {
    let cell = tableView.dequeueReusableCell(withIdentifier: FundsTextCell.reuseIdentifier, for: indexPath)
    // Registered for this identifier, so always a text cell.
    return cell as? FundsTextCell ?? FundsTextCell(style: .default, reuseIdentifier: FundsTextCell.reuseIdentifier)
  }

  private func fundCell(_ indexPath: IndexPath, index: Int, metrics: FundsListMetrics, testID: String) -> UITableViewCell {
    let cell = tableView.dequeueReusableCell(withIdentifier: FundsFundCell.reuseIdentifier, for: indexPath)
    if let fund = cell as? FundsFundCell, let row = rowText(index) {
      fund.configure(row: row, metrics: metrics, colors: colors, testID: testID)
    }
    return cell
  }

  // MARK: UITableViewDelegate

  public func tableView(_ tableView: UITableView, heightForRowAt indexPath: IndexPath) -> CGFloat {
    guard let metrics else {
      return 0
    }
    let width = tableView.bounds.width
    switch item(at: indexPath) {
    case .head(.header(let title, _, let spaced)):
      let insets = spaced ? FundsListMetrics.spacedHeaderInsets : FundsListMetrics.headerInsets
      return metrics.textRowHeight(title, font: metrics.headerFont, insets: insets, width: width)
    case .head(.count(let text)):
      return metrics.textRowHeight(text, font: metrics.countFont, insets: FundsListMetrics.countInsets, width: width)
    case .head(.pinnedFund(let index)), .fund(let index):
      return fundHeight(index, metrics: metrics)
    case .head(.unlisted(let code)):
      return metrics.unlistedFrames(code: code, width: width).height
    case .empty(let text):
      return metrics.emptyLayout(text: text, showsClear: content.showsClearFilters, width: width).height
    case .footer:
      return metrics.textRowHeight(footerText, font: metrics.captionFont, insets: FundsListMetrics.captionInsets, width: width)
    case nil:
      return 0
    }
  }

  public func tableView(_ tableView: UITableView, shouldHighlightRowAt indexPath: IndexPath) -> Bool {
    return fundCode(at: indexPath) != nil
  }

  public func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    tableView.deselectRow(at: indexPath, animated: true)
    if let code = fundCode(at: indexPath) {
      onPressFund(["code": code])
    }
  }
}

// MARK: - Cells

/// A label drawn at 60 % or 80 % opacity, as React Native's `opacity` style.
@MainActor
private func dimmedLabel(_ alpha: CGFloat) -> UILabel {
  let label = UILabel()
  label.alpha = alpha
  label.backgroundColor = .clear
  label.isAccessibilityElement = false
  return label
}

/// `FundRow`: code, name, umbrella and risk, and the return at the chosen horizon.
private final class FundsFundCell: UITableViewCell {
  static let reuseIdentifier = "VadeFundsFundCell"

  private let codeLabel = dimmedLabel(1)
  private let nameLabel = dimmedLabel(0.6)
  private let metaLabel = dimmedLabel(0.6)
  private let valueLabel = dimmedLabel(1)
  private let horizonLabel = dimmedLabel(0.6)
  private let border = UIView()
  private var row: VadeFundRowText?
  private var metrics: FundsListMetrics?

  override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
    super.init(style: style, reuseIdentifier: reuseIdentifier)
    backgroundColor = .clear
    contentView.backgroundColor = .clear
    selectedBackgroundView = UIView()
    for label in [codeLabel, nameLabel, metaLabel, valueLabel, horizonLabel] {
      contentView.addSubview(label)
    }
    contentView.addSubview(border)
    codeLabel.accessibilityIdentifier = "fund-code"
    nameLabel.accessibilityIdentifier = "fund-name"
    valueLabel.accessibilityIdentifier = "fund-return"
    horizonLabel.accessibilityIdentifier = "fund-horizon"
    isAccessibilityElement = true
    accessibilityTraits = .button
    accessibilityHint = "Shows fund details"
  }

  required init?(coder: NSCoder) {
    return nil
  }

  func configure(row: VadeFundRowText, metrics: FundsListMetrics, colors: FundsListColors, testID: String) {
    self.row = row
    self.metrics = metrics
    let stacked = metrics.stacked
    codeLabel.text = row.code
    codeLabel.font = metrics.codeFont
    nameLabel.text = row.name
    metaLabel.text = FundsListMetrics.metaText(row)
    valueLabel.text = row.returnText
    valueLabel.font = metrics.valueFont
    valueLabel.textColor = colors.change(row.returnValue)
    horizonLabel.text = row.horizonLabel
    horizonLabel.font = metrics.secondaryFont
    for label in [codeLabel, nameLabel, metaLabel, horizonLabel] {
      label.textColor = colors.text
    }
    for label in [codeLabel, nameLabel, metaLabel, valueLabel, horizonLabel] {
      label.numberOfLines = stacked ? 0 : 1
      label.lineBreakMode = stacked ? .byWordWrapping : .byTruncatingTail
    }
    valueLabel.textAlignment = stacked ? .natural : .right
    horizonLabel.textAlignment = stacked ? .natural : .right
    border.backgroundColor = colors.border
    selectedBackgroundView?.backgroundColor = colors.border
    accessibilityLabel = row.accessibilityLabel
    accessibilityIdentifier = testID
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let row, let metrics else {
      return
    }
    let frames = metrics.fundFrames(row, width: contentView.bounds.width)
    nameLabel.font = frames.nameFont
    metaLabel.font = frames.metaFont
    codeLabel.frame = frames.code
    nameLabel.frame = frames.name
    metaLabel.frame = frames.meta
    valueLabel.frame = frames.value
    horizonLabel.frame = frames.horizon
    border.frame = CGRect(x: 0, y: contentView.bounds.height - metrics.hairline, width: contentView.bounds.width, height: metrics.hairline)
  }
}

/// `UnlistedPinRow`: a pinned code the current file no longer lists.
private final class FundsUnlistedCell: UITableViewCell {
  static let reuseIdentifier = "VadeFundsUnlistedCell"

  private let codeLabel = dimmedLabel(1)
  private let statusLabel = dimmedLabel(0.6)
  private let border = UIView()
  private var code = ""
  private var metrics: FundsListMetrics?

  override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
    super.init(style: style, reuseIdentifier: reuseIdentifier)
    backgroundColor = .clear
    contentView.backgroundColor = .clear
    selectedBackgroundView = UIView()
    contentView.addSubview(codeLabel)
    contentView.addSubview(statusLabel)
    contentView.addSubview(border)
    codeLabel.accessibilityIdentifier = "fund-code"
    statusLabel.accessibilityIdentifier = "pinned-not-listed"
    statusLabel.text = VadeFundsListModel.pinNotListed
    isAccessibilityElement = true
    accessibilityTraits = .button
    accessibilityHint = "Shows fund details"
    accessibilityIdentifier = "pinned-row"
  }

  required init?(coder: NSCoder) {
    return nil
  }

  func configure(code: String, metrics: FundsListMetrics, colors: FundsListColors) {
    self.code = code
    self.metrics = metrics
    codeLabel.text = code
    codeLabel.font = metrics.codeFont
    statusLabel.font = metrics.secondaryFont
    for label in [codeLabel, statusLabel] {
      label.textColor = colors.text
      label.numberOfLines = metrics.stacked ? 0 : 1
      label.lineBreakMode = metrics.stacked ? .byWordWrapping : .byTruncatingTail
    }
    border.backgroundColor = colors.border
    selectedBackgroundView?.backgroundColor = colors.border
    accessibilityLabel = VadeFundsListModel.unlistedAccessibilityLabel(code)
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let metrics else {
      return
    }
    let frames = metrics.unlistedFrames(code: code, width: contentView.bounds.width)
    codeLabel.frame = frames.name
    statusLabel.frame = frames.status
    border.frame = CGRect(x: 0, y: contentView.bounds.height - metrics.hairline, width: contentView.bounds.width, height: metrics.hairline)
  }
}

/// A section heading (`SectionHeader`), the count of matching funds, or the data caption.
private final class FundsTextCell: UITableViewCell {
  static let reuseIdentifier = "VadeFundsTextCell"

  private let label = dimmedLabel(0.6)
  private var insets = UIEdgeInsets.zero

  override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
    super.init(style: style, reuseIdentifier: reuseIdentifier)
    backgroundColor = .clear
    contentView.backgroundColor = .clear
    selectionStyle = .none
    label.numberOfLines = 0
    label.lineBreakMode = .byWordWrapping
    contentView.addSubview(label)
    isAccessibilityElement = true
  }

  required init?(coder: NSCoder) {
    return nil
  }

  func configure(
    text: String,
    font: UIFont,
    color: UIColor,
    alpha: CGFloat,
    insets: UIEdgeInsets,
    traits: UIAccessibilityTraits,
    testID: String
  ) {
    label.text = text
    label.font = font
    label.textColor = color
    label.alpha = alpha
    self.insets = insets
    accessibilityLabel = text
    accessibilityTraits = traits
    accessibilityIdentifier = testID
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    label.frame = contentView.bounds.inset(by: insets)
  }
}

/// The no-match text, and "Clear filters" when a filter is on.
private final class FundsEmptyCell: UITableViewCell {
  static let reuseIdentifier = "VadeFundsEmptyCell"

  var onClear: (() -> Void)?

  private let label = dimmedLabel(0.8)
  private let button = FundsActionButton(type: .custom)
  private var text = ""
  private var showsClear = false
  private var metrics: FundsListMetrics?

  override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
    super.init(style: style, reuseIdentifier: reuseIdentifier)
    backgroundColor = .clear
    contentView.backgroundColor = .clear
    selectionStyle = .none
    label.numberOfLines = 0
    label.lineBreakMode = .byWordWrapping
    label.textAlignment = .center
    label.isAccessibilityElement = true
    label.accessibilityTraits = .staticText
    label.accessibilityIdentifier = "funds-empty"
    button.setTitle(FundsListMetrics.clearFiltersTitle, for: .normal)
    button.accessibilityIdentifier = "funds-clear-filters"
    button.addTarget(self, action: #selector(clear), for: .touchUpInside)
    contentView.addSubview(label)
    contentView.addSubview(button)
    isAccessibilityElement = false
  }

  required init?(coder: NSCoder) {
    return nil
  }

  func configure(text: String, showsClear: Bool, metrics: FundsListMetrics, colors: FundsListColors) {
    self.text = text
    self.showsClear = showsClear
    self.metrics = metrics
    label.text = text
    label.font = metrics.emptyFont
    label.textColor = colors.text
    label.accessibilityLabel = text
    button.titleLabel?.font = metrics.actionFont
    button.setTitleColor(colors.primary, for: .normal)
    button.isHidden = !showsClear
    accessibilityElements = showsClear ? [label, button] : [label]
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard let metrics else {
      return
    }
    let layout = metrics.emptyLayout(text: text, showsClear: showsClear, width: contentView.bounds.width)
    label.frame = layout.text
    button.frame = layout.action
  }

  @objc private func clear() {
    onClear?()
  }
}

/// "Clear filters": dims while pressed, and takes touches 8 points around it (`hitSlop={8}`).
private final class FundsActionButton: UIButton {
  override var isHighlighted: Bool {
    didSet {
      alpha = isHighlighted ? 0.6 : 1
    }
  }

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    return !isHidden && bounds.insetBy(dx: -8, dy: -8).contains(point)
  }
}
