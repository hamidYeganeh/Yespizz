import UIKit
import Capacitor
import WebKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        let controller = CAPBridgeViewController()
        window?.rootViewController = controller
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        controller.loadViewIfNeeded()
        for context in connectionOptions.urlContexts {
            if openPaymentReturn(context.url) { break }
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
        for context in URLContexts {
            if openPaymentReturn(context.url) { break }
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    private func openPaymentReturn(_ link: URL) -> Bool {
        guard link.scheme == Bundle.main.bundleIdentifier, link.host == "payment", link.path == "/return",
              let query = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems,
              let reference = query.first(where: { $0.name == "reference" })?.value,
              reference.range(of: #"^FIT[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$"#, options: [.regularExpression, .caseInsensitive]) != nil,
              let controller = window?.rootViewController as? CAPBridgeViewController,
              let server = controller.bridge?.config.serverURL, server.scheme == "https",
              let webView = controller.webView,
              var destination = URLComponents(url: server, resolvingAgainstBaseURL: false) else { return false }
        switch query.first(where: { $0.name == "outcome" })?.value {
        case "return":
            destination.path = "/orders/" + reference
            destination.queryItems = [URLQueryItem(name: "payment", value: "return")]
        case "cancelled":
            destination.path = "/payment"
            destination.queryItems = [
                URLQueryItem(name: "resume", value: reference),
                URLQueryItem(name: "payment", value: "cancelled"),
            ]
        default:
            return false
        }
        destination.fragment = nil
        guard let url = destination.url else { return false }
        webView.load(URLRequest(url: url))
        return true
    }
}
