import EventKit
import SwiftUI

/// Schreibrechte pro Bereich und für Kalender/Erinnerungslisten.
/// Gesperrte Bereiche bieten nur lesende Tools an; die Kalender- und Listenauswahl prüft der Helfer beim Schreiben.
struct WriteAccessView: View {
  @EnvironmentObject var state: AppState
  @State private var calendars: [CalendarChoice] = []
  @State private var lists: [CalendarChoice] = []

  static var modules: [(id: String, label: String)] {
    baseModules + (Cockpit.installed ? [("cockpit", L("Cockpit: Zeiten starten und stoppen, Projekte anlegen"))] : [])
  }

  private static let baseModules: [(id: String, label: String)] = [
    ("mail", L("Mail: Entwürfe, senden, verschieben, löschen")),
    ("messages", L("Nachrichten senden")),
    ("calendar", L("Kalender")),
    ("reminders", L("Erinnerungen")),
    ("notes", L("Notizen")),
    ("obsidian", L("Obsidian: Notizen anlegen und ergänzen")),
    ("things", L("Things 3: Aufgaben anlegen, ändern, löschen")),
    ("omnifocus", L("OmniFocus: Aufgaben anlegen, ändern, löschen")),
    ("bear", L("Bear: Notizen anlegen und ergänzen")),
    ("outlook", L("Outlook: Entwürfe öffnen")),
    ("contacts", L("Kontakte")),
    ("files", L("Dateien")),
    ("office", L("Word und Excel erstellen")),
    ("photos", L("Fotos exportieren")),
    ("system", L("Zwischenablage, Lautstärke, Kurzbefehle, Musik")),
  ]

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if state.readOnly {
        Text("„Nur lesen“ ist eingeschaltet: Alle Bereiche sind gesperrt.")
          .font(.callout).foregroundStyle(.secondary)
      }
      ForEach(Self.modules, id: \.id) { m in
        Toggle(m.label, isOn: Binding(
          get: { !state.readOnlyModules.contains(m.id) },
          set: { state.setModuleWritable(m.id, $0) }))
          .disabled(state.readOnly)
        if m.id == "calendar" && !state.readOnly && !state.readOnlyModules.contains("calendar") {
          CalendarScope(title: "Kalender", choices: calendars, selection: state.writeCalendars) {
            state.setWriteCalendars($0)
          }
        }
        if m.id == "reminders" && !state.readOnly && !state.readOnlyModules.contains("reminders") {
          CalendarScope(title: "Listen", choices: lists, selection: state.writeReminderLists) {
            state.setWriteReminderLists($0)
          }
        }
      }
      Text("Ausgeschaltete Bereiche kann Claude weiterhin lesen. Änderungen gelten für neue Verbindungen, also nach einem Neustart des Clients.")
        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
    .onAppear {
      calendars = CalendarChoice.load(.event)
      lists = CalendarChoice.load(.reminder)
    }
  }
}

struct CalendarChoice: Identifiable {
  let id: String
  let title: String
  let account: String

  static func load(_ type: EKEntityType) -> [CalendarChoice] {
    let status = EKEventStore.authorizationStatus(for: type)
    guard status == .fullAccess else { return [] }
    return EKEventStore().calendars(for: type)
      .filter(\.allowsContentModifications)
      .map { CalendarChoice(id: $0.calendarIdentifier, title: $0.title, account: $0.source.title) }
      .sorted { ($0.account, $0.title) < ($1.account, $1.title) }
  }
}

/// „Alle“ oder eine Auswahl einzelner Kalender bzw. Listen.
struct CalendarScope: View {
  let title: String
  let choices: [CalendarChoice]
  let selection: Set<String>?
  let onChange: (Set<String>?) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Picker("", selection: Binding(
        get: { selection == nil },
        set: { all in onChange(all ? nil : Set(choices.map(\.id))) })) {
        Text("Alle \(title)").tag(true)
        Text("Nur ausgewählte \(title)").tag(false)
      }
      .pickerStyle(.radioGroup).labelsHidden()
      if let sel = selection {
        if choices.isEmpty {
          Text("Keine \(title) gefunden (Freigabe fehlt?).").font(.caption).foregroundStyle(.secondary)
        }
        ForEach(choices) { c in
          Toggle(isOn: Binding(
            get: { sel.contains(c.id) },
            set: { on in onChange(on ? sel.union([c.id]) : sel.subtracting([c.id])) })) {
            Text(c.title) + Text("  \(c.account)").foregroundColor(.secondary)
          }
          .padding(.leading, 18)
        }
      }
    }
    .padding(.leading, 20)
  }
}
