// The board's curves and a fund's price chart, drawn with Core Animation. JavaScript lays the chart
// out (every coordinate is in the view's own points); this view draws it, follows a finger at
// display rate, steps through the points for VoiceOver, and reports which point is selected.

import ExpoModulesCore
import UIKit

struct ChartXY: Equatable {
  let x: CGFloat
  let y: CGFloat
}

struct ChartTouchPoint: Equatable {
  let key: String
  let x: CGFloat
  let y: CGFloat
}

/// A horizontal grid line, or a value label beside the plot (`label` set, `drawsLine` false).
struct ChartHorizontalLine: Equatable {
  let y: CGFloat
  let label: String?
  let drawsLine: Bool
}

struct ChartTextLabel: Equatable {
  enum Align {
    case start
    case middle
    case end
  }

  let x: CGFloat
  /// The text's baseline; `nil` puts an x-axis label 6 pt above the chart's bottom edge.
  let baseline: CGFloat?
  let text: String
  let align: Align
}

struct ChartSpot: Equatable {
  let y: CGFloat
  let label: String
  let labelAbove: Bool
}

/// How one pooled label layer was last configured, so an unchanged label is never set again.
private struct LabelConfig: Equatable {
  let text: String
  let fontSize: CGFloat
  let color: CGColor
  let frame: CGRect
  let alignment: CATextLayerAlignmentMode
  let scale: CGFloat
}

public final class VadeChartView: ExpoView {
  // MARK: - Events

  /// `{ key }`: the point a tap, a scrub or a VoiceOver step picked, or `null` when a tap on the
  /// selected point clears it.
  let onSelectKey = EventDispatcher()
  /// `{ direction }`: `1` for VoiceOver's increment (swipe up), `-1` for decrement (swipe down), when
  /// JavaScript steps the selection itself (no `a11yValues`).
  let onStep = EventDispatcher()

  // MARK: - Props (each one redraws only when its value changed)

  var chartWidth: CGFloat = 0 { didSet { if oldValue != chartWidth { invalidateDrawing() } } }
  var chartHeight: CGFloat = 0 { didSet { if oldValue != chartHeight { invalidateDrawing() } } }
  var plotLeft: CGFloat = 0 { didSet { if oldValue != plotLeft { invalidateDrawing() } } }
  var plotRight: CGFloat = 0 { didSet { if oldValue != plotRight { invalidateDrawing() } } }
  var plotTop: CGFloat = 0 { didSet { if oldValue != plotTop { invalidateDrawing() } } }
  var plotBottom: CGFloat = 0 { didSet { if oldValue != plotBottom { invalidateDrawing() } } }

  /// The curve as lists of points (older JavaScript); `segmentXY` wins when given.
  var segments: [[ChartXY]] = [] { didSet { if oldValue != segments { invalidateDrawing() } } }
  var dots: [ChartXY] = [] { didSet { if oldValue != dots { invalidateDrawing() } } }
  var touchPoints: [ChartTouchPoint] = [] { didSet { if oldValue != touchPoints { invalidateTouchPoints() } } }

  /// Every segment's points as `x, y` pairs, one segment after another (`segmentCounts` points each).
  var segmentXY: [Double] = [] { didSet { if oldValue != segmentXY { invalidateDrawing() } } }
  var segmentCounts: [Int] = [] { didSet { if oldValue != segmentCounts { invalidateDrawing() } } }
  /// The dots as `x, y` pairs.
  var dotXY: [Double] = [] { didSet { if oldValue != dotXY { invalidateDrawing() } } }
  /// The points a touch can pick as `x, y` pairs, with their keys in `touchKeys`.
  var touchXY: [Double] = [] { didSet { if oldValue != touchXY { invalidateTouchPoints() } } }
  var touchKeys: [String] = [] { didSet { if oldValue != touchKeys { invalidateTouchPoints() } } }
  /// VoiceOver's value for each touch point (in `touchKeys` order). When given, this view steps the
  /// selection itself on VoiceOver's increment and decrement.
  var a11yValues: [String] = [] { didSet { if oldValue != a11yValues { invalidateAccessibility() } } }
  /// Changing it clears the selection (another market, another fund).
  var resetKey: String? {
    didSet {
      guard oldValue != resetKey else {
        return
      }
      pendingEchoes.removeAll()
      if currentKey != nil {
        currentKey = nil
        invalidateSelection()
      }
    }
  }

