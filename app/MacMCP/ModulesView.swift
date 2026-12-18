import SwiftUI

/// Tool-Profil: welche Bereiche der Server überhaupt anbietet (MAC_MCP_MODULES). Weniger Bereiche = weniger Tools im Kontext.
struct ModulesView: View {
  @EnvironmentObject var state: AppState

  /// Server-Module mit Beschriftung. "system" (Datum, Diagnose, Rückgängig, Änderungsprotokoll) ist immer geladen.
  static let modules: [(id: String, label: String)] = [
    ("brief", "Tagesüberblick"),
    ("mail", "Mail"),
    ("thunderbird", "Thunderbird"),
    ("messages", "Nachrichten (iMessage)"),
    ("calendar", "Kalender"),
    ("reminders", "Erinnerungen"),
    ("notes", "Notizen"),
    ("contacts", "Kontakte"),
    ("files", "Dateien"),
    ("office", "Word, Excel, PowerPoint, iWork"),
    ("photos", "Fotos"),
    ("safari", "Safari"),
    ("chrome", "Chrome, Edge, Brave, Vivaldi, Arc"),
    ("firefox", "Firefox"),
    ("maps", "Karten (fragt Apple-Server ab)"),
    ("voice", "Sprachmemos und Transkription"),
    ("screen", "Bildschirmfotos und Fenster"),
    ("search", "Semantische Suche (lokaler Index)"),
    ("weather", "Wetter (Open-Meteo, Internet; standardmäßig aus)"),
    ("todoist", "Todoist (nur mit Token)"),
    ("notion", "Notion (nur mit Token)"),
  ]

  /// Nur auf ausdrücklichen Wunsch: fragen Dienste außerhalb von Apple an.
  static let defaultOff: Set<String> = ["weather"]
  static var defaultOn: Set<String> { Set(modules.map(\.id)).subtracting(defaultOff) }

  static let presets: [(label: String, modules: [String]?)] = [
    ("Alle", nil),
    ("Büro", ["brief", "mail", "calendar", "reminders", "notes", "contacts", "files", "office"]),
    ("Kommunikation", ["brief", "mail", "messages", "calendar", "contacts"]),
    ("Minimal", ["brief", "mail", "calendar", "reminders"]),
  ]

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text("Profil:")
        ForEach(Self.presets, id: \.label) { p in
          Button(p.label) { state.setEnabledModules(p.modules.map(Set.init)) }
            .buttonStyle(.bordered)
            .tint(isCurrent(p.modules) ? .accentColor : nil)
        }
      }
      if let costs = ToolCosts.shared {
        let total = activeModules.compactMap { costs.modules[$0]?.tokens }.reduce(0, +)
        let tools = activeModules.compactMap { costs.modules[$0]?.tools }.reduce(0, +)
        Text("Aktuell \(tools) Tools, ≈ \(ToolCosts.format(total)) Token Kontext pro Gespräch")
          .font(.callout.weight(.medium))
          .foregroundStyle(total > 20_000 ? .orange : .primary)
      }
      ForEach(Self.modules, id: \.id) { m in
        Toggle(isOn: Binding(
          get: { state.enabledModules?.contains(m.id) ?? !Self.defaultOff.contains(m.id) },
          set: { on in
            var set = state.enabledModules ?? Self.defaultOn
            if on { set.insert(m.id) } else { set.remove(m.id) }
            state.setEnabledModules(set == Self.defaultOn ? nil : set)
          })) {
          HStack {
            Text(m.label)
            Spacer()
            if let c = ToolCosts.shared?.modules[m.id] {
              Text("\(c.tools) · ≈ \(ToolCosts.format(c.tokens))")
                .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                .help("\(c.tools) Tools, etwa \(c.tokens) Token Tool-Beschreibungen")
            }
          }
        }
      }
      Text("System (Datum, Diagnose, Rückgängig, Kurzbefehle, Musik) ist immer geladen. Weniger Bereiche heißt weniger Tools im Kontext von Claude. Gilt für neue Verbindungen, also nach einem Neustart des Clients.")
        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
  }

  /// Bereiche, die eine neue Verbindung tatsächlich lädt (inkl. System und verbundener Cloud-Dienste).
  private var activeModules: [String] {
    var set = state.enabledModules ?? Self.defaultOn
    set.insert("system")
    for t in CloudToken.allCases where t.value == nil { set.remove(t.rawValue) }
    for id in OAuthStore.connected where state.enabledModules?.contains(id) ?? true { set.insert(id) }
    return Array(set)
  }

  private func isCurrent(_ modules: [String]?) -> Bool {
    modules.map(Set.init) == state.enabledModules
  }
}

/// Kontextkosten der Tool-Definitionen je Bereich (build/server/tool-costs.json, beim Bündeln gemessen).
struct ToolCosts: Decodable {
  struct Cost: Decodable { let tools: Int; let chars: Int; let tokens: Int }
  let modules: [String: Cost]

  static let shared: ToolCosts? = {
    let url = Paths.serverDir.appendingPathComponent("tool-costs.json")
    guard let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(ToolCosts.self, from: data)
  }()

  static func format(_ tokens: Int) -> String {
    guard tokens >= 1000 else { return "\(tokens)" }
    return String(format: "%.1f", Double(tokens) / 1000).replacingOccurrences(of: ".", with: ",") + " Tsd."
  }
}
