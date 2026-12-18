import AppKit
import Contacts
import CoreGraphics
import CoreServices
import EventKit
import Speech
import Foundation
import Photos

enum PermissionState: Equatable {
  case granted, denied, notDetermined, unknown(String)

  var label: String {
    switch self {
    case .granted: return L("Erlaubt")
    case .denied: return L("Abgelehnt")
    case .notDetermined: return L("Noch nicht gefragt")
    case .unknown(let s): return s
    }
  }
}

struct PermissionItem: Identifiable {
  enum Kind { case reminders, calendar, contacts, photos, speech, accessibility, automation(bundleID: String), fullDisk, screenRecording }
  let id: String
  let title: String
  let detail: String
  let kind: Kind
  /// Optional: nur für einzelne Funktionen nötig (iMessage, Screenshots, Musik).
  var optional = false
  var state: PermissionState = .unknown("…")

  /// Bereich in den Systemeinstellungen.
  var settingsURL: URL {
    let anchor: String
    switch kind {
    case .reminders: anchor = "Privacy_Reminders"
    case .calendar: anchor = "Privacy_Calendars"
    case .contacts: anchor = "Privacy_Contacts"
    case .photos: anchor = "Privacy_Photos"
    case .speech: anchor = "Privacy_SpeechRecognition"
    case .accessibility: anchor = "Privacy_Accessibility"
    case .automation: anchor = "Privacy_Automation"
    case .fullDisk: anchor = "Privacy_AllFiles"
    case .screenRecording: anchor = "Privacy_ScreenCapture"
    }
    return URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)")!
  }
}

/// Prüft und erfragt die macOS-Freigaben im Namen der App.
@MainActor
final class Permissions: ObservableObject {
  @Published var items: [PermissionItem] = [
    .init(id: "reminders", title: L("Erinnerungen"), detail: L("Erinnerungen lesen und anlegen"), kind: .reminders),
    .init(id: "calendar", title: L("Kalender"), detail: L("Termine lesen und anlegen"), kind: .calendar),
    .init(id: "contacts", title: L("Kontakte"), detail: L("Kontakte suchen und anlegen"), kind: .contacts),
    .init(id: "mail", title: L("Mail"), detail: L("Apple Mail steuern (Automation)"), kind: .automation(bundleID: "com.apple.mail")),
    .init(id: "notes", title: L("Notizen"), detail: L("Notizen steuern (Automation)"), kind: .automation(bundleID: "com.apple.Notes")),
    .init(id: "addressbook", title: L("Kontakte-App"), detail: L("Kontakte-App steuern (Automation)"), kind: .automation(bundleID: "com.apple.AddressBook")),
    .init(id: "fulldisk", title: L("Festplattenvollzugriff"), detail: L("iMessage/SMS, Safari-Verlauf, Sprachmemos lesen"), kind: .fullDisk, optional: true),
    .init(id: "messages", title: L("Nachrichten"), detail: L("iMessage senden (Automation)"), kind: .automation(bundleID: "com.apple.MobileSMS"), optional: true),
    .init(id: "photos", title: L("Fotos"), detail: L("Fotos suchen und anzeigen"), kind: .photos, optional: true),
    .init(id: "speech", title: L("Spracherkennung"), detail: L("Sprachmemos und Audio in Text umwandeln"), kind: .speech, optional: true),
    .init(id: "accessibility", title: L("Bedienungshilfen"), detail: L("Fenster nach vorne holen und anordnen"), kind: .accessibility, optional: true),
    .init(id: "screen", title: L("Bildschirmaufnahme"), detail: L("Screenshots und Fenstertitel"), kind: .screenRecording, optional: true),
    .init(id: "chrome", title: L("Chrome"), detail: L("Offene Tabs lesen (Automation)"), kind: .automation(bundleID: "com.google.Chrome"), optional: true),
    .init(id: "safari", title: L("Safari"), detail: L("Offene Tabs lesen (Automation)"), kind: .automation(bundleID: "com.apple.Safari"), optional: true),
    .init(id: "music", title: L("Musik"), detail: L("Musik steuern"), kind: .automation(bundleID: "com.apple.Music"), optional: true),
  ]

  var required: [PermissionItem] { items.filter { !$0.optional } }
  var optionalItems: [PermissionItem] { items.filter { $0.optional } }

  private let store = EKEventStore()

  var allRequiredGranted: Bool {
    required.allSatisfy { $0.state == .granted }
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
    case .photos:
      if PHPhotoLibrary.authorizationStatus(for: .readWrite) == .notDetermined {
        _ = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
      } else { NSWorkspace.shared.open(item.settingsURL) }
    case .accessibility:
      // Zeigt den Systemhinweis und trägt Mac MCP in die Liste ein; einschalten muss der Nutzer selbst.
      let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
      if !AXIsProcessTrustedWithOptions(opts) { NSWorkspace.shared.open(item.settingsURL) }
    case .speech:
      if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
          SFSpeechRecognizer.requestAuthorization { _ in c.resume() }
        }
      } else { NSWorkspace.shared.open(item.settingsURL) }
    case .automation(let bundleID):
      if currentState(item.kind) == .denied {
        NSWorkspace.shared.open(item.settingsURL)
      } else {
        await askAutomation(bundleID)
      }
    case .fullDisk:
      NSWorkspace.shared.open(item.settingsURL)
    case .screenRecording:
      // Fragt einmal per Systemdialog; danach nur noch über die Systemeinstellungen änderbar.
      if !CGRequestScreenCaptureAccess() { NSWorkspace.shared.open(item.settingsURL) }
    }
    refresh()
  }

  func requestAllMissing() async {
    for item in required where item.state != .granted {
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
    case .photos:
      switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
      case .authorized: return .granted
      case .limited: return .unknown(L("Nur ausgewählte Fotos"))
      case .notDetermined: return .notDetermined
      default: return .denied
      }
    case .accessibility:
      return AXIsProcessTrusted() ? .granted : .notDetermined
    case .speech:
      switch SFSpeechRecognizer.authorizationStatus() {
      case .authorized: return .granted
      case .notDetermined: return .notDetermined
      default: return .denied
      }
    case .automation(let bundleID):
      return automationState(bundleID, ask: false)
    case .fullDisk:
      // Ohne Freigabe schlägt schon das Öffnen der geschützten Datei fehl.
      let probe = Paths.home.appendingPathComponent("Library/Messages/chat.db").path
      if let h = FileHandle(forReadingAtPath: probe) { try? h.close(); return .granted }
      return .notDetermined
    case .screenRecording:
      return CGPreflightScreenCaptureAccess() ? .granted : .notDetermined
    }
  }

  private func ekState(_ type: EKEntityType) -> PermissionState {
    switch EKEventStore.authorizationStatus(for: type) {
    case .fullAccess: return .granted
    case .notDetermined: return .notDetermined
    case .writeOnly: return .unknown(L("Nur Schreiben – bitte „Voller Zugriff“"))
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
    case OSStatus(procNotFound): return .unknown(L("App läuft nicht – wird beim Erlauben gestartet"))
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
