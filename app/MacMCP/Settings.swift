import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Nutzer-Einstellungen, die an den Server weitergegeben werden.
enum Settings {
  private static let d = UserDefaults.standard

  static var readOnly: Bool {
    get { d.bool(forKey: "readOnly") }
    set { d.set(newValue, forKey: "readOnly") }
  }

  /// Darf der Server Mail, Notizen und Kontakte für lesende Anfragen selbst starten? Standard: ja.
  static var autoLaunch: Bool {
    get { d.object(forKey: "autoLaunch") as? Bool ?? true }
    set { d.set(newValue, forKey: "autoLaunch") }
  }

  /// Vor Senden, Löschen, Überschreiben und Ausführen im Dialog nachfragen. Standard: ja.
  static var confirmDestructive: Bool {
    get { d.object(forKey: "confirmDestructive") as? Bool ?? true }
    set { d.set(newValue, forKey: "confirmDestructive") }
  }

  /// Tools, für die „Immer erlauben“ gewählt wurde.
  static var alwaysAllowed: [String] {
    get { d.stringArray(forKey: "alwaysAllowed") ?? [] }
    set { d.set(newValue, forKey: "alwaysAllowed") }
  }

  /// Bereiche, in denen nur gelesen werden darf (Server-Modulnamen wie "mail", "files").
  static var readOnlyModules: [String] {
    get { d.stringArray(forKey: "readOnlyModules") ?? [] }
    set { d.set(newValue, forKey: "readOnlyModules") }
  }

  /// Geladene Bereiche (Tool-Profil). nil = alle. "system" wird immer ergänzt.
  static var enabledModules: [String]? {
    get { d.stringArray(forKey: "enabledModules") }
    set { if let v = newValue { d.set(v, forKey: "enabledModules") } else { d.removeObject(forKey: "enabledModules") } }
  }

  /// Kalender, in denen Mac MCP schreiben darf (IDs). nil = alle.
  static var writeCalendars: [String]? {
    get { d.stringArray(forKey: "writeCalendars") }
    set { if let v = newValue { d.set(v, forKey: "writeCalendars") } else { d.removeObject(forKey: "writeCalendars") } }
  }

  /// Erinnerungslisten, in denen Mac MCP schreiben darf (IDs). nil = alle.
  static var writeReminderLists: [String]? {
    get { d.stringArray(forKey: "writeReminderLists") }
    set { if let v = newValue { d.set(v, forKey: "writeReminderLists") } else { d.removeObject(forKey: "writeReminderLists") } }
  }

  /// HTTP-Zugang (Streamable HTTP auf 127.0.0.1) für Clients ohne stdio. Standard: aus.
  static var httpEnabled: Bool {
    get { d.bool(forKey: "httpEnabled") }
    set { d.set(newValue, forKey: "httpEnabled") }
  }

  static var httpPort: Int {
    get { let p = d.integer(forKey: "httpPort"); return p > 1024 ? p : 47300 }
    set { d.set(newValue, forKey: "httpPort") }
  }

  /// Aktivitätsprotokoll: jeder Tool-Aufruf als Metadaten (ohne Inhalte), Grundlage der Live-Ansicht. Standard: an.
  static var activityLog: Bool {
    get { d.object(forKey: "activityLog") as? Bool ?? true }
    set { d.set(newValue, forKey: "activityLog") }
  }

  /// Pause: bis zu diesem Zeitpunkt lehnt der Server jeden Aufruf ab.
  static var pausedUntil: Date? {
    get { d.object(forKey: "pausedUntil") as? Date }
    set { if let v = newValue { d.set(v, forKey: "pausedUntil") } else { d.removeObject(forKey: "pausedUntil") } }
  }

  /// Privatmodus: Einträge, die Claude nie zu sehen bekommt.
  static var privacy: PrivacyExclusions {
    get { (d.data(forKey: "privacy")).flatMap { try? JSONDecoder().decode(PrivacyExclusions.self, from: $0) } ?? PrivacyExclusions() }
    set { d.set(try? JSONEncoder().encode(newValue), forKey: "privacy") }
  }

  /// Globale Tastenkürzel (⌥⌘M Aktivität, ⌃⌥⌘M Not-Aus). Standard: an.
  static var hotKeys: Bool {
    get { d.object(forKey: "hotKeys") as? Bool ?? true }
    set { d.set(newValue, forKey: "hotKeys") }
  }

