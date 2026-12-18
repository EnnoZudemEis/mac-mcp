import Foundation

/// Ein MCP-Client, in den sich mac-mcp eintragen lässt.
struct MCPClient: Identifiable {
  enum Kind: String, CaseIterable {
    case claudeCode, claudeDesktop, cursor, vscode, windsurf, zed, lmstudio, codex
  }

  /// Wie der Eintrag in der Konfigurationsdatei aussieht.
  enum Format {
    /// {"mcpServers": {"mac-mcp": {"command", "args"}}} (Claude, Cursor, Windsurf, LM Studio)
    case mcpServers
    /// {"servers": {"mac-mcp": {"type": "stdio", "command", "args"}}} (VS Code)
    case vscode
    /// {"context_servers": {"mac-mcp": {"command", "args", "env"}}} in settings.json (Zed, darf Kommentare enthalten)
    case zed
    /// [mcp_servers.mac-mcp] in config.toml (Codex)
    case codexToml
  }

  let kind: Kind
  var id: String { kind.rawValue }
  var installed: Bool
  var configured: Bool

  var name: String {
    switch kind {
    case .claudeCode: return "Claude Code"
    case .claudeDesktop: return "Claude Desktop"
    case .cursor: return "Cursor"
    case .vscode: return "VS Code"
    case .windsurf: return "Windsurf"
    case .zed: return "Zed"
    case .lmstudio: return "LM Studio"
    case .codex: return "Codex"
    }
  }

  var note: String {
    switch kind {
    case .claudeDesktop: return L("Nach dem Eintragen Claude Desktop mit ⌘Q beenden und neu öffnen.")
    case .cursor, .windsurf, .zed, .lmstudio: return L("\(name) neu starten bzw. die MCP-Server dort neu laden.")
    case .vscode: return L("In VS Code den Agent-Modus von Copilot öffnen; der Server erscheint unter „MCP-Server“.")
    case .codex: return L("Neue Codex-Sitzung starten; „codex mcp list“ zeigt den Eintrag.")
    case .claudeCode: return ""
    }
  }
}

enum ClientSetup {
  static let serverName = "mac-mcp"
  static let home = Paths.home

  static let claudeCodeConfig = home.appendingPathComponent(".claude.json")
  static let claudeDesktopConfig = home.appendingPathComponent("Library/Application Support/Claude/claude_desktop_config.json")

  static func format(_ kind: MCPClient.Kind) -> MCPClient.Format {
    switch kind {
    case .claudeCode, .claudeDesktop, .cursor, .windsurf, .lmstudio: return .mcpServers
    case .vscode: return .vscode
    case .zed: return .zed
    case .codex: return .codexToml
    }
  }

  static func configFile(_ kind: MCPClient.Kind) -> URL {
    switch kind {
    case .claudeCode: return claudeCodeConfig
    case .claudeDesktop: return claudeDesktopConfig
    case .cursor: return home.appendingPathComponent(".cursor/mcp.json")
    case .vscode: return home.appendingPathComponent("Library/Application Support/Code/User/mcp.json")
    case .windsurf: return home.appendingPathComponent(".codeium/windsurf/mcp_config.json")
    case .zed: return home.appendingPathComponent(".config/zed/settings.json")
    case .codex: return home.appendingPathComponent(".codex/config.toml")
    case .lmstudio:
      // Offiziell ~/.lmstudio, manche Installationen nutzen ~/.cache/lm-studio.
      let alt = home.appendingPathComponent(".cache/lm-studio")
      let main = home.appendingPathComponent(".lmstudio")
      let fm = FileManager.default
      return (!fm.fileExists(atPath: main.path) && fm.fileExists(atPath: alt.path) ? alt : main).appendingPathComponent("mcp.json")
    }
  }

