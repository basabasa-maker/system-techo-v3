import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: "Main", sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var controller: NotebookViewController?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let controller = NotebookViewController(location: AppLocation())
        self.controller = controller
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = controller; self.window = window; window.makeKeyAndVisible()
        for context in connectionOptions.urlContexts where AppLocation.isHealthReturn(context.url) { controller.resumeFromShortcut() }
    }
    func sceneDidBecomeActive(_ scene: UIScene) { controller?.resumeFromShortcut() }
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        if URLContexts.contains(where: {AppLocation.isHealthReturn($0.url)}) { controller?.resumeFromShortcut() }
    }
}
