// An SF Symbol, for the tab bar icons: the system's own glyphs, no SVG.

import ExpoModulesCore
import UIKit

/// One symbol image as drawn: the same name, size and weight always give the same template image.
private struct SymbolCacheKey: Hashable {
  let name: String
  let pointSize: CGFloat
  let weight: Int
}

public final class VadeSymbolView: ExpoView {
  // Each prop redraws only when its value changed: Expo re-sends unchanged props with every update.
  var symbolName = "" { didSet { if oldValue != symbolName { invalidate() } } }
  var pointSize: CGFloat = 24 { didSet { if oldValue != pointSize { invalidate() } } }
  var weight: UIImage.SymbolWeight = .medium { didSet { if oldValue != weight { invalidate() } } }
  var color: UIColor? {
    didSet {
      if oldValue != color {
        imageView.tintColor = color
      }
    }
  }

  /// The images made so far: every tab bar shows the same few symbols in every screen.
  @MainActor private static var imageCache: [SymbolCacheKey: UIImage] = [:]

  private let imageView: UIImageView
  private var imageDirty = false

  public required init(appContext: AppContext? = nil) {
    imageView = UIImageView()
    super.init(appContext: appContext)
    imageView.contentMode = .center
    imageView.isAccessibilityElement = false
    addSubview(imageView)
  }

  private func invalidate() {
    imageDirty = true
    setNeedsLayout()
  }

  /// Applies the changed props at once; called after each batch of props and on layout.
  func commitProps() {
    guard imageDirty else {
      return
    }
    imageDirty = false
    let image = Self.image(name: symbolName, pointSize: max(pointSize, 1), weight: weight)
    if imageView.image !== image {
      imageView.image = image
    }
    if imageView.tintColor != color {
      imageView.tintColor = color
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if imageView.frame != bounds {
      imageView.frame = bounds
    }
    commitProps()
  }

  private static func image(name: String, pointSize: CGFloat, weight: UIImage.SymbolWeight) -> UIImage? {
    guard !name.isEmpty else {
      return nil
    }
    let key = SymbolCacheKey(name: name, pointSize: pointSize, weight: weight.rawValue)
    if let cached = imageCache[key] {
      return cached
    }
    let configuration = UIImage.SymbolConfiguration(pointSize: pointSize, weight: weight)
    guard let image = UIImage(systemName: name, withConfiguration: configuration)?.withRenderingMode(.alwaysTemplate) else {
      return nil
    }
    imageCache[key] = image
    return image
  }

  static func symbolWeight(_ name: String?) -> UIImage.SymbolWeight {
    switch name {
    case "ultraLight": return .ultraLight
    case "thin": return .thin
    case "light": return .light
    case "regular": return .regular
    case "semibold": return .semibold
    case "bold": return .bold
    case "heavy": return .heavy
    case "black": return .black
    default: return .medium
    }
  }
}
