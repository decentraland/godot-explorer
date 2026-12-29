import DeviceCheck
import Security
import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  /// The scene's window: React Native's LogBox gives the key window back through `delegate.window`.
  var window: UIWindow?

  var reactNativeDelegate: ReactNativeDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
#if DCL_WITH_GODOT
    // The process's one core, before React Native and before any engine.
    if let arg = ProcessInfo.processInfo.arguments.first(where: { $0.hasPrefix("--gp-thermal=") }),
       let id = UUID(uuidString: String(arg.dropFirst("--gp-thermal=".count))) {
      let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
      let file = dir.appendingPathComponent("gp-thermal-\(id.uuidString).txt")
      try? IosDevice().readings().thermalState.write(to: file, atomically: true, encoding: .utf8)
    }
    CoreHost.start()
#endif
    // Menus are portrait until RN locks a scene to landscape (Android: the manifest).
    Orientation.setOrientation(.portrait)
    // UI images: decoded ones capped in memory (RCTImageLoader already decodes at the view's size
    // and loads 4 at a time), downloads kept on disk across launches as their HTTP headers allow.
    RCTSetImageCacheLimits(4 * 1024 * 1024, 48 * 1024 * 1024)
    URLCache.shared = URLCache(
      memoryCapacity: 4 * 1024 * 1024, diskCapacity: 100 * 1024 * 1024, directory: nil)
    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    return true
  }

  func application(
    _ application: UIApplication,
    supportedInterfaceOrientationsFor window: UIWindow?
  ) -> UIInterfaceOrientationMask {
    Orientation.getOrientation()
  }
}

/// Owns the window (UIScene lifecycle: iOS 27 stops at launch an app built with its SDK without it)
/// and receives the links the app delegate got before.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else { return }
    let app = UIApplication.shared.delegate as! AppDelegate

    // A link that cold-starts the app arrives here, but `Linking.getInitialURL()` reads it from
    // the launch options, so they are rebuilt from it.
    var launchOptions: [UIApplication.LaunchOptionsKey: Any] = [:]
    if let url = connectionOptions.urlContexts.first?.url {
      launchOptions[.url] = url
    }
    if let activity = connectionOptions.userActivities.first(where: {
      $0.activityType == NSUserActivityTypeBrowsingWeb
    }) {
      launchOptions[.userActivityDictionary] = [
        UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity,
      ]
    }

    // The root view controller stacks the React Native view over Godot's.
    let reactView = app.reactNativeFactory!.rootViewFactory.view(
      withModuleName: "DclRn",
      initialProperties: nil,
      launchOptions: launchOptions
    )
    let window = UIWindow(windowScene: windowScene)
    window.rootViewController = DclGodotHost.rootViewController(withReactView: reactView)
    window.makeKeyAndVisible()
    self.window = window
    app.window = window
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    for context in URLContexts {
      RCTLinkingManager.application(UIApplication.shared, open: context.url, options: [:])
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    RCTLinkingManager.application(
      UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }
}

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}

#if DCL_WITH_GODOT
/// What the core asks of the host: the engine view when it needs the engine, and the surface order
/// while the avatar preview shows.
final class HostEvents: HostListener {
  func engineRequired() {
    DispatchQueue.main.async { DclGodotHost.startEngine() }
  }

  func avatarPreviewMode(on: Bool) {
    DispatchQueue.main.async { DclGodotHost.setGodotOnTop(on) }
  }
}

/// The OS half of iOS attestation (App Attest); the core owns the session, the cache and the
/// retries. Key ids and attestation objects travel as base64url, as the GDScript service had them.
final class AppAttestAttestation: AttestationService {
  func isSupported() -> Bool {
    DCAppAttestService.shared.isSupported
  }

  func playIntegrityToken(requestHashB64url: String) async throws -> String {
    throw AttestationFailure.Failed(reason: "Play Integrity is Android only")
  }

  func iosGenerateKey() async throws -> String {
    do {
      return Self.base64url(fromBase64: try await DCAppAttestService.shared.generateKey())
    } catch {
      throw AttestationFailure.Failed(reason: error.localizedDescription)
    }
  }

  func iosAttestKey(keyId: String, clientDataHash: Data) async throws -> String {
    do {
      let object = try await DCAppAttestService.shared.attestKey(
        Self.base64(fromBase64url: keyId), clientDataHash: clientDataHash)
      return Self.base64url(fromBase64: object.base64EncodedString())
    } catch {
      throw AttestationFailure.Failed(reason: error.localizedDescription)
    }
  }

  private static func base64url(fromBase64 value: String) -> String {
    value.replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  private static func base64(fromBase64url value: String) -> String {
    let standard = value.replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    return standard + String(repeating: "=", count: (4 - standard.count % 4) % 4)
  }
}

/// Creates the core through the uniffi Swift bindings of the same library the engine is linked
/// into (D-6). The data dir is Godot's `user://` on iOS (D-19).
enum CoreHost {
  private static let listener = HostEvents()

  static func start() {
    let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
    install(
      dataDir: documents.path,
      platform: .ios,
      deviceAnchor: deviceAnchor(),
      appVersion: version
    )
    _ = try? addHostListener(listener: listener)
    try? installAttestation(service: AppAttestAttestation())
    installDeviceService(service: IosDevice())
    installVideoBackend(backend: AVVideoBackend())
  }

  /// The Keychain UUID that survives reinstalls (the guest wallet derives from it): the same item
  /// 1.x used, created on first use.
  private static func deviceAnchor() -> String {
    let service = "xyz.decentraland.guest-anchor"
    let account = "device-id"
    let read: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var result: CFTypeRef?
    if SecItemCopyMatching(read as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data, let uuid = String(data: data, encoding: .utf8), !uuid.isEmpty
    {
      return uuid
    }
    let uuid = UUID().uuidString
    let add: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecValueData as String: Data(uuid.utf8),
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
    ]
    SecItemDelete(
      [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrAccount as String: account,
      ] as CFDictionary)
    SecItemAdd(add as CFDictionary, nil)
    return uuid
  }
}
#endif
