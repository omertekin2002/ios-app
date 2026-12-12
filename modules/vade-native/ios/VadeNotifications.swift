// Local notifications for the alerts' "Notify me" switch: the permission, an immediate post, and a
// notification center delegate that shows Vade's banners while Vade is in the foreground (where iOS
// would otherwise drop them silently, and the app is always in the foreground when it posts).
//
// Nothing here runs at launch: the delegate is set the first time JavaScript calls one of these
// functions, so the launch path (`VadeBootSubscriber`) is untouched and the app never prompts for
// permission on its own. Only `requestPermission` can show the system prompt, and the app calls it
// only when the user turns the switch on.

import Foundation
import UserNotifications

final class VadeNotifications: NSObject, UNUserNotificationCenterDelegate {
  static let shared = VadeNotifications()

  private let center = UNUserNotificationCenter.current()

  /// Makes this the notification center's delegate, unless another one is already set. The center
  /// holds its delegate weakly; `shared` keeps it alive.
  private func installDelegate() {
    DispatchQueue.main.async {
      if self.center.delegate == nil {
        self.center.delegate = self
      }
    }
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
  /// earlier one, so posting one crossing twice shows a single notification.
  func post(id: String, title: String, body: String, _ completion: @escaping (Bool) -> Void) {
    installDelegate()
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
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

  /// A tapped notification just opens the app (opening the alert's screen is a later change).
  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    completionHandler()
  }
}
