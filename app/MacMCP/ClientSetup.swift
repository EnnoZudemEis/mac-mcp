import Foundation

/// Trägt mac-mcp in MCP-Clients ein bzw. wieder aus.
struct MCPClient: Identifiable {
  enum Kind { case claudeCode, claudeDesktop }
  let kind: Kind
  var id: String { name }
  var name: String { kind == .claudeCode ? "Claude Code" : "Claude Desktop" }
  var installed: Bool
  var configured: Bool
  var note: String = ""
}

enum ClientSetup {
  static let serverName = "mac-mcp"
  static let claudeCodeConfig = Paths.home.appendingPathComponent(".claude.json")
  static let claudeDesktopConfig = Paths.home.appendingPathComponent("Library/Application Support/Claude/claude_desktop_config.json")

  static func detect() -> [MCPClient] {
    let fm = FileManager.default
    let codeInstalled = claudeCLI() != nil || fm.fileExists(atPath: claudeCodeConfig.path)
    let desktopInstalled = fm.fileExists(atPath: "/Applications/Claude.app")
      || fm.fileExists(atPath: claudeDesktopConfig.deletingLastPathComponent().path)
    return [
      MCPClient(kind: .claudeCode, installed: codeInstalled, configured: isConfigured(claudeCodeConfig)),
      MCPClient(kind: .claudeDesktop, installed: desktopInstalled, configured: isConfigured(claudeDesktopConfig),
                note: L("Nach dem Eintragen Claude Desktop mit ⌘Q beenden und neu öffnen.")),
    ]
  }

  /// Ist mac-mcp eingetragen und zeigt auf die Bridge dieser App?
  static func isConfigured(_ file: URL) -> Bool {
    guard let json = readJSON(file), let servers = json["mcpServers"] as? [String: Any],
          let entry = servers[serverName] as? [String: Any] else { return false }
    return (entry["command"] as? String) == Paths.bridge.path
  }

  static func install(_ kind: MCPClient.Kind) throws {
    switch kind {
    case .claudeCode:
      if let cli = claudeCLI() {
        _ = run(cli, ["mcp", "remove", "-s", "user", serverName])
        let (code, out) = run(cli, ["mcp", "add", "-s", "user", serverName, "--", Paths.bridge.path])
        if code == 0 { return }
        NSLog("claude mcp add fehlgeschlagen: \(out) – schreibe Konfiguration direkt")
      }
      try writeEntry(claudeCodeConfig, extra: ["type": "stdio"])
    case .claudeDesktop:
      try writeEntry(claudeDesktopConfig, extra: [:])
    }
  }

  static func uninstall(_ kind: MCPClient.Kind) {
    switch kind {
    case .claudeCode:
      if let cli = claudeCLI(), run(cli, ["mcp", "remove", "-s", "user", serverName]).0 == 0 { return }
      try? removeEntry(claudeCodeConfig)
    case .claudeDesktop:
      try? removeEntry(claudeDesktopConfig)
    }
  }

  // MARK: - JSON

  private static func readJSON(_ file: URL) -> [String: Any]? {
    guard let data = try? Data(contentsOf: file) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  }

  private static func writeEntry(_ file: URL, extra: [String: Any]) throws {
    var json = readJSON(file) ?? [:]
    if FileManager.default.fileExists(atPath: file.path) && readJSON(file) == nil {
      throw NSError(domain: "MacMCP", code: 3, userInfo: [NSLocalizedDescriptionKey:
        "\(file.lastPathComponent) ist kein gültiges JSON. Bitte von Hand prüfen."])
    }
    try backup(file)
    var servers = json["mcpServers"] as? [String: Any] ?? [:]
    var entry: [String: Any] = ["command": Paths.bridge.path, "args": [String]()]
    extra.forEach { entry[$0.key] = $0.value }
    servers[serverName] = entry
    json["mcpServers"] = servers
    try save(json, to: file)
  }

  private static func removeEntry(_ file: URL) throws {
    guard var json = readJSON(file), var servers = json["mcpServers"] as? [String: Any],
          servers[serverName] != nil else { return }
    try backup(file)
    servers.removeValue(forKey: serverName)
    json["mcpServers"] = servers
    try save(json, to: file)
  }

  private static func save(_ json: [String: Any], to file: URL) throws {
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    let data = try JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
    try data.write(to: file, options: .atomic)
  }

  /// Einmalige Sicherung pro Tag: datei.json.macmcp-backup-YYYYMMDD
  private static func backup(_ file: URL) throws {
    guard FileManager.default.fileExists(atPath: file.path) else { return }
    let f = DateFormatter(); f.dateFormat = "yyyyMMdd"
    let dest = file.appendingPathExtension("macmcp-backup-\(f.string(from: Date()))")
    if !FileManager.default.fileExists(atPath: dest.path) {
      try FileManager.default.copyItem(at: file, to: dest)
    }
  }

  // MARK: - Claude-CLI

  /// Sucht das `claude`-CLI über die Login-Shell des Nutzers (GUI-Apps kennen dessen PATH nicht).
  static func claudeCLI() -> String? {
    let candidates = [
      Paths.home.appendingPathComponent(".local/bin/claude").path,
      Paths.home.appendingPathComponent(".claude/local/claude").path,
      "/opt/homebrew/bin/claude", "/usr/local/bin/claude",
    ]
    if let hit = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) { return hit }
    let shell = ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh"
    let (code, out) = run(shell, ["-lc", "command -v claude"])
    let path = out.trimmingCharacters(in: .whitespacesAndNewlines)
    return code == 0 && path.hasPrefix("/") ? path : nil
  }

  @discardableResult
  static func run(_ exe: String, _ args: [String]) -> (Int32, String) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: exe)
    p.arguments = args
    let pipe = Pipe()
    p.standardOutput = pipe
    p.standardError = pipe
    do { try p.run() } catch { return (-1, error.localizedDescription) }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    p.waitUntilExit()
    return (p.terminationStatus, String(data: data, encoding: .utf8) ?? "")
  }
}