  static var onboardingDone: Bool {
    get { d.bool(forKey: "onboardingDone") }
    set { d.set(newValue, forKey: "onboardingDone") }
  }

  /// Umgebungsvariablen für neue Serverprozesse (gilt ab der nächsten Client-Verbindung).
  static func serverEnvironment() -> [String: String] {
    var env: [String: String] = [:]
    if readOnly { env["MAC_MCP_READONLY"] = "1" }
    if !autoLaunch { env["MAC_MCP_AUTOLAUNCH"] = "0" }
    if let mods = enabledModules { env["MAC_MCP_MODULES"] = (Set(mods).union(["system"])).sorted().joined(separator: ",") }
    if !readOnlyModules.isEmpty { env["MAC_MCP_READONLY_MODULES"] = readOnlyModules.joined(separator: ",") }
    // Leere Auswahl = kein Kalender freigegeben; "none" passt auf keine ID.
    if let ids = writeCalendars { env["MAC_MCP_WRITE_CALENDARS"] = ids.isEmpty ? "none" : ids.joined(separator: ",") }
    if let ids = writeReminderLists { env["MAC_MCP_WRITE_REMINDER_LISTS"] = ids.isEmpty ? "none" : ids.joined(separator: ",") }
    for t in CloudToken.allCases { if let v = t.value { env[t.envKey] = v } }
    // Dienste mit Browser-Anmeldung: welche verbunden sind und wo der Server Tokens holt.
    env["MAC_MCP_TOKEN_SOCKET"] = Paths.tokenSocket.path
    let connected = OAuthStore.connected
    if !connected.isEmpty { env["MAC_MCP_CONNECTED"] = connected.joined(separator: ",") }
    // Der Socket wird immer übergeben; ob gefragt wird, entscheidet die App pro Anfrage (Schalter wirkt sofort).
    env["MAC_MCP_CONFIRM_SOCKET"] = Paths.confirmSocket.path
    if activityLog { env["MAC_MCP_EVENTS_SOCKET"] = Paths.eventsSocket.path }
    env["MAC_MCP_POLICY_FILE"] = Paths.policyFile.path
    if AppleIntelligenceCheck.available { env["MAC_MCP_AI"] = "1" }
    return env
  }
}

/// Ausschlüsse des Privatmodus (gleiche Schlüssel wie src/lib/policy.ts).
struct PrivacyExclusions: Codable, Equatable {
  var mailFolders: [String] = []
  var noteFolders: [String] = []
  var paths: [String] = []
  var contacts: [String] = []

  enum CodingKeys: String, CodingKey {
    case mailFolders = "mail_folders", noteFolders = "note_folders", paths, contacts
  }

  var isEmpty: Bool { mailFolders.isEmpty && noteFolders.isEmpty && paths.isEmpty && contacts.isEmpty }
}

/// Schreibt die Richtlinie für den Server (nur für den Nutzer lesbar). Wirkt sofort, ohne Neustart der Clients.
enum PolicyFile {
  static func write(pausedUntil: Date?, privacy: PrivacyExclusions) {
    var obj: [String: Any] = [:]
    if let until = pausedUntil, until > Date() {
      obj["paused_until"] = ISO8601DateFormatter().string(from: until)
    }
    if !privacy.isEmpty, let data = try? JSONEncoder().encode(privacy),
       let ex = try? JSONSerialization.jsonObject(with: data) {
      obj["exclude"] = ex
    }
    do {
      try Paths.ensurePrivateDir(Paths.supportDir)
      let data = try JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
      let tmp = Paths.policyFile.appendingPathExtension("tmp")
      FileManager.default.createFile(atPath: tmp.path, contents: data, attributes: [.posixPermissions: 0o600])
      // rename(2) ersetzt atomar, der Server liest nie eine halbe Datei.
      if rename(tmp.path, Paths.policyFile.path) != 0 { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
    } catch {
      NSLog("Richtlinie nicht geschrieben: \(error.localizedDescription)")
    }
  }
}

/// Ist Apple Intelligence (Foundation Models) auf diesem Mac nutzbar? Dann bietet der Server die ai_*-Tools an.
enum AppleIntelligenceCheck {
  static var available: Bool {
    #if canImport(FoundationModels)
    if #available(macOS 26.0, *) {
      if case .available = SystemLanguageModel.default.availability { return true }
    }
    #endif
    return false
  }
}
