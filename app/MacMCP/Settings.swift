import Foundation

/// Nutzer-Einstellungen, die an den Server weitergegeben werden.
enum Settings {
  private static let d = UserDefaults.standard

  static var readOnly: Bool {
    get { d.bool(forKey: "readOnly") }
    set { d.set(newValue, forKey: "readOnly") }
  }

  static var onboardingDone: Bool {
    get { d.bool(forKey: "onboardingDone") }
    set { d.set(newValue, forKey: "onboardingDone") }
  }

  /// Umgebungsvariablen für neue Serverprozesse (gilt ab der nächsten Client-Verbindung).
  static func serverEnvironment() -> [String: String] {
    var env: [String: String] = [:]
    if readOnly { env["MAC_MCP_READONLY"] = "1" }
    return env
  }
}
