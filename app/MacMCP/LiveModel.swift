import AppKit
import SwiftUI

/// Ein Ereignis mit Ankunftszeit in der App (für Animationen) und vorab gelesenem Zeitstempel.
struct LiveEvent: Identifiable {
  let id = UUID()
  let event: ToolEvent
  let date: Date
  /// Wann die App das Ereignis empfangen hat (bei geladenem Verlauf: .distantPast, also ohne Animation).
  let arrived: Date
}

/// Gemeinsame Datenquelle aller Live-Fenster. Die Ansichten zeichnen über TimelineView ohnehin jedes Bild neu
/// und lesen hier direkt; deshalb wird nicht pro Ereignis veröffentlicht (das würde alle Fenster neu aufbauen).
@MainActor
final class LiveFeed: ObservableObject {
  static let shared = LiveFeed()

  private(set) var events: [LiveEvent] = []
  private(set) var lastArrival: Date = .distantPast
  /// Ändert sich bei neuen Clients oder Bereichen; die Ansichten bauen dann ihr Layout neu.
  @Published private(set) var layoutVersion = 0
  /// Wechselt nur beim Übergang Leerlauf ↔ Aktivität (steuert die Bildrate).
  @Published private(set) var active = false
  private var idleTimer: Timer?

  private(set) var clients: [String] = []
  private(set) var modules: [String] = LiveStyle.coreModules
  private(set) var externals: [String] = []
  private(set) var tools: [String: String] = [:]   // Tool → Bereich

  func load(_ history: [ToolEvent]) {
    events = history.suffix(EventServer.memoryLimit).map { LiveEvent(event: $0, date: $0.date, arrived: .distantPast) }
    for e in events { learn(e.event) }
    layoutVersion += 1
  }

  func append(_ ev: ToolEvent) {
    let now = Date()
    events.append(LiveEvent(event: ev, date: ev.date, arrived: now))
    if events.count > EventServer.memoryLimit { events.removeFirst(events.count - EventServer.memoryLimit) }
    lastArrival = now
    if learn(ev) { layoutVersion += 1 }
    if !active { active = true }
    idleTimer?.invalidate()
    idleTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: false) { [weak self] _ in
      Task { @MainActor in self?.active = false }
    }
  }

  /// Nur für `--render-live`: Ereignis mit vorgegebenem Alter einspielen.
  func inject(_ ev: ToolEvent, age: TimeInterval) {
    events.append(LiveEvent(event: ev, date: Date().addingTimeInterval(-age), arrived: Date().addingTimeInterval(-age)))
    learn(ev)
    lastArrival = Date()
  }

  /// Merkt sich Clients, Bereiche, externe Dienste und Tools. true = Layout hat sich geändert.
  @discardableResult
  private func learn(_ ev: ToolEvent) -> Bool {
    var changed = false
    if !clients.contains(ev.client) { clients.append(ev.client); changed = true }
    if !modules.contains(ev.module) { modules.append(ev.module); changed = true }
    if let x = ev.ext, !externals.contains(x) { externals.append(x); changed = true }
    if tools[ev.tool] == nil { tools[ev.tool] = ev.module; changed = true }
    return changed
  }

  /// Ereignisse, die in den letzten `seconds` angekommen sind (für Kometen, Kapsel, Synapsen).
  func recent(_ seconds: TimeInterval, now: Date = Date()) -> ArraySlice<LiveEvent> {
    let since = now.addingTimeInterval(-seconds)
    guard let first = events.lastIndex(where: { $0.arrived < since }) else { return events[...] }
    return events[(first + 1)...]
  }

  /// Ereignisse eines Kalendertags (heute aus dem Speicher).
  func today() -> [LiveEvent] {
    let start = Calendar.current.startOfDay(for: Date())
    return events.filter { $0.date >= start }
  }

}

