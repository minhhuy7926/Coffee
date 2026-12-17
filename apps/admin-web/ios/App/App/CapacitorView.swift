import SwiftUI
import Capacitor
import UserNotifications
import WebKit

private final class BrewPosNotifyHandler: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?
    private var observers: [NSObjectProtocol] = []

    override init() {
        super.init()
        let center = NotificationCenter.default
        observers.append(
            center.addObserver(
                forName: BrewPosPushCenter.tokenUpdatedNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                self?.emitCachedPushToken()
            }
        )
        observers.append(
            center.addObserver(
                forName: BrewPosPushCenter.errorUpdatedNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                self?.emitCachedPushError()
            }
        )
        observers.append(
            center.addObserver(
                forName: BrewPosPushCenter.openRequestedNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                self?.emitPendingOpenTarget()
            }
        )
    }

    deinit {
        for observer in observers {
            NotificationCenter.default.removeObserver(observer)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String else {
            return
        }

        let center = UNUserNotificationCenter.current()
        switch action {
        case "requestPermission":
            center.requestAuthorization(options: [.alert, .sound, .badge]) { [weak self] granted, _ in
                if granted {
                    DispatchQueue.main.async {
                        UIApplication.shared.registerForRemoteNotifications()
                    }
                }
                self?.emitPermission(granted ? "granted" : "denied")
            }
        case "checkPermission":
            center.getNotificationSettings { [weak self] settings in
                let status: String
                switch settings.authorizationStatus {
                case .authorized, .provisional, .ephemeral:
                    status = "granted"
                    DispatchQueue.main.async {
                        UIApplication.shared.registerForRemoteNotifications()
                    }
                case .denied:
                    status = "denied"
                case .notDetermined:
                    status = "default"
                @unknown default:
                    status = "default"
                }
                self?.emitPermission(status)
                self?.replayCachedPushState()
            }
        case "notify":
            let rawId = (body["id"] as? String) ?? UUID().uuidString
            let id = String(rawId.prefix(96))
            let title = (body["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "BrewPOS"
            let messageText = (body["body"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let badgeCount = body["badge"] as? Int

            let content = UNMutableNotificationContent()
            content.title = title
            content.body = messageText
            content.sound = .default
            if let badgeCount {
                let normalized = max(0, badgeCount)
                content.badge = NSNumber(value: normalized)
                if #available(iOS 16.0, *) {
                    center.setBadgeCount(normalized, withCompletionHandler: nil)
                }
            }

            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 0.1, repeats: false)
            let request = UNNotificationRequest(identifier: "brewpos-\(id)", content: content, trigger: trigger)
            center.add(request, withCompletionHandler: nil)
        case "badge":
            let count = max(0, (body["count"] as? Int) ?? 0)
            if #available(iOS 16.0, *) {
                center.setBadgeCount(count, withCompletionHandler: nil)
            }
        default:
            break
        }
    }

    private func emitPermission(_ status: String) {
        let safe = status == "granted" || status == "denied" ? status : "default"
        emitEvent("brewpos:notify-permission", payload: ["status": safe])
    }

    private func replayCachedPushState() {
        emitCachedPushToken()
        emitCachedPushError()
        emitPendingOpenTarget()
    }

    private func emitCachedPushToken() {
        let snapshot = BrewPosPushCenter.shared.snapshot()
        guard let token = snapshot.token else { return }
        emitEvent(
            "brewpos:push-token",
            payload: [
                "token": token,
                "environment": snapshot.environment,
                "bundleId": snapshot.bundleId,
            ]
        )
    }

    private func emitCachedPushError() {
        let snapshot = BrewPosPushCenter.shared.snapshot()
        guard snapshot.token == nil, let message = snapshot.error else { return }
        emitEvent("brewpos:push-error", payload: ["message": message])
    }

    private func emitPendingOpenTarget() {
        guard let target = BrewPosPushCenter.shared.consumePendingTarget() else { return }
        emitEvent("brewpos:push-open", payload: ["target": target])
    }

    private func emitEvent(_ name: String, payload: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let jsonString = String(data: data, encoding: .utf8) else {
            return
        }
        DispatchQueue.main.async { [weak self] in
            let script = "window.dispatchEvent(new CustomEvent('\(name)',{detail:\(jsonString)}));"
            self?.webView?.evaluateJavaScript(script, completionHandler: nil)
        }
    }
}

final class BrewPosBridgeViewController: CAPBridgeViewController {
    private let notifyHandler = BrewPosNotifyHandler()

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        guard let webView else { return }
        notifyHandler.webView = webView
        let controller = webView.configuration.userContentController
        controller.removeScriptMessageHandler(forName: "brewposNotify")
        controller.add(notifyHandler, name: "brewposNotify")
    }
}

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        BrewPosBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