  var gridLines: [ChartHorizontalLine] = [] { didSet { if oldValue != gridLines { invalidateDrawing() } } }
  var yLabels: [ChartHorizontalLine] = [] { didSet { if oldValue != yLabels { invalidateDrawing() } } }
  var xLabels: [ChartTextLabel] = [] { didSet { if oldValue != xLabels { invalidateDrawing() } } }
  var spotLine: ChartSpot? { didSet { if oldValue != spotLine { invalidateDrawing() } } }

  var lineColor: UIColor = ChartDefaults.lineColor { didSet { if oldValue != lineColor { invalidateDrawing() } } }
  var gridColor: UIColor = ChartDefaults.gridColor { didSet { if oldValue != gridColor { invalidateDrawing() } } }
  var labelColor: UIColor = ChartDefaults.labelColor { didSet { if oldValue != labelColor { invalidateDrawing() } } }
  var spotColor: UIColor = ChartDefaults.spotColor { didSet { if oldValue != spotColor { invalidateDrawing() } } }
  var guideColor: UIColor = ChartDefaults.guideColor { didSet { if oldValue != guideColor { invalidateDrawing() } } }
  var dotStrokeColor: UIColor = ChartDefaults.dotStrokeColor { didSet { if oldValue != dotStrokeColor { invalidateDrawing() } } }

  var labelFontSize: CGFloat = 11 { didSet { if oldValue != labelFontSize { invalidateDrawing() } } }
  var lineWidth: CGFloat = 2 { didSet { if oldValue != lineWidth { invalidateDrawing() } } }
  var dotRadius: CGFloat = 3 { didSet { if oldValue != dotRadius { invalidateDrawing() } } }
  var selectedDotRadius: CGFloat = 6 { didSet { if oldValue != selectedDotRadius { invalidateDrawing() } } }

  var a11yLabel: String? { didSet { if oldValue != a11yLabel { invalidateAccessibility() } } }
  var a11yHint: String? { didSet { if oldValue != a11yHint { invalidateAccessibility() } } }
  var a11yValue: String? { didSet { if oldValue != a11yValue { invalidateAccessibility() } } }
  var adjustable = false { didSet { if oldValue != adjustable { invalidateAccessibility() } } }
  var chartTestID: String? {
    didSet {
      if oldValue != chartTestID {
        accessibilityIdentifier = chartTestID
      }
    }
  }

  // MARK: - Layers

  private let canvas = CALayer()
  private let gridLayer = CAShapeLayer()
  private let spotLayer = CAShapeLayer()
  private let spotTextLayer = CATextLayer()
  private let guideLayer = CAShapeLayer()
  private let lineLayer = CAShapeLayer()
  private let dotsLayer = CAShapeLayer()
  private let selectedDotLayer = CAShapeLayer()
  private let labelsLayer = CALayer()
  /// The value and axis labels' layers, reused from one drawing to the next.
  private var labelPool: [CATextLayer] = []
  private var labelConfigs: [LabelConfig?] = []
  private var spotTextConfig: LabelConfig?
  /// The screen scale the drawing was made at.
  private var lastDrawnScale: CGFloat = 0

  // MARK: - Selection

