import UIKit
import Capacitor
import UserNotifications

final class BrewPosPushCenter {
    static let shared = BrewPosPushCenter()
    static let tokenUpdatedNotification = Notification.Name("BrewPosPushTokenUpdated")
    static let errorUpdatedNotification = Notification.Name("BrewPosPushErrorUpdated")
    static let openRequestedNotification = Notification.Name("BrewPosPushOpenRequested")

    private let lock = NSLock()
    private var deviceToken: String?
    private var lastError: String?
    private var pendingTarget: String?

    var apnsEnvironment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }

    var bundleId: String {
        Bundle.main.bundleIdentifier ?? "com.gianghuy.brewpos.admin"
    }

    private init() {}

    func updateToken(_ token: String) {
        lock.lock()
        deviceToken = token
        lastError = nil
        lock.unlock()
        NotificationCenter.default.post(name: Self.tokenUpdatedNotification, object: nil)
    }

    func updateError(_ message: String) {
        lock.lock()
        lastError = message
        lock.unlock()
        NotificationCenter.default.post(name: Self.errorUpdatedNotification, object: nil)
    }

    func setPendingTarget(_ target: String) {
        lock.lock()
        pendingTarget = target
        lock.unlock()
        NotificationCenter.default.post(name: Self.openRequestedNotification, object: nil)
    }

    func consumePendingTarget() -> String? {
        lock.lock()
        defer { lock.unlock() }
        let target = pendingTarget
        pendingTarget = nil
        return target
    }

    func snapshot() -> (token: String?, error: String?, environment: String, bundleId: String) {
        lock.lock()
        defer { lock.unlock() }
        return (deviceToken, lastError, apnsEnvironment, bundleId)
    }
}

class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.getNotificationSettings { settings in
            if settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional {
                DispatchQueue.main.async {
                    application.registerForRemoteNotifications()
                }
            }
        }
        return true
    }

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        let hexToken = deviceToken.map { String(format: "%02x", $0) }.joined()
        BrewPosPushCenter.shared.updateToken(hexToken)
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        BrewPosPushCenter.shared.updateError(error.localizedDescription)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound, .badge])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if let brewpos = response.notification.request.content.userInfo["brewpos"] as? [String: Any],
           let target = brewpos["target"] as? String,
           target == "shifts" || target == "inventory" {
            BrewPosPushCenter.shared.setPendingTarget(target)
        }
        completionHandler()
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }
}
