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
    "brief": L("Überblick"), "mail": L("Mail"), "messages": L("iMessage"), "reminders": L("Erinnerungen"), "notes": L("Notizen"),
    "calendar": L("Kalender"), "contacts": L("Kontakte"), "files": L("Dateien"), "office": L("Office"), "photos": L("Fotos"),
    "safari": L("Safari"), "chrome": L("Chrome"), "firefox": L("Firefox"), "thunderbird": L("Thunderbird"), "maps": L("Karten"),
    "screen": L("Bildschirm"), "search": L("Suche"), "system": L("System"), "voice": L("Sprachmemos"), "weather": L("Wetter"),
    "microsoft": L("Microsoft 365"), "google": L("Google"), "slack": L("Slack"), "todoist": L("Todoist"), "notion": L("Notion"), "obsidian": L("Obsidian"), "things": L("Things"), "omnifocus": L("OmniFocus"), "bear": L("Bear"), "outlook": L("Outlook"), "ai": L("Apple Intelligence"), "cockpit": L("Cockpit"),
  ]

  static func module(_ id: String) -> String { modules[id] ?? id }

  static func sentence(_ ev: ToolEvent) -> String {
    let area = module(ev.module)
    var s: String
    switch ev.kind {
    case "read": s = L("liest aus \(area)")
    case "write": s = L("ändert in \(area)")
    default: s = L("sendet, löscht oder führt aus in \(area)")
    }
    if let n = ev.items { s += n == 1 ? L(", 1 Eintrag") : L(", \(n) Einträge") }
    if let ext = ev.ext { s += L(" · über \(ext)") }
    return s
  }

  static func status(_ ev: ToolEvent) -> (String, Color)? {
    switch ev.status {
    case "ok": return nil
    case "preview": return (L("Testlauf"), .secondary)
    case "denied": return (L("abgelehnt"), .orange)
    case "timeout": return (L("ohne Antwort abgelehnt"), .orange)
    case "paused": return (L("pausiert"), .orange)
    default:
      switch ev.error {
      case "permission": return (L("Freigabe fehlt"), .red)
      case "ratelimit": return (L("Limit erreicht"), .orange)
      case "unavailable": return (L("App nicht erreichbar"), .orange)
      case "private": return (L("privat ausgeschlossen"), .purple)
      default: return (L("Fehler"), .red)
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
          ForEach(clients, id: \.self) { Text($0 == "Alle" ? L("Alle") : $0).tag($0) }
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