/// Farben, Bereiche und Bildrate der Live-Ansichten (abgestimmt mit dem HTML-Prototyp).
enum LiveStyle {
  static let read = Color(red: 0.31, green: 0.89, blue: 1.0)        // #4fe3ff
  static let write = Color(red: 1.0, green: 0.71, blue: 0.28)       // #ffb547
  static let destructive = Color(red: 1.0, green: 0.36, blue: 0.78) // #ff5cc8
  static let untrusted = Color(red: 0.42, green: 1.0, blue: 0.62)
  static let danger = Color(red: 1.0, green: 0.27, blue: 0.27)
  static let background = Color(red: 0.02, green: 0.03, blue: 0.07)

  static let coreModules = ["mail", "calendar", "reminders", "notes", "contacts", "files", "messages",
                            "photos", "office", "safari", "voice", "screen", "search", "system"]

  static func color(_ kind: String) -> Color {
    switch kind {
    case "read": return read
    case "write": return write
    default: return destructive
    }
  }

  static func symbol(_ module: String) -> String {
    switch module {
    case "mail", "thunderbird", "microsoft", "google", "outlook": return "envelope.fill"
    case "calendar": return "calendar"
    case "reminders", "todoist", "things", "omnifocus": return "checklist"
    case "notes", "notion": return "note.text"
    case "obsidian": return "diamond.fill"
    case "bear": return "pawprint.fill"
    case "ai": return "sparkles"
    case "cockpit": return "stopwatch"
    case "contacts": return "person.crop.circle.fill"
    case "files": return "folder.fill"
    case "messages", "slack": return "message.fill"
    case "photos": return "photo.fill"
    case "office": return "doc.richtext.fill"
    case "safari", "chrome", "firefox": return "safari.fill"
    case "voice": return "waveform"
    case "screen": return "macwindow"
    case "search": return "sparkle.magnifyingglass"
    case "maps": return "map.fill"
    case "weather": return "cloud.sun.fill"
    case "brief": return "sun.horizon.fill"
    default: return "gearshape.fill"
    }
  }

  /// Bildrate: Leerlauf 15 fps, bei Aktivität so schnell wie der Bildschirm (60/120 Hz), im Stromsparmodus höchstens 30.
  static func frameInterval(active: Bool) -> Double {
    if ProcessInfo.processInfo.isLowPowerModeEnabled { return active ? 1.0 / 30 : 1.0 / 8 }
    return active ? 1.0 / 120 : 1.0 / 15
  }

  /// Weicher Verlauf 0…1.
  static func ease(_ t: Double) -> Double { t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2 }

  /// Größe eines Kometen nach Datenmenge.
  static func size(bytes: Int) -> CGFloat { CGFloat(2.5 + min(6, log10(Double(max(bytes, 10))) * 1.3)) }
}

/// Zustand, den jede Ansicht zusätzlich braucht (Not-Aus, Pause, offene Bestätigung). Von AppState abgeleitet.
struct LiveStatus {
  var readOnly: Bool
  var paused: Bool
  var pending: PendingConfirmation?

  @MainActor static var current: LiveStatus {
    let s = AppState.shared
    return LiveStatus(readOnly: s.readOnly, paused: s.isPaused, pending: s.pendingConfirmation)
  }
}

/// Pro Fenster: ist es sichtbar (nicht verdeckt, Bildschirm an)? Steuert, ob überhaupt gezeichnet wird.
@MainActor
final class LiveVisibility: ObservableObject {
  @Published var visible = true
  /// Notch-Kapsel: Höhe der Notch des Bildschirms (0 ohne Notch).
  @Published var notchHeight: CGFloat = 0
}

/// Zeitleiste, die bei verdecktem Fenster anhält und im Leerlauf gedrosselt läuft.
struct LiveTimeline<Content: View>: View {
  @EnvironmentObject var visibility: LiveVisibility
  @EnvironmentObject var state: AppState
  @ObservedObject private var feed = LiveFeed.shared
  @ViewBuilder let content: (Date) -> Content

  var body: some View {
    let active = feed.active || state.pendingConfirmation != nil
    TimelineView(.animation(minimumInterval: LiveStyle.frameInterval(active: active), paused: !visibility.visible)) { ctx in
      content(ctx.date)
    }
  }
}