  /// Programme bzw. Ordner, an denen man eine Installation erkennt.
  private static func markers(_ kind: MCPClient.Kind) -> [String] {
    switch kind {
    case .claudeCode: return [claudeCodeConfig.path]
    case .claudeDesktop: return ["/Applications/Claude.app", claudeDesktopConfig.deletingLastPathComponent().path]
    case .cursor: return ["/Applications/Cursor.app", home.appendingPathComponent(".cursor").path]
    case .vscode: return ["/Applications/Visual Studio Code.app", home.appendingPathComponent("Library/Application Support/Code/User").path]
    case .windsurf: return ["/Applications/Windsurf.app", home.appendingPathComponent(".codeium/windsurf").path]
    case .zed: return ["/Applications/Zed.app", home.appendingPathComponent(".config/zed").path]
    case .lmstudio: return ["/Applications/LM Studio.app", home.appendingPathComponent(".lmstudio").path, home.appendingPathComponent(".cache/lm-studio").path]
    case .codex: return [home.appendingPathComponent(".codex").path, "/Applications/Codex.app"]
    }
  }

  static func detect() -> [MCPClient] {
    let fm = FileManager.default
    return MCPClient.Kind.allCases.map { kind in
      var installed = markers(kind).contains { fm.fileExists(atPath: $0) }
      if kind == .claudeCode { installed = installed || claudeCLI() != nil }
      return MCPClient(kind: kind, installed: installed, configured: isConfigured(kind))
    }
  }

  static func isConfigured(_ kind: MCPClient.Kind) -> Bool {
    isConfigured(file: configFile(kind), format: format(kind), command: Paths.bridge.path)
  }

  static func install(_ kind: MCPClient.Kind) throws {
    if kind == .claudeCode, let cli = claudeCLI() {
      _ = run(cli, ["mcp", "remove", "-s", "user", serverName])
      let (code, out) = run(cli, ["mcp", "add", "-s", "user", serverName, "--", Paths.bridge.path])
      if code == 0 { return }
      NSLog("claude mcp add fehlgeschlagen: \(out) – schreibe Konfiguration direkt")
    }
    try writeEntry(file: configFile(kind), format: format(kind), command: Paths.bridge.path, claudeCode: kind == .claudeCode)
  }

  static func uninstall(_ kind: MCPClient.Kind) {
    if kind == .claudeCode, let cli = claudeCLI(), run(cli, ["mcp", "remove", "-s", "user", serverName]).0 == 0 { return }
    try? removeEntry(file: configFile(kind), format: format(kind))
  }

  /// Eintrag zum Selbst-Einfügen (für „Konfiguration kopieren“).
  static func snippet(_ kind: MCPClient.Kind) -> String {
    snippet(format: format(kind), command: Paths.bridge.path)
  }

