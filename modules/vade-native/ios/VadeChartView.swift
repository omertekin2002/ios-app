// The board's curves and a fund's price chart, drawn with Core Animation. JavaScript lays the chart
// out (every coordinate is in the view's own points) and owns the selection; this view draws it,
// follows a finger at display rate and reports which point the finger picks.

import ExpoModulesCore
import UIKit

struct ChartXY {
  let x: CGFloat
  let y: CGFloat
}

struct ChartTouchPoint {
  let key: String
  let x: CGFloat
  let y: CGFloat
}

/// A horizontal grid line, or a value label beside the plot (`label` set, `drawsLine` false).
struct ChartHorizontalLine {
  let y: CGFloat
  let label: String?
  let drawsLine: Bool
}

struct ChartTextLabel {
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

struct ChartSpot {
  let y: CGFloat
  let label: String
  let labelAbove: Bool
}

public final class VadeChartView: ExpoView {
  // MARK: - Events

  /// `{ key }`: the point a tap or a scrub picked, or `null` when a tap on the selected point clears it.
  let onSelectKey = EventDispatcher()
  /// `{ direction }`: `1` for VoiceOver's increment (swipe up), `-1` for decrement (swipe down).
  let onStep = EventDispatcher()

  // MARK: - Props

  var chartWidth: CGFloat = 0 { didSet { invalidateDrawing() } }
  var chartHeight: CGFloat = 0 { didSet { invalidateDrawing() } }
  var plotLeft: CGFloat = 0 { didSet { invalidateDrawing() } }
  var plotRight: CGFloat = 0 { didSet { invalidateDrawing() } }
  var plotTop: CGFloat = 0 { didSet { invalidateDrawing() } }
  var plotBottom: CGFloat = 0 { didSet { invalidateDrawing() } }
  var segments: [[ChartXY]] = [] { didSet { invalidateDrawing() } }
  var dots: [ChartXY] = [] { didSet { invalidateDrawing() } }
  var gridLines: [ChartHorizontalLine] = [] { didSet { invalidateDrawing() } }
  var yLabels: [ChartHorizontalLine] = [] { didSet { invalidateDrawing() } }
  var xLabels: [ChartTextLabel] = [] { didSet { invalidateDrawing() } }
  var spotLine: ChartSpot? { didSet { invalidateDrawing() } }
  var touchPoints: [ChartTouchPoint] = [] {
    didSet {
      keyIndex = [:]
      for (index, point) in touchPoints.enumerated() where keyIndex[point.key] == nil {
        keyIndex[point.key] = index
      }
      tapRecognizer?.isEnabled = !touchPoints.isEmpty
      panRecognizer?.isEnabled = !touchPoints.isEmpty
      invalidateSelection()
    }
  }

  var lineColor: UIColor = ChartDefaults.lineColor { didSet { invalidateDrawing() } }
  var gridColor: UIColor = ChartDefaults.gridColor { didSet { invalidateDrawing() } }
  var labelColor: UIColor = ChartDefaults.labelColor { didSet { invalidateDrawing() } }
  var spotColor: UIColor = ChartDefaults.spotColor { didSet { invalidateDrawing() } }
  var guideColor: UIColor = ChartDefaults.guideColor { didSet { invalidateDrawing() } }
  var dotStrokeColor: UIColor = ChartDefaults.dotStrokeColor { didSet { invalidateDrawing() } }

  var labelFontSize: CGFloat = 11 { didSet { invalidateDrawing() } }
  var lineWidth: CGFloat = 2 { didSet { invalidateDrawing() } }
  var dotRadius: CGFloat = 3 { didSet { invalidateDrawing() } }
  var selectedDotRadius: CGFloat = 6 { didSet { invalidateDrawing() } }

