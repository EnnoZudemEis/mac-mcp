import AppKit
import SwiftUI

/// Schritt 3 der Einrichtung: Was funktioniert schon? Bereitschaft je Bereich und eine Beispielfrage zum Kopieren.
/// Sobald ein Client das erste Tool aufruft, zeigt die Ansicht den ersten Erfolg an.
struct ReadinessView: View {
  @EnvironmentObject var state: AppState
  @EnvironmentObject var permissions: Permissions
  @EnvironmentObject var activity: ActivityStore
  @State private var copied: String?

  struct Area: Identifiable {
    let id: String          // Server-Modul
    let title: String
    let permissions: [String]  // PermissionItem.id
    let example: String
  }

  static let areas: [Area] = [
    .init(id: "brief", title: L("Tagesüberblick"), permissions: ["calendar", "reminders", "mail"], example: L("Was steht heute an?")),
    .init(id: "mail", title: L("Mail"), permissions: ["mail"], example: L("Fasse meine ungelesenen Mails von heute zusammen.")),
    .init(id: "calendar", title: L("Kalender"), permissions: ["calendar"], example: L("Wann habe ich nächste Woche zwei Stunden am Stück frei?")),
    .init(id: "reminders", title: L("Erinnerungen"), permissions: ["reminders"], example: L("Erinnere mich morgen um 9 Uhr an den Rückruf beim Steuerbüro.")),
    .init(id: "notes", title: L("Notizen"), permissions: ["notes"], example: L("Was habe ich mir zuletzt zum Thema Urlaub notiert?")),
    .init(id: "contacts", title: L("Kontakte"), permissions: ["contacts"], example: L("Wann hat meine Schwester Geburtstag?")),
    .init(id: "files", title: L("Dateien"), permissions: [], example: L("Welche PDFs habe ich diese Woche heruntergeladen?")),
    .init(id: "messages", title: L("iMessage"), permissions: ["fulldisk"], example: L("Was wurde mir heute per iMessage geschrieben?")),
    .init(id: "photos", title: L("Fotos"), permissions: ["photos"], example: L("Zeig mir Fotos vom letzten Wochenende.")),
    .init(id: "voice", title: L("Sprachmemos"), permissions: ["fulldisk", "speech"], example: L("Schreib mein letztes Sprachmemo ab.")),
  ]

  enum Readiness { case ready, missing([String]), off }

  private func readiness(_ a: Area) -> Readiness {
    if let enabled = state.enabledModules, !enabled.contains(a.id) { return .off }
    // Nur sicher fehlende Freigaben zählen; „unbekannt“ (z. B. Mail läuft gerade nicht) gilt als bereit.
    let missing = a.permissions.filter { id in
      let st = permissions.items.first { $0.id == id }?.state
      return st == .denied || st == .notDetermined
    }
    return missing.isEmpty ? .ready : .missing(missing)
  }

  /// Erster erfolgreicher Aufruf eines Clients (nicht nur get_datetime).
  private var firstSuccess: ToolEvent? {
    activity.events.last { $0.status == "ok" && $0.tool != "get_datetime" }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let ev = firstSuccess {
        Label(L("\(ev.client) ist verbunden und hat zuletzt \(ActivityText.module(ev.module)) genutzt."), systemImage: "sparkles")
          .foregroundStyle(.green)
      } else {
        Text("Starte \(state.clients.first { $0.configured }?.name ?? "Claude") neu und probiere eine dieser Fragen:")
          .font(.callout)
      }
      ForEach(Self.areas) { a in
        HStack(alignment: .top, spacing: 8) {
          icon(readiness(a)).frame(width: 16).padding(.top, 2)
          VStack(alignment: .leading, spacing: 1) {
            HStack {
              Text(a.title)
              status(readiness(a))
            }
            Text(verbatim: "„\(a.example)“").font(.caption).foregroundStyle(.secondary)
          }
          Spacer()
          if case .missing(let ids) = readiness(a), let first = ids.first {
            Button("Erlauben") { state.fixPermission(first) }.controlSize(.small)
          } else if case .ready = readiness(a) {
            Button(copied == a.id ? "Kopiert" : "Kopieren") {
              NSPasteboard.general.clearContents()
              NSPasteboard.general.setString(a.example, forType: .string)
              copied = a.id
            }.controlSize(.small)
          }
        }
      }
    }
  }

  @ViewBuilder private func icon(_ r: Readiness) -> some View {
    switch r {
    case .ready: Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
    case .missing: Image(systemName: "exclamationmark.circle").foregroundStyle(.orange)
    case .off: Image(systemName: "minus.circle").foregroundStyle(.secondary)
    }
  }

  @ViewBuilder private func status(_ r: Readiness) -> some View {
    switch r {
    case .ready: EmptyView()
    case .missing(let ids):
      Text("Freigabe fehlt: \(ids.map { state.permissionTitle($0) }.joined(separator: ", "))")
        .font(.caption).foregroundStyle(.orange)
    case .off: Text("im Tool-Profil aus").font(.caption).foregroundStyle(.secondary)
    }
  }
}
