// An SF Symbol, for the tab bar icons: the system's own glyphs, no SVG.

import ExpoModulesCore
import UIKit

public final class VadeSymbolView: ExpoView {
  var symbolName = "" { didSet { invalidate() } }
  var pointSize: CGFloat = 24 { didSet { invalidate() } }
  var weight: UIImage.SymbolWeight = .medium { didSet { invalidate() } }
  var color: UIColor? { didSet { imageView.tintColor = color } }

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
    let configuration = UIImage.SymbolConfiguration(pointSize: max(pointSize, 1), weight: weight)
    imageView.image = UIImage(systemName: symbolName, withConfiguration: configuration)?.withRenderingMode(.alwaysTemplate)
    imageView.tintColor = color
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    imageView.frame = bounds
    commitProps()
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
