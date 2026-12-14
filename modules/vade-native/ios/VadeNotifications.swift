// Local notifications for the alerts' "Notify me" switch: the permission, an immediate post, and a
// notification center delegate that shows Vade's banners while Vade is in the foreground (where iOS
// would otherwise drop them silently, and the app is always in the foreground when it posts) and
// opens an alert's screen when its notification is tapped.
//
// At launch, `VadeBootSubscriber` only makes this the notification center's delegate (in
// `didFinishLaunching`, where iOS needs it to deliver a tap that launched the app). That reads and
// writes nothing and never prompts: the app never asks for permission on its own. Only
// `requestPermission` can show the system prompt, and the app calls it only when the user turns the
// switch on.
//
// A tap: each posted notification carries its alert's screen path in `userInfo["vade.path"]`. A tap
// on one whose path passes `alertPath` (the same rule as `isAlertPath` in `src/lib/alert-path.ts`)
// is handed to `VadeStore.openNotificationPath`, which makes it the launch link when JavaScript
// hasn't read that yet, or keeps it for the running shell and has `onNotificationTap` sent. Any other
// tap (a notification from a build without paths, a malformed path) just opens Vade.

import Foundation
import UserNotifications

final class VadeNotifications: NSObject, UNUserNotificationCenterDelegate {
  static let shared = VadeNotifications()

  /// Posted (on the main thread) when a tap left a path for the running shell to take.
  static let didTapAlert = Notification.Name("VadeNotificationsDidTapAlert")

  /// The `userInfo` key holding the alert's screen path.
  static let pathKey = "vade.path"

  /// At most this many characters in one path segment.
  static let maxSegmentLength = 32

  private let center = UNUserNotificationCenter.current()

  /// Makes this the notification center's delegate, unless another one is already set: at once on the
  /// main thread (as at launch), otherwise on the next turn of the main queue. The center holds its
  /// delegate weakly; `shared` keeps it alive. Never prompts and reads nothing.
  func installDelegate() {
    if Thread.isMainThread {
      setDelegateIfNone()
    } else {
      DispatchQueue.main.async {
        self.setDelegateIfNone()
      }
    }
  }

  private func setDelegateIfNone() {
    if center.delegate == nil {
      center.delegate = self
    }
  }

  /**
   The path a tapped notification may open: exactly `/contract/<market>/<symbol>` or `/spot/<market>`,
   each segment 1 to 32 ASCII letters, digits, `.`, `_` or `-`, and not only dots. `nil` for anything
   else, including a value that isn't a string. Mirrors `isAlertPath` in `src/lib/alert-path.ts`.
   */
  static func alertPath(_ value: Any?) -> String? {
    guard let path = value as? String, path.hasPrefix("/") else {
      return nil
    }
    let parts = path.dropFirst().split(separator: "/", omittingEmptySubsequences: false)
    guard let kind = parts.first else {
      return nil
    }
    let expected: Int
    switch kind {
    case "contract":
      expected = 2
    case "spot":
      expected = 1
    default:
      return nil
    }
    let segments = parts.dropFirst()
    guard segments.count == expected, segments.allSatisfy(isSafeSegment) else {
      return nil
    }
    return path
  }

  private static func isSafeSegment(_ segment: Substring) -> Bool {
    let scalars = segment.unicodeScalars
    guard (1...maxSegmentLength).contains(scalars.count) else {
      return false
    }
    var onlyDots = true
    for scalar in scalars {
      switch scalar.value {
      case 0x30...0x39, 0x41...0x5A, 0x61...0x7A, 0x5F, 0x2D:
        onlyDots = false
      case 0x2E:
        break
      default:
        return false
      }
    }
    return !onlyDots
  }

  /// "granted", "denied" or "undetermined", as the app's `NotificationPermissionStatus`.
  private static func status(_ authorization: UNAuthorizationStatus) -> String {
    switch authorization {
    case .authorized, .provisional, .ephemeral:
      return "granted"
    case .notDetermined:
      return "undetermined"
    case .denied:
      return "denied"
    @unknown default:
      return "denied"
    }
  }

  /// Whether iOS lets Vade notify. Never prompts.
  func permission(_ completion: @escaping (String) -> Void) {
    installDelegate()
    center.getNotificationSettings { settings in
      completion(Self.status(settings.authorizationStatus))
    }
  }

  /// Shows the system prompt the first time; afterwards iOS answers at once with the earlier choice.
  /// Banners only: no sound and no badge.
  func requestPermission(_ completion: @escaping (String) -> Void) {
    installDelegate()
    center.requestAuthorization(options: [.alert]) { _, _ in
      self.center.getNotificationSettings { settings in
        completion(Self.status(settings.authorizationStatus))
      }
    }
  }

  /// Posts a notification now (a `nil` trigger). A request with the same identifier replaces the
  /// earlier one, so posting one crossing twice shows a single notification. `path` (the alert's
  /// screen) goes in `userInfo` for a tap to open.
  func post(id: String, title: String, body: String, path: String?, _ completion: @escaping (Bool) -> Void) {
    installDelegate()
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    if let path, !path.isEmpty {
      content.userInfo = [Self.pathKey: path]
    }
    let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
    center.add(request) { error in
      completion(error == nil)
    }
  }

  // MARK: - UNUserNotificationCenterDelegate

  /// Vade posts only while it runs, so show its notifications as banners in the foreground too.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list])
  }

  /// A tapped notification opens Vade (iOS does that) and, when it carries a valid path, that alert's
  /// screen, once: iOS delivers each response once, and the store hands each path out once.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    defer { completionHandler() }
    guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
      let path = Self.alertPath(response.notification.request.content.userInfo[Self.pathKey])
    else {
      return
    }
    if VadeStore.shared.openNotificationPath(path) {
      NotificationCenter.default.post(name: Self.didTapAlert, object: nil)
    }
  }
}
