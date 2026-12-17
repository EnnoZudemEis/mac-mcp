import Foundation
import Security

/// Optionaler HTTP-Zugang (Streamable HTTP) für Clients ohne stdio: ein dauerhafter Server-Prozess der App,
/// nur auf 127.0.0.1, nur mit Token. Das Token liegt im Schlüsselbund, nicht in Dateien.
final class HttpHost {
  private var process: Process?
  var onLog: ((String) -> Void)?

  var isRunning: Bool { process?.isRunning ?? false }
  var url: String { "http://127.0.0.1:\(Settings.httpPort)/mcp" }

  func start() {
    guard Settings.httpEnabled, !isRunning else { return }
    let proc = Process()
    proc.executableURL = Paths.node
    proc.arguments = [Paths.serverScript.path]
    var env = ProcessInfo.processInfo.environment
    env["MAC_MCP_HELPER"] = Paths.helper.path
    env["MAC_MCP_JXA_DIR"] = Paths.serverDir.appendingPathComponent("jxa").path
    env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
    for (k, v) in Settings.serverEnvironment() { env[k] = v }
    env["MAC_MCP_HTTP_PORT"] = String(Settings.httpPort)
    env["MAC_MCP_HTTP_TOKEN"] = HttpToken.current()
    proc.environment = env
    let err = Pipe()
    proc.standardError = err
    proc.standardOutput = FileHandle.nullDevice
    err.fileHandleForReading.readabilityHandler = { [weak self] h in
      let d = h.availableData
      if !d.isEmpty, let s = String(data: d, encoding: .utf8) { self?.onLog?("HTTP: " + s.trimmingCharacters(in: .whitespacesAndNewlines)) }
    }
    do {
      try proc.run()
      process = proc
    } catch {
      onLog?("HTTP-Zugang konnte nicht starten: \(error.localizedDescription)")
    }
  }

  func stop() {
    process?.terminate()
    process = nil
  }

  /// Nach geänderten Einstellungen neu starten (Bereiche, Schreibrechte …).
  func restart() {
    stop()
    start()
  }
}

/// Token für den HTTP-Zugang im Schlüsselbund (Konto „http-token“).
enum HttpToken {
  private static let service = "io.github.ennozudemeis.macmcp.http"
  private static let account = "http-token"

  static func current() -> String {
    if let t = read() { return t }
    let t = generate()
    save(t)
    return t
  }

  static func renew() -> String {
    let t = generate()
    save(t)
    return t
  }

  private static func generate() -> String {
    var bytes = [UInt8](repeating: 0, count: 32)
    _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
    return bytes.map { String(format: "%02x", $0) }.joined()
  }

  private static func read() -> String? {
    let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                            kSecAttrAccount as String: account, kSecReturnData as String: true]
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
    return String(data: d, encoding: .utf8)
  }

  private static func save(_ token: String) {
    let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                               kSecAttrAccount as String: account]
    SecItemDelete(base as CFDictionary)
    var add = base
    add[kSecValueData as String] = Data(token.utf8)
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(add as CFDictionary, nil)
  }
}