  /// The selected point's key as drawn: set at once by touch or VoiceOver, or by JavaScript's `selectedKey`.
  private(set) var currentKey: String?
  /**
   The last `selectedKey` prop: Expo re-sends an unchanged `null` prop with every update. It starts
   as `null` (nothing selected), so a chart whose JavaScript never sends the prop (it owns its
   selection with `a11yValues`) never has a touch's selection cleared by that re-send.
   */
  private var lastSelectedKeyProp: String?? = .some(nil)
  /// The touch points, resolved from `touchXY`/`touchKeys` or `touchPoints`.
  private var touchXs: [CGFloat] = []
  private var touchYs: [CGFloat] = []
  private var resolvedTouchKeys: [String] = []
  /// Whether `touchXs` never decreases, so the nearest point is found by binary search.
  private var touchXsSorted = true
  /// Each key's first index.
  private var keyIndex: [String: Int] = [:]
  /**
   Keys this view reported and JavaScript has not yet sent back as `selectedKey`. While a scrub runs
   ahead of React, an older key arriving as a prop is an echo of a report, not a new selection, so
   it must not pull the guide back.
   */
  private var pendingEchoes: [(key: String?, time: CFTimeInterval)] = []
  private static let echoLifetime: CFTimeInterval = 0.5

  private var drawingDirty = false
  private var selectionDirty = false
  private var touchPointsDirty = false

  // MARK: - Gestures

  private let gestureDelegate: ChartGestureDelegate
  private var tapRecognizer: UITapGestureRecognizer?
  private var panRecognizer: UIPanGestureRecognizer?

  // MARK: - Init

  public required init(appContext: AppContext? = nil) {
    gestureDelegate = ChartGestureDelegate()
    super.init(appContext: appContext)

    let scale = currentScale
    for shape in [gridLayer, spotLayer, guideLayer, lineLayer, dotsLayer, selectedDotLayer] {
      shape.fillColor = nil
      shape.contentsScale = scale
    }
    spotTextLayer.contentsScale = scale
    lineLayer.lineJoin = .round
    lineLayer.lineCap = .round
    spotLayer.lineDashPattern = [4, 3]
    guideLayer.isHidden = true
    selectedDotLayer.isHidden = true
    spotTextLayer.isHidden = true
    // Drawn in the same order as the SVG chart: grid, spot line, guide, curve, dots, selection, labels.
    for sublayer in [gridLayer, spotLayer, spotTextLayer, guideLayer, lineLayer, dotsLayer, selectedDotLayer, labelsLayer] {
      canvas.addSublayer(sublayer)
    }
    layer.addSublayer(canvas)

    let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
    tap.isEnabled = false
    let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
    pan.maximumNumberOfTouches = 1
    pan.delegate = gestureDelegate
    pan.isEnabled = false
    addGestureRecognizer(tap)
    addGestureRecognizer(pan)
    tapRecognizer = tap
    panRecognizer = pan
  }

  // MARK: - Updates

  private func invalidateDrawing() {
    drawingDirty = true
    setNeedsLayout()
  }

  private func invalidateSelection() {
    selectionDirty = true
    setNeedsLayout()
  }

  private func invalidateTouchPoints() {
    touchPointsDirty = true
    setNeedsLayout()
  }

  private func invalidateAccessibility() {
    // Read by VoiceOver on demand; nothing to draw.
  }

  /// Applies every changed prop at once; called after each batch of props and on layout.
  func commitProps() {
    if touchPointsDirty {
      touchPointsDirty = false
      resolveTouchPoints()
      selectionDirty = true
    }
    if drawingDirty {
      drawingDirty = false
      selectionDirty = true
      rebuildDrawing()
    }
    if selectionDirty {
      selectionDirty = false
      renderSelection()
    }
  }

