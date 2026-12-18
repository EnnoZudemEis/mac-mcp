import Foundation
// Prüft das Eintragen in Client-Konfigurationen gegen Dateien in einem Temp-Ordner (scripts/check-client-setup.sh).
let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let cmd = "/Applications/MacMCP.app/Contents/MacOS/mac-mcp-bridge"
var fails = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "✓ \(what)" : "✗ \(what)"); if !ok { fails += 1 } }

// JSON mcpServers: bestehende Einträge bleiben
let cursor = dir.appendingPathComponent("cursor/mcp.json")
try! FileManager.default.createDirectory(at: cursor.deletingLastPathComponent(), withIntermediateDirectories: true)
try! #"{"mcpServers":{"other":{"command":"x"}},"foo":1}"#.write(to: cursor, atomically: true, encoding: .utf8)
try! ClientSetup.writeEntry(file: cursor, format: .mcpServers, command: cmd)
check(ClientSetup.isConfigured(file: cursor, format: .mcpServers, command: cmd), "Cursor eingetragen")
let cj = try! JSONSerialization.jsonObject(with: Data(contentsOf: cursor)) as! [String: Any]
check((cj["mcpServers"] as! [String: Any])["other"] != nil && cj["foo"] as? Int == 1, "Cursor: fremde Einträge erhalten")
try! ClientSetup.removeEntry(file: cursor, format: .mcpServers)
check(!ClientSetup.isConfigured(file: cursor, format: .mcpServers, command: cmd), "Cursor ausgetragen")

// VS Code: servers + type stdio, Datei neu
let vs = dir.appendingPathComponent("Code/User/mcp.json")
try! ClientSetup.writeEntry(file: vs, format: .vscode, command: cmd)
let vj = try! JSONSerialization.jsonObject(with: Data(contentsOf: vs)) as! [String: Any]
let ve = (vj["servers"] as! [String: Any])["mac-mcp"] as! [String: Any]
check(ve["type"] as? String == "stdio" && ve["command"] as? String == cmd, "VS Code: servers/type stdio")

// Zed: Kommentare → nicht anfassen
let zed = dir.appendingPathComponent("zed/settings.json")
try! FileManager.default.createDirectory(at: zed.deletingLastPathComponent(), withIntermediateDirectories: true)
let zedText = "// Zed settings\n{\n  \"theme\": \"One Dark\",\n}\n"
try! zedText.write(to: zed, atomically: true, encoding: .utf8)
do { try ClientSetup.writeEntry(file: zed, format: .zed, command: cmd); check(false, "Zed mit Kommentaren abgelehnt") }
catch { check(true, "Zed mit Kommentaren abgelehnt: \(error.localizedDescription.prefix(60))…") }
check((try! String(contentsOf: zed, encoding: .utf8)) == zedText, "Zed-Datei unverändert")
try! #"{"theme":"One Dark"}"#.write(to: zed, atomically: true, encoding: .utf8)
try! ClientSetup.writeEntry(file: zed, format: .zed, command: cmd)
check(ClientSetup.isConfigured(file: zed, format: .zed, command: cmd), "Zed (reines JSON) eingetragen")

// Codex TOML: anderer Inhalt bleibt Zeichen für Zeichen, Wiederholung ersetzt statt verdoppelt
let codex = dir.appendingPathComponent("codex/config.toml")
try! FileManager.default.createDirectory(at: codex.deletingLastPathComponent(), withIntermediateDirectories: true)
let before = "model = \"gpt-5\"\n\n[mcp_servers.other]\ncommand = \"npx\"\nargs = [\"-y\", \"x\"]\n\n[mcp_servers.mac-mcp]\ncommand = \"/alt/pfad\"\nargs = []\n\n[mcp_servers.mac-mcp.env]\nA = \"1\"\n\n[profiles.fast]\nmodel = \"o4\"\n"
try! before.write(to: codex, atomically: true, encoding: .utf8)
try! ClientSetup.writeEntry(file: codex, format: .codexToml, command: cmd)
try! ClientSetup.writeEntry(file: codex, format: .codexToml, command: cmd)
let after = try! String(contentsOf: codex, encoding: .utf8)
check(ClientSetup.isConfigured(file: codex, format: .codexToml, command: cmd), "Codex eingetragen")
check(after.components(separatedBy: "[mcp_servers.mac-mcp]").count == 2 && !after.contains("/alt/pfad") && !after.contains("mac-mcp.env"), "Codex: genau ein Eintrag, alter ersetzt")
check(after.contains("[mcp_servers.other]\ncommand = \"npx\"") && after.contains("[profiles.fast]\nmodel = \"o4\""), "Codex: andere Abschnitte erhalten")
try! ClientSetup.removeEntry(file: codex, format: .codexToml)
let removed = try! String(contentsOf: codex, encoding: .utf8)
check(!removed.contains("mac-mcp") && removed.contains("[profiles.fast]"), "Codex ausgetragen")
check(try! FileManager.default.contentsOfDirectory(atPath: codex.deletingLastPathComponent().path).contains { $0.contains("macmcp-backup") }, "Codex: Sicherung angelegt")
exit(fails == 0 ? 0 : 1)