  var a11yLabel: String?
  var a11yHint: String?
  var a11yValue: String?
  var adjustable = false
  var chartTestID: String? {
    didSet { accessibilityIdentifier = chartTestID }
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

  // MARK: - Selection

  /// The selected point's key as drawn: set at once by touch, and from JavaScript's `selectedKey`.
  private(set) var currentKey: String?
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

  // MARK: - Gestures

  private let gestureDelegate: ChartGestureDelegate
  private var tapRecognizer: UITapGestureRecognizer?
  private var panRecognizer: UIPanGestureRecognizer?

  // MARK: - Init

  public required init(appContext: AppContext? = nil) {
    gestureDelegate = ChartGestureDelegate()
    super.init(appContext: appContext)

    for shape in [gridLayer, spotLayer, guideLayer, lineLayer, dotsLayer, selectedDotLayer] {
      shape.fillColor = nil
      shape.contentsScale = currentScale
    }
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

  /// Applies every changed prop at once; called after each batch of props and on layout.
  func commitProps() {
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
   The `selectedKey` prop. A key that matches a report still in flight is that report coming back:
   it only clears the reports up to it, and the guide stays on the newest key until React catches up.
   Any other key (a reset, a VoiceOver step) is a new selection.
   */
  func setSelectedKeyFromProps(_ key: String?) {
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
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    canvas.frame = bounds
    labelsLayer.frame = bounds
    CATransaction.commit()
    commitProps()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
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

    if let spot = spotLine {
      let path = CGMutablePath()
      path.move(to: CGPoint(x: plotLeft, y: spot.y))
      path.addLine(to: CGPoint(x: plotRight, y: spot.y))
      spotLayer.path = path
      spotLayer.strokeColor = cgColor(spotColor)
      spotLayer.lineWidth = 1
      spotLayer.isHidden = false
      configureText(
        spotTextLayer,
        text: spot.label,
        font: font,
        color: labelCGColor,
        anchorX: plotRight,
        baseline: spot.labelAbove ? spot.y - 4 : spot.y + font.pointSize + 2,
        align: .end,
        scale: scale
      )
      spotTextLayer.isHidden = spot.label.isEmpty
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
    for segment in segments {
      guard let first = segment.first else {
        continue
      }
      line.move(to: CGPoint(x: first.x, y: first.y))
      for point in segment.dropFirst() {
        line.addLine(to: CGPoint(x: point.x, y: point.y))
      }
    }
    lineLayer.path = line
    lineLayer.strokeColor = cgColor(lineColor)
    lineLayer.lineWidth = lineWidth
    lineLayer.contentsScale = scale

    let dotPath = CGMutablePath()
    if dotRadius > 0 {
      for dot in dots {
        dotPath.addEllipse(in: CGRect(x: dot.x - dotRadius, y: dot.y - dotRadius, width: dotRadius * 2, height: dotRadius * 2))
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

    labelsLayer.sublayers?.forEach { $0.removeFromSuperlayer() }
    // Value labels: right-aligned 8 pt left of the plot, centred on their line (the SVG's y + 0.35em).
    for label in gridLines + yLabels {
      guard let text = label.label, !text.isEmpty else {
        continue
      }
      let textLayer = CATextLayer()
      configureText(
        textLayer,
        text: text,
        font: font,
        color: labelCGColor,
        anchorX: plotLeft - 8,
        baseline: label.y + font.pointSize * 0.35,
        align: .end,
        scale: scale
      )
      labelsLayer.addSublayer(textLayer)
    }
    let height = chartHeight > 0 ? chartHeight : bounds.height
    for label in xLabels where !label.text.isEmpty {
      let textLayer = CATextLayer()
      configureText(
        textLayer,
        text: label.text,
        font: font,
        color: labelCGColor,
        anchorX: label.x,
        baseline: label.baseline ?? height - 6,
        align: label.align,
        scale: scale
      )
      labelsLayer.addSublayer(textLayer)
    }
  }

  /// Places `text` with its baseline at `baseline`, starting, centred or ending at `anchorX`.
  private func configureText(
    _ textLayer: CATextLayer,
    text: String,
    font: UIFont,
    color: CGColor,
    anchorX: CGFloat,
    baseline: CGFloat,
    align: ChartTextLabel.Align,
    scale: CGFloat
  ) {
    let padding: CGFloat = 2
    let measured = (text as NSString).size(withAttributes: [.font: font])
    let width = ceil(measured.width) + padding * 2
    let height = ceil(font.lineHeight)
    var x = anchorX
    switch align {
    case .start:
      x -= padding
      textLayer.alignmentMode = .left
    case .middle:
      x -= width / 2
      textLayer.alignmentMode = .center
    case .end:
      x -= width - padding
      textLayer.alignmentMode = .right
    }
    textLayer.contentsScale = scale
    textLayer.font = font
    textLayer.fontSize = font.pointSize
    textLayer.foregroundColor = color
    textLayer.isWrapped = false
    textLayer.truncationMode = .none
    textLayer.string = text
    textLayer.frame = CGRect(x: x, y: baseline - font.ascender, width: width, height: height)
  }

  /// Moves the guide and the selected dot; never touches the rest of the drawing.
  private func renderSelection() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if let key = currentKey, let index = keyIndex[key] {
      let point = touchPoints[index]
      guideLayer.position = CGPoint(x: point.x, y: 0)
      selectedDotLayer.position = CGPoint(x: point.x, y: point.y)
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
   The point nearest `x`, as the app's `nearestPointAt`: a touch left or right of every point gets
   the first or last one, and on a tie the first in order wins.
   */
  private func nearestPoint(to x: CGFloat) -> ChartTouchPoint? {
    var nearest: ChartTouchPoint?
    var nearestDistance = CGFloat.infinity
    for point in touchPoints {
      let distance = abs(point.x - x)
      if distance < nearestDistance {
        nearest = point
        nearestDistance = distance
      }
    }
    return nearest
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
    guard recognizer.state == .ended, let point = nearestPoint(to: recognizer.location(in: self).x) else {
      return
    }
    select(point.key == currentKey ? nil : point.key)
  }

  /// A horizontal drag scrubs: the selection follows the finger, and stays where it is let go.
  @objc private func handlePan(_ recognizer: UIPanGestureRecognizer) {
    switch recognizer.state {
    case .began, .changed:
      if let point = nearestPoint(to: recognizer.location(in: self).x) {
        select(point.key)
      }
    default:
      break
    }
  }

  // MARK: - Accessibility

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
    get { return a11yValue?.isEmpty == false ? a11yValue : nil }
    set {}
  }

  public override var accessibilityTraits: UIAccessibilityTraits {
    get { return adjustable ? .adjustable : .image }
    set {}
  }

  public override func accessibilityIncrement() {
    if adjustable {
      onStep(["direction": 1])
    }
  }

  public override func accessibilityDecrement() {
    if adjustable {
      onStep(["direction": -1])
    }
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

  static func spot(_ value: [String: Any]?) -> ChartSpot? {
    guard let value, let y = number(value["y"]) else {
      return nil
    }
    return ChartSpot(y: y, label: value["label"] as? String ?? "", labelAbove: value["labelAbove"] as? Bool ?? true)
  }
}