  /**
   The `selectedKey` prop. An unchanged value is ignored. A key that matches a report still in
   flight is that report coming back: it only clears the reports up to it, and the guide stays on
   the newest key until React catches up. Any other key (a reset, a VoiceOver step) is a new
   selection.
   */
  func setSelectedKeyFromProps(_ key: String?) {
    if let last = lastSelectedKeyProp, last == key {
      return
    }
    lastSelectedKeyProp = .some(key)
    let now = CACurrentMediaTime()
    pendingEchoes.removeAll { now - $0.time > Self.echoLifetime }
    if let index = pendingEchoes.firstIndex(where: { $0.key == key }) {
      pendingEchoes.removeFirst(index + 1)
      if !pendingEchoes.isEmpty {
        return
      }
    } else {
      pendingEchoes.removeAll()
    }
    if currentKey != key {
      currentKey = key
      invalidateSelection()
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if canvas.frame != bounds {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      canvas.frame = bounds
      labelsLayer.frame = bounds
      CATransaction.commit()
    }
    commitProps()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil && currentScale != lastDrawnScale {
      invalidateDrawing()
    }
  }

  public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    if traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection)
      || traitCollection.displayScale != previousTraitCollection?.displayScale
    {
      invalidateDrawing()
    }
  }

  // MARK: - Touch points

  private func resolveTouchPoints() {
    touchXs.removeAll(keepingCapacity: true)
    touchYs.removeAll(keepingCapacity: true)
    resolvedTouchKeys.removeAll(keepingCapacity: true)
    if !touchKeys.isEmpty {
      let count = min(touchXY.count / 2, touchKeys.count)
      touchXs.reserveCapacity(count)
      touchYs.reserveCapacity(count)
      resolvedTouchKeys.reserveCapacity(count)
      for index in 0..<count {
        let x = touchXY[index * 2]
        let y = touchXY[index * 2 + 1]
        guard x.isFinite && y.isFinite else {
          continue
        }
        touchXs.append(CGFloat(x))
        touchYs.append(CGFloat(y))
        resolvedTouchKeys.append(touchKeys[index])
      }
    } else {
      touchXs.reserveCapacity(touchPoints.count)
      touchYs.reserveCapacity(touchPoints.count)
      resolvedTouchKeys.reserveCapacity(touchPoints.count)
      for point in touchPoints {
        touchXs.append(point.x)
        touchYs.append(point.y)
        resolvedTouchKeys.append(point.key)
      }
    }
    keyIndex = [:]
    keyIndex.reserveCapacity(resolvedTouchKeys.count)
    for (index, key) in resolvedTouchKeys.enumerated() where keyIndex[key] == nil {
      keyIndex[key] = index
    }
    touchXsSorted = true
    for index in touchXs.indices.dropFirst() where touchXs[index] < touchXs[index - 1] {
      touchXsSorted = false
      break
    }
    // A selection the new points no longer have is cleared (JavaScript drops it too).
    if let key = currentKey, keyIndex[key] == nil {
      currentKey = nil
    }
    let enabled = !resolvedTouchKeys.isEmpty
    if tapRecognizer?.isEnabled != enabled {
      tapRecognizer?.isEnabled = enabled
    }
    if panRecognizer?.isEnabled != enabled {
      panRecognizer?.isEnabled = enabled
    }
  }

  // MARK: - Drawing

  private var currentScale: CGFloat {
    let scale = window?.screen.scale ?? traitCollection.displayScale
    return scale > 0 ? scale : 3
  }

  private func cgColor(_ color: UIColor) -> CGColor {
    return color.resolvedColor(with: traitCollection).cgColor
  }

  /// Rebuilds everything but the selection: only when a prop that changes the picture changed.
  private func rebuildDrawing() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }

    let scale = currentScale
    lastDrawnScale = scale
    let font = UIFont.monospacedDigitSystemFont(ofSize: max(labelFontSize, 1), weight: .regular)
    let labelCGColor = cgColor(labelColor)

    let grid = CGMutablePath()
    for line in gridLines where line.drawsLine {
      grid.move(to: CGPoint(x: plotLeft, y: line.y))
      grid.addLine(to: CGPoint(x: plotRight, y: line.y))
    }
    gridLayer.path = grid
    gridLayer.strokeColor = cgColor(gridColor)
    gridLayer.lineWidth = 1
    gridLayer.contentsScale = scale

    spotLayer.contentsScale = scale
    if let spot = spotLine {
      let path = CGMutablePath()
      path.move(to: CGPoint(x: plotLeft, y: spot.y))
      path.addLine(to: CGPoint(x: plotRight, y: spot.y))
      spotLayer.path = path
      spotLayer.strokeColor = cgColor(spotColor)
      spotLayer.lineWidth = 1
      spotLayer.isHidden = false
      if spot.label.isEmpty {
        spotTextLayer.isHidden = true
      } else {
        spotTextConfig = configureText(
          spotTextLayer,
          previous: spotTextConfig,
          text: spot.label,
          font: font,
          color: labelCGColor,
          anchorX: plotRight,
          baseline: spot.labelAbove ? spot.y - 4 : spot.y + font.pointSize + 2,
          align: .end,
          scale: scale
        )
        spotTextLayer.isHidden = false
      }
    } else {
      spotLayer.path = nil
      spotLayer.isHidden = true
      spotTextLayer.isHidden = true
    }

    // The guide is a vertical line at x = 0, moved to the selected point by its position.
    let guide = CGMutablePath()
    guide.move(to: CGPoint(x: 0, y: plotTop))
    guide.addLine(to: CGPoint(x: 0, y: plotBottom))
    guideLayer.path = guide
    guideLayer.strokeColor = cgColor(guideColor)
    guideLayer.lineWidth = 1
    guideLayer.contentsScale = scale

    let line = CGMutablePath()
    if !segmentXY.isEmpty || !segmentCounts.isEmpty {
      var at = 0
      let pairs = segmentXY.count / 2
      for count in segmentCounts where count > 0 {
        let end = min(at + count, pairs)
        if at < end {
          line.move(to: CGPoint(x: CGFloat(segmentXY[at * 2]), y: CGFloat(segmentXY[at * 2 + 1])))
          for index in (at + 1)..<end {
            line.addLine(to: CGPoint(x: CGFloat(segmentXY[index * 2]), y: CGFloat(segmentXY[index * 2 + 1])))
          }
        }
        at = end
      }
    } else {
      for segment in segments {
        guard let first = segment.first else {
          continue
        }
        line.move(to: CGPoint(x: first.x, y: first.y))
        for point in segment.dropFirst() {
          line.addLine(to: CGPoint(x: point.x, y: point.y))
        }
      }
    }
    lineLayer.path = line
    lineLayer.strokeColor = cgColor(lineColor)
    lineLayer.lineWidth = lineWidth
    lineLayer.contentsScale = scale

    let dotPath = CGMutablePath()
    if dotRadius > 0 {
      let diameter = dotRadius * 2
      if !dotXY.isEmpty {
        for index in 0..<(dotXY.count / 2) {
          let x = CGFloat(dotXY[index * 2])
          let y = CGFloat(dotXY[index * 2 + 1])
          dotPath.addEllipse(in: CGRect(x: x - dotRadius, y: y - dotRadius, width: diameter, height: diameter))
        }
      } else {
        for dot in dots {
          dotPath.addEllipse(in: CGRect(x: dot.x - dotRadius, y: dot.y - dotRadius, width: diameter, height: diameter))
        }
      }
    }
    dotsLayer.path = dotPath
    dotsLayer.fillColor = cgColor(lineColor)
    dotsLayer.contentsScale = scale

    // A circle around (0, 0), moved to the selected point by its position.
    let radius = max(selectedDotRadius, 0)
    selectedDotLayer.path = CGPath(ellipseIn: CGRect(x: -radius, y: -radius, width: radius * 2, height: radius * 2), transform: nil)
    selectedDotLayer.fillColor = cgColor(lineColor)
    selectedDotLayer.strokeColor = cgColor(dotStrokeColor)
    selectedDotLayer.lineWidth = 2
    selectedDotLayer.contentsScale = scale

    // Value labels: right-aligned 8 pt left of the plot, centred on their line (the SVG's y + 0.35em).
    var used = 0
    for label in gridLines {
      if let text = label.label, !text.isEmpty {
        placeLabel(used, text: text, font: font, color: labelCGColor, anchorX: plotLeft - 8, baseline: label.y + font.pointSize * 0.35, align: .end, scale: scale)
        used += 1
      }
    }
    for label in yLabels {
      if let text = label.label, !text.isEmpty {
        placeLabel(used, text: text, font: font, color: labelCGColor, anchorX: plotLeft - 8, baseline: label.y + font.pointSize * 0.35, align: .end, scale: scale)
        used += 1
      }
    }
    let height = chartHeight > 0 ? chartHeight : bounds.height
    for label in xLabels where !label.text.isEmpty {
      placeLabel(used, text: label.text, font: font, color: labelCGColor, anchorX: label.x, baseline: label.baseline ?? height - 6, align: label.align, scale: scale)
      used += 1
    }
    for index in used..<labelPool.count where !labelPool[index].isHidden {
      labelPool[index].isHidden = true
    }
  }

  /// Shows the pooled label at `index` (making it the first time it is needed).
  private func placeLabel(
    _ index: Int,
    text: String,
    font: UIFont,
    color: CGColor,
    anchorX: CGFloat,
    baseline: CGFloat,
    align: ChartTextLabel.Align,
    scale: CGFloat
  ) {
    if index == labelPool.count {
      let textLayer = CATextLayer()
      textLayer.isWrapped = false
      textLayer.truncationMode = .none
      labelsLayer.addSublayer(textLayer)
      labelPool.append(textLayer)
      labelConfigs.append(nil)
    }
    let textLayer = labelPool[index]
    labelConfigs[index] = configureText(
      textLayer,
      previous: labelConfigs[index],
      text: text,
      font: font,
      color: color,
      anchorX: anchorX,
      baseline: baseline,
      align: align,
      scale: scale
    )
    if textLayer.isHidden {
      textLayer.isHidden = false
    }
  }

  /// Places `text` with its baseline at `baseline`, starting, centred or ending at `anchorX`; sets
  /// nothing when the layer already shows exactly this.
  private func configureText(
    _ textLayer: CATextLayer,
    previous: LabelConfig?,
    text: String,
    font: UIFont,
    color: CGColor,
    anchorX: CGFloat,
    baseline: CGFloat,
    align: ChartTextLabel.Align,
    scale: CGFloat
  ) -> LabelConfig {
    let padding: CGFloat = 2
    let measured = (text as NSString).size(withAttributes: [.font: font])
    let width = ceil(measured.width) + padding * 2
    let height = ceil(font.lineHeight)
    var x = anchorX
    let alignment: CATextLayerAlignmentMode
    switch align {
    case .start:
      x -= padding
      alignment = .left
    case .middle:
      x -= width / 2
      alignment = .center
    case .end:
      x -= width - padding
      alignment = .right
    }
    let config = LabelConfig(
      text: text,
      fontSize: font.pointSize,
      color: color,
      frame: CGRect(x: x, y: baseline - font.ascender, width: width, height: height),
      alignment: alignment,
      scale: scale
    )
    guard config != previous else {
      return config
    }
    textLayer.contentsScale = scale
    textLayer.font = font
    textLayer.fontSize = font.pointSize
    textLayer.foregroundColor = color
    textLayer.alignmentMode = alignment
    textLayer.string = text
    textLayer.frame = config.frame
    return config
  }

  /// Moves the guide and the selected dot; never touches the rest of the drawing.
  private func renderSelection() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if let key = currentKey, let index = keyIndex[key] {
      guideLayer.position = CGPoint(x: touchXs[index], y: 0)
      selectedDotLayer.position = CGPoint(x: touchXs[index], y: touchYs[index])
      guideLayer.isHidden = false
      selectedDotLayer.isHidden = false
    } else {
      guideLayer.isHidden = true
      selectedDotLayer.isHidden = true
    }
    CATransaction.commit()
  }

  // MARK: - Touch

  /**
   The index of the point nearest `x`, as the app's `nearestPointAt`: a touch left or right of every
   point gets the first or last one, and of equally near points the first in order wins. A binary
   search when the points are in x order (they always are), a scan otherwise.
   */
  private func nearestIndex(to x: CGFloat) -> Int? {
    let count = touchXs.count
    guard count > 0 else {
      return nil
    }
    guard touchXsSorted else {
      var nearest = 0
      var nearestDistance = CGFloat.infinity
      for index in 0..<count {
        let distance = abs(touchXs[index] - x)
        if distance < nearestDistance {
          nearest = index
          nearestDistance = distance
        }
      }
      return nearest
    }
    let right = lowerBound(x)
    if right == 0 {
      return 0
    }
    if right == count {
      return lowerBound(touchXs[count - 1])
    }
    // The nearer of the two neighbours; on a tie the left one, which comes first.
    if x - touchXs[right - 1] <= touchXs[right] - x {
      return lowerBound(touchXs[right - 1])
    }
    return right
  }

  /// The first index whose x is at least `x`.
  private func lowerBound(_ x: CGFloat) -> Int {
    var low = 0
    var high = touchXs.count
    while low < high {
      let middle = (low + high) / 2
      if touchXs[middle] < x {
        low = middle + 1
      } else {
        high = middle
      }
    }
    return low
  }

  /// Draws `key` as selected at once, then tells JavaScript.
  private func select(_ key: String?) {
    guard key != currentKey else {
      return
    }
    currentKey = key
    renderSelection()
    pendingEchoes.append((key: key, time: CACurrentMediaTime()))
    if pendingEchoes.count > 64 {
      pendingEchoes.removeFirst(pendingEchoes.count - 64)
    }
    if let key {
      onSelectKey(["key": key])
    } else {
      onSelectKey(["key": NSNull()])
    }
  }

  /// A tap selects the nearest point, or clears the selection when it is already the selected one.
  @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
    guard recognizer.state == .ended, let index = nearestIndex(to: recognizer.location(in: self).x) else {
      return
    }
    let key = resolvedTouchKeys[index]
    select(key == currentKey ? nil : key)
  }

  /// A horizontal drag scrubs: the selection follows the finger, and stays where it is let go.
  @objc private func handlePan(_ recognizer: UIPanGestureRecognizer) {
    switch recognizer.state {
    case .began, .changed:
      if let index = nearestIndex(to: recognizer.location(in: self).x) {
        select(resolvedTouchKeys[index])
      }
    default:
      break
    }
  }

  // MARK: - Accessibility

  /// Whether this view steps the selection itself (it has a value for each point).
  private var stepsNatively: Bool {
    return !a11yValues.isEmpty
  }

  public override var isAccessibilityElement: Bool {
    get { return true }
    set {}
  }

  public override var accessibilityLabel: String? {
    get { return a11yLabel?.isEmpty == false ? a11yLabel : nil }
    set {}
  }

  public override var accessibilityHint: String? {
    get { return adjustable && a11yHint?.isEmpty == false ? a11yHint : nil }
    set {}
  }

  public override var accessibilityValue: String? {
    get {
      if stepsNatively {
        guard let key = currentKey, let index = keyIndex[key], index < a11yValues.count else {
          return nil
        }
        let value = a11yValues[index]
        return value.isEmpty ? nil : value
      }
      return a11yValue?.isEmpty == false ? a11yValue : nil
    }
    set {}
  }

  public override var accessibilityTraits: UIAccessibilityTraits {
    get { return adjustable ? .adjustable : .image }
    set {}
  }

  public override func accessibilityIncrement() {
    step(next: true)
  }

  public override func accessibilityDecrement() {
    step(next: false)
  }

  /**
   VoiceOver's swipe up (`next`) or down: `steppedKey` here when this view has the values to read
   out (nothing selected: the first point for `next`, the last for `previous`; else one step,
   stopping at either end), else JavaScript steps on `onStep`.
   */
  private func step(next: Bool) {
    guard adjustable else {
      return
    }
    guard stepsNatively else {
      onStep(["direction": next ? 1 : -1])
      return
    }
    commitProps()
    let keys = resolvedTouchKeys
    guard !keys.isEmpty else {
      return
    }
    let index = currentKey.flatMap { keyIndex[$0] }
    let stepped: Int
    if let index {
      stepped = next ? min(index + 1, keys.count - 1) : max(index - 1, 0)
    } else {
      stepped = next ? 0 : keys.count - 1
    }
    select(keys[stepped])
  }
}

