import Foundation

/// Alle Orte, die die App kennt.
enum Paths {
  static let bundleID = "io.github.ennozudemeis.macmcp"
  static let home = FileManager.default.homeDirectoryForCurrentUser

  static let supportDir = home.appendingPathComponent("Library/Application Support/MacMCP")
  static let socket = supportDir.appendingPathComponent("mcp.sock")
  static let confirmSocket = supportDir.appendingPathComponent("confirm.sock")
  static let tokenSocket = supportDir.appendingPathComponent("token.sock")
  static let eventsSocket = supportDir.appendingPathComponent("events.sock")
  /// Pause und Privatmodus; der Server liest die Datei bei jedem Aufruf.
  static let policyFile = supportDir.appendingPathComponent("policy.json")
  static let logDir = home.appendingPathComponent("Library/Logs/MacMCP")
  static let serverLog = logDir.appendingPathComponent("server.log")
  static let auditLog = logDir.appendingPathComponent("audit.log")

  static let bundle = Bundle.main.bundleURL
  static let macOSDir = bundle.appendingPathComponent("Contents/MacOS")
  static let resources = bundle.appendingPathComponent("Contents/Resources")
  static let bridge = macOSDir.appendingPathComponent("mac-mcp-bridge")
  static let helper = macOSDir.appendingPathComponent("mac-mcp-helper")
  static let node = resources.appendingPathComponent("runtime/node")
  static let serverDir = resources.appendingPathComponent("server")
  static let serverScript = serverDir.appendingPathComponent("server.mjs")

  static var version: String {
    (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "?"
  }

  /// Legt einen Ordner an, der nur für den Nutzer lesbar ist.
  static func ensurePrivateDir(_ url: URL) throws {
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true,
                                            attributes: [.posixPermissions: 0o700])
    try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
  }
}
