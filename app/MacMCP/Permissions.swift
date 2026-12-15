import AppKit
import Contacts
import CoreServices
import EventKit
import Foundation

enum PermissionState: Equatable {
  case granted, denied, notDetermined, unknown(String)

  var label: String {
    switch self {
    case .granted: return "Erlaubt"
    case .denied: return "Abgelehnt"
    case .notDetermined: return "Noch nicht gefragt"
    case .unknown(let s): return s
    }
  }
}

struct PermissionItem: Identifiable {
  enum Kind { case reminders, calendar, contacts, automation(bundleID: String), fullDisk }
  let id: String
  let title: String
  let detail: String
  let kind: Kind
  var state: PermissionState = .unknown("…")

  /// Bereich in den Systemeinstellungen.
  var settingsURL: URL {
    let anchor: String
    switch kind {
    case .reminders: anchor = "Privacy_Reminders"
    case .calendar: anchor = "Privacy_Calendars"
    case .contacts: anchor = "Privacy_Contacts"
    case .automation: anchor = "Privacy_Automation"
    case .fullDisk: anchor = "Privacy_AllFiles"
    }
    return URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)")!
  }
}

/// Prüft und erfragt die macOS-Freigaben im Namen der App.
@MainActor
final class Permissions: ObservableObject {
  @Published var items: [PermissionItem] = [
    .init(id: "reminders", title: "Erinnerungen", detail: "Erinnerungen lesen und anlegen", kind: .reminders),
    .init(id: "calendar", title: "Kalender", detail: "Termine lesen und anlegen", kind: .calendar),
    .init(id: "contacts", title: "Kontakte", detail: "Kontakte suchen und anlegen", kind: .contacts),
    .init(id: "mail", title: "Mail", detail: "Apple Mail steuern (Automation)", kind: .automation(bundleID: "com.apple.mail")),
    .init(id: "notes", title: "Notizen", detail: "Notizen steuern (Automation)", kind: .automation(bundleID: "com.apple.Notes")),
    .init(id: "addressbook", title: "Kontakte-App", detail: "Kontakte-App steuern (Automation)", kind: .automation(bundleID: "com.apple.AddressBook")),
    .init(id: "music", title: "Musik", detail: "Musik steuern (optional)", kind: .automation(bundleID: "com.apple.Music")),
  ]

  private let store = EKEventStore()

  var allRequiredGranted: Bool {
    items.filter { $0.id != "music" }.allSatisfy { $0.state == .granted }
  }

  func refresh() {
    for i in items.indices { items[i].state = currentState(items[i].kind) }
  }

  func request(_ item: PermissionItem) async {
    switch item.kind {
    case .reminders:
      if EKEventStore.authorizationStatus(for: .reminder) == .notDetermined {
        _ = try? await store.requestFullAccessToReminders()
      } else { NSWorkspace.shared.open(item.settingsURL) }
    case .calendar:
      if EKEventStore.authorizationStatus(for: .event) == .notDetermined {
        _ = try? await store.requestFullAccessToEvents()
      } else { NSWorkspace.shared.open(item.settingsURL) }
    case .contacts:
      if CNContactStore.authorizationStatus(for: .contacts) == .notDetermined {
        _ = try? await CNContactStore().requestAccess(for: .contacts)
      } else { NSWorkspace.shared.open(item.settingsURL) }
    case .automation(let bundleID):
      if currentState(item.kind) == .denied {
        NSWorkspace.shared.open(item.settingsURL)
      } else {
        await askAutomation(bundleID)
      }
    case .fullDisk:
      NSWorkspace.shared.open(item.settingsURL)
    }
    refresh()
  }

  func requestAllMissing() async {
    for item in items where item.state != .granted && item.id != "music" {
      await request(item)
    }
  }

  // MARK: - Status

  private func currentState(_ kind: PermissionItem.Kind) -> PermissionState {
    switch kind {
    case .reminders: return ekState(.reminder)
    case .calendar: return ekState(.event)
    case .contacts:
      switch CNContactStore.authorizationStatus(for: .contacts) {
      case .authorized: return .granted
      case .notDetermined: return .notDetermined
      case .denied, .restricted: return .denied
      default: return .granted  // .limited
      }
    case .automation(let bundleID):
      return automationState(bundleID, ask: false)
    case .fullDisk:
      let probe = Paths.home.appendingPathComponent("Library/Messages/chat.db").path
      return FileManager.default.isReadableFile(atPath: probe) ? .granted : .notDetermined
    }
  }

  private func ekState(_ type: EKEntityType) -> PermissionState {
    switch EKEventStore.authorizationStatus(for: type) {
    case .fullAccess: return .granted
    case .notDetermined: return .notDetermined
    case .writeOnly: return .unknown("Nur Schreiben – bitte „Voller Zugriff“")
    default: return .denied
    }
  }

  private func automationState(_ bundleID: String, ask: Bool) -> PermissionState {
    let target = NSAppleEventDescriptor(bundleIdentifier: bundleID)
    guard let desc = target.aeDesc else { return .unknown("?") }
    let status = AEDeterminePermissionToAutomateTarget(desc, typeWildCard, typeWildCard, ask)
    switch status {
    case noErr: return .granted
    case OSStatus(errAEEventNotPermitted): return .denied
    case OSStatus(errAEEventWouldRequireUserConsent): return .notDetermined
    case OSStatus(procNotFound): return .unknown("App läuft nicht – wird beim Erlauben gestartet")
    default: return .unknown("Status \(status)")
    }
  }

  /// Für die Abfrage muss die Ziel-App laufen. Sie wird unsichtbar gestartet, dann fragt macOS den Nutzer.
  private func askAutomation(_ bundleID: String) async {
    if NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).isEmpty,
       let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) {
      let cfg = NSWorkspace.OpenConfiguration()
      cfg.activates = false
      cfg.hides = true
      _ = try? await NSWorkspace.shared.openApplication(at: url, configuration: cfg)
      try? await Task.sleep(nanoseconds: 1_500_000_000)
    }
    // Die Abfrage blockiert, bis der Nutzer antwortet → nicht auf dem Main-Thread.
    let id = bundleID
    _ = await Task.detached { () -> OSStatus in
      let target = NSAppleEventDescriptor(bundleIdentifier: id)
      guard let desc = target.aeDesc else { return -1 }
      return AEDeterminePermissionToAutomateTarget(desc, typeWildCard, typeWildCard, true)
    }.value
  }
}