  static func snippet(format: MCPClient.Format, command: String) -> String {
    switch format {
    case .codexToml:
      return tomlBlock(command: command)
    default:
      let key = format == .vscode ? "servers" : format == .zed ? "context_servers" : "mcpServers"
      let json: [String: Any] = [key: [serverName: entry(format: format, command: command, claudeCode: false)]]
      let data = (try? JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])) ?? Data()
      return String(data: data, encoding: .utf8) ?? ""
    }
  }

  // MARK: - Lesen und Schreiben (ohne App-Zustand, damit testbar)

  private static func entry(format: MCPClient.Format, command: String, claudeCode: Bool) -> [String: Any] {
    var e: [String: Any] = ["command": command, "args": [String]()]
    switch format {
    case .vscode: e["type"] = "stdio"
    case .zed: e["env"] = [String: String]()
    case .mcpServers: if claudeCode { e["type"] = "stdio" }
    case .codexToml: break
    }
    return e
  }

  private static func jsonKey(_ format: MCPClient.Format) -> String {
    switch format {
    case .vscode: return "servers"
    case .zed: return "context_servers"
    default: return "mcpServers"
    }
  }

  static func isConfigured(file: URL, format: MCPClient.Format, command: String) -> Bool {
    if format == .codexToml {
      guard let text = try? String(contentsOf: file, encoding: .utf8) else { return false }
      let block = tomlSection(text)
      return block.contains("command = \(tomlString(command))")
    }
    guard let json = readJSON(file), let servers = json[jsonKey(format)] as? [String: Any],
          let e = servers[serverName] as? [String: Any] else { return false }
    return (e["command"] as? String) == command
  }

  static func writeEntry(file: URL, format: MCPClient.Format, command: String, claudeCode: Bool = false) throws {
    if format == .codexToml {
      let old = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
      try backup(file)
      var text = removeTomlSection(old).trimmingCharacters(in: .whitespacesAndNewlines)
      text += (text.isEmpty ? "" : "\n\n") + tomlBlock(command: command) + "\n"
      try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
      try text.write(to: file, atomically: true, encoding: .utf8)
      return
    }
    let exists = FileManager.default.fileExists(atPath: file.path)
    var json = readJSON(file) ?? [:]
    if exists && readJSON(file) == nil && !isEmptyFile(file) {
      throw NSError(domain: "MacMCP", code: 3, userInfo: [NSLocalizedDescriptionKey: format == .zed
        ? L("\(file.lastPathComponent) enthält Kommentare oder ist kein reines JSON. Damit nichts verloren geht, bitte „Konfiguration kopieren“ nutzen und den Eintrag in Zed unter „context_servers“ selbst einfügen.")
        : L("\(file.lastPathComponent) ist kein gültiges JSON. Bitte von Hand prüfen.")])
    }
    try backup(file)
    var servers = json[jsonKey(format)] as? [String: Any] ?? [:]
    servers[serverName] = entry(format: format, command: command, claudeCode: claudeCode)
    json[jsonKey(format)] = servers
    try save(json, to: file)
  }

  static func removeEntry(file: URL, format: MCPClient.Format) throws {
    if format == .codexToml {
      guard let text = try? String(contentsOf: file, encoding: .utf8), !tomlSection(text).isEmpty else { return }
      try backup(file)
      let cleaned = removeTomlSection(text).trimmingCharacters(in: .whitespacesAndNewlines)
      try (cleaned.isEmpty ? "" : cleaned + "\n").write(to: file, atomically: true, encoding: .utf8)
      return
    }
    guard var json = readJSON(file), var servers = json[jsonKey(format)] as? [String: Any],
          servers[serverName] != nil else { return }
    try backup(file)
    servers.removeValue(forKey: serverName)
    json[jsonKey(format)] = servers
    try save(json, to: file)
  }

  private static func isEmptyFile(_ file: URL) -> Bool {
    ((try? Data(contentsOf: file)) ?? Data()).allSatisfy { $0 == 0x20 || $0 == 0x0A || $0 == 0x0D || $0 == 0x09 }
  }

  private static func readJSON(_ file: URL) -> [String: Any]? {
    guard let data = try? Data(contentsOf: file) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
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

  // MARK: - TOML (Codex): nur der eigene Abschnitt wird ersetzt, der Rest bleibt Zeichen für Zeichen erhalten.

  private static var tomlHeader: String { "[mcp_servers.\(serverName)]" }

  static func tomlString(_ s: String) -> String {
    "\"" + s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
  }

  static func tomlBlock(command: String) -> String {
    "\(tomlHeader)\ncommand = \(tomlString(command))\nargs = []"
  }

  /// Ist die Zeile ein Abschnittskopf, der zu unserem Server gehört ([mcp_servers.mac-mcp] oder [mcp_servers.mac-mcp.env])?
  private static func isOwnHeader(_ line: String) -> Bool {
    let t = line.trimmingCharacters(in: .whitespaces)
    return t == tomlHeader || t.hasPrefix("[mcp_servers.\(serverName).")
  }

  private static func isHeader(_ line: String) -> Bool { line.trimmingCharacters(in: .whitespaces).hasPrefix("[") }

  static func tomlSection(_ text: String) -> String {
    var out: [String] = []
    var inside = false
    for line in text.components(separatedBy: "\n") {
      if isHeader(line) { inside = isOwnHeader(line) }
      if inside { out.append(line) }
    }
    return out.joined(separator: "\n")
  }

  static func removeTomlSection(_ text: String) -> String {
    var out: [String] = []
    var inside = false
    for line in text.components(separatedBy: "\n") {
      if isHeader(line) { inside = isOwnHeader(line) }
      if !inside { out.append(line) }
    }
    return out.joined(separator: "\n")
  }

  // MARK: - Claude-CLI

  /// Sucht das `claude`-CLI über die Login-Shell des Nutzers (GUI-Apps kennen dessen PATH nicht).
  static func claudeCLI() -> String? {
    let candidates = [
      home.appendingPathComponent(".local/bin/claude").path,
      home.appendingPathComponent(".claude/local/claude").path,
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