/**
 Lets the chart's scrub and the screen's scroll view share a touch: a mostly vertical drag never
 starts a scrub, so the list still scrolls and pulls to refresh, and the scroll view waits for a
 scrub to fail before it scrolls, so a horizontal drag always scrubs.
 */
@MainActor
private final class ChartGestureDelegate: NSObject, UIGestureRecognizerDelegate {
  func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard let pan = gestureRecognizer as? UIPanGestureRecognizer, let view = pan.view else {
      return true
    }
    // How far the finger moved, as the app's `touchKindAfterMove` (a tie counts as a scrub); the
    // velocity decides only when the recognizer has no movement to go on.
    var motion = pan.translation(in: view)
    if motion == .zero {
      motion = pan.velocity(in: view)
    }
    return abs(motion.x) >= abs(motion.y)
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    guard gestureRecognizer is UIPanGestureRecognizer, let scrollView = otherGestureRecognizer.view as? UIScrollView else {
      return false
    }
    return otherGestureRecognizer === scrollView.panGestureRecognizer
  }
}

// MARK: - Props

/// The colours a chart uses until JavaScript sends its own (system colours, so dark mode works).
enum ChartDefaults {
  static let lineColor = UIColor.systemBlue
  static let gridColor = UIColor.separator
  static let labelColor = UIColor.secondaryLabel
  static let spotColor = UIColor.secondaryLabel
  static let guideColor = UIColor.tertiaryLabel
  static let dotStrokeColor = UIColor.systemBackground
}

