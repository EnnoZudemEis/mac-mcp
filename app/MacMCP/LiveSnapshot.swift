import AppKit
import SwiftUI

/// Entwicklerhilfe: `MacMCP --render-live <ordner>` zeichnet jede Live-Ansicht mit erfundenen Beispiel-Ereignissen
/// als PNG (zum Prüfen des Aussehens ohne laufende App). Startet keinen Server, öffnet keine Sockets.
enum LiveSnapshot {
  @MainActor
  static func run(to dir: URL) {
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let feed = LiveFeed.shared
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    func ev(_ client: String, _ tool: String, _ module: String, _ kind: String, at: Date, bytes: Int = 4000,
            items: Int? = nil, ext: String? = nil, untrusted: Bool? = nil, status: String = "ok") -> ToolEvent {
      ToolEvent(v: 1, time: iso.string(from: at), session: "demo", client: client, tool: tool, module: module, kind: kind,
                status: status, ms: 120, bytes: bytes, items: items, ext: ext, untrusted: untrusted, error: nil)
    }
    // Ein erfundener Tagesverlauf (für Zeitraffer und Netz) …
    let cal = Calendar.current
    let day = cal.startOfDay(for: Date())
    let sample: [(String, String, String, String)] = [
      ("Claude Code", "list_emails", "mail", "read"), ("Claude Desktop", "daily_brief", "brief", "read"),
      ("Claude Desktop", "list_calendar_events", "calendar", "read"), ("Cursor", "file_read", "files", "read"),
      ("Claude Code", "create_reminder", "reminders", "write"), ("Claude Desktop", "search_notes", "notes", "read"),
      ("Claude Code", "send_email", "mail", "destructive"), ("Cursor", "file_write", "files", "destructive"),
      ("Claude Desktop", "maps_route", "maps", "read"), ("Claude Code", "search_contacts", "contacts", "read"),
      ("Claude Desktop", "read_messages", "messages", "read"), ("Claude Code", "semantic_search", "search", "read"),
    ]
    var rng = SplitMix(seed: 7)
    for i in 0..<180 {
      let s = sample[Int(rng.next() * Double(sample.count))]
      let t = day.addingTimeInterval(7 * 3600 + rng.next() * 14 * 3600)
      let e = ev(s.0, s.1, s.2, s.3, at: t, bytes: Int(500 + rng.next() * 40000), ext: s.2 == "maps" ? "Apple Karten" : nil,
                 untrusted: s.2 == "mail" || s.2 == "notes" ? true : nil)
      feed.inject(e, age: 3600 + Double(i))
    }
    // … und Kometen, die gerade unterwegs sind.
    let now = Date()
    feed.inject(ev("Claude Code", "list_emails", "mail", "read", at: now, bytes: 30000, items: 20, untrusted: true), age: 0.7)
    feed.inject(ev("Claude Desktop", "create_calendar_event", "calendar", "write", at: now), age: 0.5)
    feed.inject(ev("Cursor", "file_read", "files", "read", at: now, bytes: 9000), age: 1.0)
    feed.inject(ev("Claude Desktop", "maps_route", "maps", "read", at: now, ext: "Apple Karten"), age: 0.8)
    feed.inject(ev("Claude Code", "send_email", "mail", "destructive", at: now), age: 0.35)

    let state = AppState.shared
    func render<V: View>(_ name: String, _ view: V, _ size: CGSize) {
      let v = view
        .environmentObject(state)
        .environmentObject(LiveVisibility())
        .environmentObject(LiveWindowManager.shared)
        .frame(width: size.width, height: size.height)
        .environment(\.colorScheme, .dark)
      let r = ImageRenderer(content: v)
      r.scale = 2
      guard let img = r.nsImage, let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
            let png = rep.representation(using: .png, properties: [:]) else { print("✗ \(name)"); return }
      try? png.write(to: dir.appendingPathComponent("\(name).png"))
      print("✓ \(name).png")
    }
    render("orbit", OrbitView(), CGSize(width: 900, height: 620))
    render("network", NetworkView(), CGSize(width: 700, height: 600))
    render("timelapse", TimelapseView(), CGSize(width: 1000, height: 520))
    render("notch-event", NotchView().background(Color(white: 0.35)), LiveKind.notch.defaultSize)
    state.pendingConfirmation = PendingConfirmation(client: "Claude Code", title: "Mail senden", tool: "send_email", since: now)
    render("orbit-pending", OrbitView(), CGSize(width: 900, height: 620))
    render("notch-pending", NotchView().background(Color(white: 0.35)), LiveKind.notch.defaultSize)
    state.pendingConfirmation = nil
    state.readOnly = true
    render("orbit-notaus", OrbitView(), CGSize(width: 900, height: 620))
    state.readOnly = false

    // Videoexport prüfen: 3 Sekunden Zeitraffer.
    let replayDay = TimelapseDay(day: Date(), events: feed.today().map(\.event))
    var done = false
    Task { @MainActor in
      do {
        try await TimelapseExporter.export(replayDay, rate: replayDay.span / 3, to: dir.appendingPathComponent("timelapse.mp4")) { _ in }
        print("✓ timelapse.mp4")
      } catch {
        print("✗ timelapse.mp4: \(error.localizedDescription)")
      }
      done = true
    }
    while !done { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
  }
}
