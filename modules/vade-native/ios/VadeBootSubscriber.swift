// Starts Vade's native store as early as the app delegate allows, so the startup state is in memory
// and the market download is under way before JavaScript runs. Also takes what the scene delegate
// learns at launch (a cold-start URL, the window's safe-area insets) and hands it to the store,
// where JavaScript reads it synchronously, and sets the notification center's delegate so a tapped
// alert notification that launches the app opens its screen.

import Darwin
import UIKit
import ExpoModulesCore

public class VadeBootSubscriber: ExpoAppDelegateSubscriber {
  /// Whether the process start time has been recorded: the first milestone records it.
  private static var processStartRecorded = false

  /**
   Called when the `AppDelegate` is created, at the start of `main` and before
   `didFinishLaunching` (where React Native starts loading the bundle): the earliest point that is
   still ordinary app code.
   */
  public func appDelegateWillBeginInitialization() {
    Self.boot(milestone: "appDelegateInitMs")
  }

  /**
   Records when UIKit starts finishing the launch (before state restoration and
   `didFinishLaunching`). Returns `true`: Expo combines every subscriber's answer, and `false` would
   tell iOS the app can't open the URL or activity it was launched with.
   */
  public func application(
    _ application: UIApplication,
    willFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    Self.boot(milestone: "willFinishLaunchingMs")
    return true
  }

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Normally a no-op by now; it boots the store if the app delegate didn't announce itself.
    Self.boot(milestone: "didFinishLaunchingMs")
    // iOS hands a notification tap that launched the app to the delegate set by the end of this call.
    // Only sets the delegate: no permission request, no reads.
    VadeNotifications.shared.installDelegate()
    return true
  }

  /**
   A URL the app was opened with, which Expo's scene delegate forwards here. The store keeps it for
   JavaScript to read at startup. Returns `false`, so React Native's linking manager is still told
   about the URL and a link that arrives while the app runs reaches JavaScript as an event.
   */
  public func application(
    _ app: UIApplication,
    open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    VadeStore.shared.setPendingInitialURL(url.absoluteString)
    return false
  }

  public func applicationWillTerminate(_ application: UIApplication) {
    VadeStore.shared.flushPendingWrites()
  }

  /**
   The URL that cold-started the app, from the scene delegate before React Native starts. The React
   host may already be running by then, so its launch options can't carry the URL.
   */
  @objc public static func recordPendingInitialURL(_ url: URL) {
    VadeStore.shared.setPendingInitialURL(url.absoluteString)
  }

  /// The window's safe-area insets, in points, once the scene delegate has put it on screen.
  @objc public static func recordInitialSafeAreaInsets(top: Double, right: Double, bottom: Double, left: Double) {
    VadeStore.shared.setInitialSafeAreaInsets(top: top, right: right, bottom: bottom, left: left)
  }

  private static func boot(milestone: String) {
    let store = VadeStore.shared
    store.recordTiming(milestone, ms: Date().timeIntervalSince1970 * 1000)
    if !processStartRecorded {
      processStartRecorded = true
      if let processStart = processStartMs() {
        store.recordTiming("processStartMs", ms: processStart)
      }
    }
    store.warmBoot()
  }

  /// When the kernel started this process, in milliseconds since 1970 (`kp_proc.p_starttime`).
  static func processStartMs() -> Double? {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    let status = sysctl(&mib, u_int(mib.count), &info, &size, nil, 0)
    guard status == 0 else {
      return nil
    }
    let start = info.kp_proc.p_un.__p_starttime
    let ms = Double(start.tv_sec) * 1000 + Double(start.tv_usec) / 1000
    return ms > 0 ? ms : nil
  }
}