/// Reads the chart's array props as sent from JavaScript, skipping any entry that isn't the expected shape.
enum ChartProps {
  static func number(_ value: Any?) -> CGFloat? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
      return nil
    }
    let double = number.doubleValue
    return double.isFinite ? CGFloat(double) : nil
  }

  static func point(_ value: Any?) -> ChartXY? {
    guard let object = value as? [String: Any], let x = number(object["x"]), let y = number(object["y"]) else {
      return nil
    }
    return ChartXY(x: x, y: y)
  }

  static func points(_ value: [Any]?) -> [ChartXY] {
    return value?.compactMap { point($0) } ?? []
  }

  static func polylines(_ value: [Any]?) -> [[ChartXY]] {
    return value?.compactMap { ($0 as? [Any]).map { points($0) } } ?? []
  }

  static func touchPoints(_ value: [Any]?) -> [ChartTouchPoint] {
    return value?.compactMap { entry -> ChartTouchPoint? in
      guard let object = entry as? [String: Any], let key = object["key"] as? String,
        let x = number(object["x"]), let y = number(object["y"])
      else {
        return nil
      }
      return ChartTouchPoint(key: key, x: x, y: y)
    } ?? []
  }

  static func horizontalLines(_ value: [Any]?, drawsLine: Bool) -> [ChartHorizontalLine] {
    return value?.compactMap { entry -> ChartHorizontalLine? in
      guard let object = entry as? [String: Any], let y = number(object["y"]) else {
        return nil
      }
      let label = (object["label"] as? String) ?? (object["text"] as? String)
      return ChartHorizontalLine(y: y, label: label, drawsLine: drawsLine)
    } ?? []
  }

  static func textLabels(_ value: [Any]?) -> [ChartTextLabel] {
    return value?.compactMap { entry -> ChartTextLabel? in
      guard let object = entry as? [String: Any], let x = number(object["x"]), let text = object["text"] as? String else {
        return nil
      }
      let align: ChartTextLabel.Align
      switch object["align"] as? String {
      case "middle", "center":
        align = .middle
      case "end", "right":
        align = .end
      default:
        align = .start
      }
      return ChartTextLabel(x: x, baseline: number(object["y"]), text: text, align: align)
    } ?? []
  }

  /// `segmentCounts`: whole, non-negative point counts (anything else counts as an empty segment).
  static func counts(_ value: [Double]?) -> [Int] {
    return value?.map { count -> Int in
      guard count.isFinite && count > 0 else {
        return 0
      }
      return Int(min(count, Double(Int32.max)))
    } ?? []
  }

  static func spot(_ value: [String: Any]?) -> ChartSpot? {
    guard let value, let y = number(value["y"]) else {
      return nil
    }
    return ChartSpot(y: y, label: value["label"] as? String ?? "", labelAbove: value["labelAbove"] as? Bool ?? true)
  }
}
