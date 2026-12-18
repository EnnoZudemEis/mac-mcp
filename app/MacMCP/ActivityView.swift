import SwiftUI

/// Letzte Ereignisse im Speicher. Eigenes Objekt, damit nicht jedes Ereignis das ganze Hauptfenster neu zeichnet.
@MainActor
final class ActivityStore: ObservableObject {
  @Published private(set) var events: [ToolEvent] = []

  func load() { events = EventServer.load(days: 1) }

  func append(_ ev: ToolEvent) {
    events.append(ev)
    if events.count > EventServer.memoryLimit { events.removeFirst(events.count - EventServer.memoryLimit) }
  }

  func clear() { events = [] }

  /// Aufrufe in den letzten 60 Sekunden.
  var perMinute: Int {
    let since = Date().addingTimeInterval(-60)
    return events.reversed().prefix { $0.date >= since }.count
  }
}

/// Lesbare Beschreibung eines Ereignisses („liest aus Mail, 20 Einträge“).
enum ActivityText {
  static let modules: [String: String] = [
    "brief": "Überblick", "mail": "Mail", "messages": "iMessage", "reminders": "Erinnerungen", "notes": "Notizen",
    "calendar": "Kalender", "contacts": "Kontakte", "files": "Dateien", "office": "Office", "photos": "Fotos",
    "safari": "Safari", "chrome": "Chrome", "firefox": "Firefox", "thunderbird": "Thunderbird", "maps": "Karten",
    "screen": "Bildschirm", "search": "Suche", "system": "System", "voice": "Sprachmemos", "weather": "Wetter",
    "microsoft": "Microsoft 365", "google": "Google", "slack": "Slack", "todoist": "Todoist", "notion": "Notion",
  ]

  static func module(_ id: String) -> String { modules[id] ?? id }

  static func sentence(_ ev: ToolEvent) -> String {
    let area = module(ev.module)
    var s: String
    switch ev.kind {
    case "read": s = "liest aus \(area)"
    case "write": s = "ändert in \(area)"
    default: s = "sendet, löscht oder führt aus in \(area)"
    }
    if let n = ev.items { s += ", \(n) \(n == 1 ? "Eintrag" : "Einträge")" }
    if let ext = ev.ext { s += " · über \(ext)" }
    return s
  }

  static func status(_ ev: ToolEvent) -> (String, Color)? {
    switch ev.status {
    case "ok": return nil
    case "preview": return ("Testlauf", .secondary)
    case "denied": return ("abgelehnt", .orange)
    case "timeout": return ("ohne Antwort abgelehnt", .orange)
    case "paused": return ("pausiert", .orange)
    default:
      switch ev.error {
      case "permission": return ("Freigabe fehlt", .red)
      case "ratelimit": return ("Limit erreicht", .orange)
      case "unavailable": return ("App nicht erreichbar", .orange)
      case "private": return ("privat ausgeschlossen", .purple)
      default: return ("Fehler", .red)
      }
    }
  }

  static func color(_ ev: ToolEvent) -> Color {
    switch ev.kind {
    case "read": return Color(red: 0.31, green: 0.89, blue: 1.0)
    case "write": return Color(red: 1.0, green: 0.71, blue: 0.28)
    default: return Color(red: 1.0, green: 0.36, blue: 0.78)
    }
  }
}

/// Aktivitätsprotokoll im Hauptfenster: jeder Aufruf, gruppiert nach Client.
struct ActivityView: View {
  @EnvironmentObject var state: AppState
  @EnvironmentObject var activity: ActivityStore
  @State private var client = "Alle"

  private static let timeFormat: DateFormatter = {
    let f = DateFormatter()
    f.dateFormat = "HH:mm:ss"
    return f
  }()

  private var clients: [String] { ["Alle"] + Array(Set(activity.events.map(\.client))).sorted() }

  private var shown: [ToolEvent] {
    let list = client == "Alle" ? activity.events : activity.events.filter { $0.client == client }
    return Array(list.suffix(300).reversed())
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if !state.activityLog {
        Text("Das Aktivitätsprotokoll ist ausgeschaltet (Einstellungen). Neue Aufrufe erscheinen hier erst, wenn es wieder an ist.")
          .foregroundStyle(.secondary)
      }
      HStack {
        Picker("Client", selection: $client) {
          ForEach(clients, id: \.self) { Text($0).tag($0) }
        }
        .fixedSize()
        Spacer()
        Text("\(activity.perMinute) / Min.").monospacedDigit().foregroundStyle(.secondary)
        Button("Leeren") { state.clearActivity() }
      }
      if shown.isEmpty {
        Text("Noch keine Aufrufe heute. Sobald Claude oder ein anderer Client ein Tool nutzt, steht es hier.")
          .foregroundStyle(.secondary)
          .padding(.vertical, 20)
      }
      LazyVStack(alignment: .leading, spacing: 6) {
        ForEach(shown) { ev in
          HStack(alignment: .top, spacing: 10) {
            Circle().fill(ev.ext != nil ? Color.primary : ActivityText.color(ev)).frame(width: 8, height: 8).padding(.top, 5)
            VStack(alignment: .leading, spacing: 2) {
              HStack(spacing: 6) {
                Text(ev.client).fontWeight(.semibold)
                Text(ActivityText.sentence(ev))
                if let (label, color) = ActivityText.status(ev) {
                  Text(label).foregroundStyle(color)
                }
                if ev.error == "permission", let id = PermissionFix.itemID(tool: ev.tool, module: ev.module),
                   state.missingPermissions.contains(id) {
                  Button("Beheben") { state.fixPermission(id) }.controlSize(.small)
                }
              }
              Text("\(Self.timeFormat.string(from: ev.date)) · \(ev.tool) · \(ev.ms) ms")
                .font(.caption.monospaced())
                .foregroundStyle(.secondary)
            }
          }
        }
      }
      Text("Gespeichert werden nur Metadaten (Tool, Client, Dauer, Anzahl), nie Inhalte. Aufbewahrung: \(EventServer.keepDays) Tage.")
        .font(.caption)
        .foregroundStyle(.secondary)
    }
    .padding(20)
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}
