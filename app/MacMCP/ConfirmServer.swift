import AppKit
import Darwin
import Foundation

/// Bestätigungsdialoge vor destruktiven Aktionen (Senden, Löschen, Überschreiben, Ausführen).
/// Der Node-Server verbindet sich mit confirm.sock, schickt eine JSON-Zeile {tool, title, details}
/// und erhält eine JSON-Zeile {decision: allow | deny | timeout} zurück.
/// Schutz gegen Prompt-Injection: Eine Anweisung in einer Mail kann keinen Knopf in diesem Dialog drücken.
final class ConfirmServer {
  static let timeout: TimeInterval = 120

  private var listenFD: Int32 = -1
  private var acceptSource: DispatchSourceRead?
  private let queue = DispatchQueue(label: "macmcp.confirm")
  /// Immer nur ein Dialog gleichzeitig.
  private let uiQueue = DispatchQueue(label: "macmcp.confirm.ui")
  var log: ((String) -> Void)?

  struct Request: Decodable {
    let tool: String
    let title: String
    let details: [String]
    /// Zeilen-Diff (op: " ", "-", "+", "…") beim Ersetzen von Notizen und Überschreiben von Dateien.
    let diff: [DiffLine]?
    let client: String?
    let session: String?
  }

  struct DiffLine: Decodable {
    let op: String
    let text: String
  }

  /// „Für diese Sitzung erlauben“: Sitzung|Tool, nur im Speicher (endet mit dem App-Neustart).
  private static var sessionAllowed = Set<String>()
  private static let lock = NSLock()

  /// Gerade offener Dialog (für Notch-Kapsel und Orbit): Knöpfe dort beantworten denselben Dialog.
  @MainActor private static var openButtons: (allow: Int, deny: Int)?

  /// Beantwortet den offenen Dialog aus einem Live-Fenster (Panels mit worksWhenModal sind trotz Dialog klickbar).
  @MainActor static func answer(allow: Bool) {
    guard let b = openButtons else { return }
    NSApp.stopModal(withCode: NSApplication.ModalResponse(rawValue: allow ? b.allow : b.deny))
  }

  static func resetSessionAllowed() {
    lock.lock(); sessionAllowed.removeAll(); lock.unlock()
  }

  private static func isSessionAllowed(_ req: Request) -> Bool {
    guard let s = req.session else { return false }
    lock.lock(); defer { lock.unlock() }
    return sessionAllowed.contains("\(s)|\(req.tool)")
  }

  func start() throws {
    let path = Paths.confirmSocket.path
    unlink(path)
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { throw posixError("socket") }
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(path.utf8CString)
    guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else {
      close(fd)
      throw NSError(domain: "MacMCP", code: 2, userInfo: [NSLocalizedDescriptionKey: "Socket-Pfad zu lang."])
    }
    withUnsafeMutableBytes(of: &addr.sun_path) { buf in bytes.withUnsafeBytes { buf.copyMemory(from: $0) } }
    let bound = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
    }
    guard bound == 0 else { close(fd); throw posixError("bind") }
    chmod(path, 0o600)
    guard listen(fd, 16) == 0 else { close(fd); throw posixError("listen") }
    listenFD = fd

    let src = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
    src.setEventHandler { [weak self] in self?.accept() }
    src.resume()
    acceptSource = src
  }

  func stop() {
    acceptSource?.cancel()
    if listenFD >= 0 { close(listenFD) }
    unlink(Paths.confirmSocket.path)
  }

  private func accept() {
    let client = Darwin.accept(listenFD, nil, nil)
    guard client >= 0 else { return }
    var on: Int32 = 1
    setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
    Thread.detachNewThread { [weak self] in
      defer { close(client) }
      guard let self, let line = Self.readLine(client),
            let req = try? JSONDecoder().decode(Request.self, from: line) else { return }
      let decision = self.decide(req)
      self.log?("Bestätigung \(req.tool): \(decision)")
      Self.writeAll(client, Data("{\"decision\":\"\(decision)\"}\n".utf8))
    }
  }

  private func decide(_ req: Request) -> String {
    if !Settings.confirmDestructive || Settings.alwaysAllowed.contains(req.tool) || Self.isSessionAllowed(req) { return "allow" }
    return uiQueue.sync { DispatchQueue.main.sync { MainActor.assumeIsolated { Self.showDialog(req) } } }
  }

  @MainActor
  private static func showDialog(_ req: Request) -> String {
    NSApp.activate(ignoringOtherApps: true)
    let alert = NSAlert()
    alert.alertStyle = .warning
    alert.messageText = L("\(req.client ?? "Claude") möchte: \(req.title)")
    var info = req.details.joined(separator: "\n")
    if let diff = req.diff, !diff.isEmpty {
      let removed = diff.filter { $0.op == "-" }.count, added = diff.filter { $0.op == "+" }.count
      info += (info.isEmpty ? "" : "\n") + L("Änderung: \(removed) entfernt, \(added) hinzugefügt (Zeilen)")
      alert.accessoryView = diffView(diff)
    }
    alert.informativeText = info +
      "\n\n" + L("Nur erlauben, wenn du das selbst so angefordert hast. Ohne Antwort wird nach \(Int(timeout / 60)) Minuten abgelehnt.") +
      "\n" + L("⏎ Erlauben · ⎋ Ablehnen")
    // Reihenfolge wie macOS sie anzeigt (Knopf mit Esc zuletzt). Ausgewertet wird über die Tags der Knöpfe,
    // nie über die Position: Bei untereinander stehenden Knöpfen ordnet macOS sonst um.
    let allow = alert.addButton(withTitle: L("Erlauben"))
    let session = req.session != nil ? alert.addButton(withTitle: L("Für diese Sitzung erlauben")) : nil
    let always = alert.addButton(withTitle: L("Immer erlauben"))
    let deny = alert.addButton(withTitle: L("Ablehnen"))
    deny.keyEquivalent = "\u{1b}"
    alert.window.level = .floating

    openButtons = (allow.tag, deny.tag)
    AppState.shared.pendingConfirmation = PendingConfirmation(client: req.client ?? "Claude", title: req.title, tool: req.tool, since: Date())
    defer {
      openButtons = nil
      AppState.shared.pendingConfirmation = nil
    }
    var timedOut = false
    let timer = Timer(timeInterval: timeout, repeats: false) { _ in
      timedOut = true
      NSApp.abortModal()
    }
    RunLoop.main.add(timer, forMode: .modalPanel)
    let response = alert.runModal()
    timer.invalidate()

    if timedOut { return "timeout" }
    switch response.rawValue {
    case allow.tag: return "allow"
    case session?.tag:
      if let s = req.session {
        lock.lock(); sessionAllowed.insert("\(s)|\(req.tool)"); lock.unlock()
      }
      return "allow"
    case always.tag:
      var list = Settings.alwaysAllowed
      if !list.contains(req.tool) { list.append(req.tool) }
      Settings.alwaysAllowed = list
      AppState.shared.alwaysAllowedCount = list.count
      return "allow"
    default: return "deny"  // Ablehnen, Esc und alles Unerwartete
    }
  }

  /// Farbiges Diff im Dialog: entfernte Zeilen rot, neue grün, ausgelassene grau.
  @MainActor
  private static func diffView(_ lines: [DiffLine]) -> NSView {
    let text = NSMutableAttributedString()
    let mono = NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)
    for l in lines {
      var attrs: [NSAttributedString.Key: Any] = [.font: mono, .foregroundColor: NSColor.labelColor]
      let prefix: String
      switch l.op {
      case "-":
        prefix = "− "
        attrs[.backgroundColor] = NSColor.systemRed.withAlphaComponent(0.18)
      case "+":
        prefix = "+ "
        attrs[.backgroundColor] = NSColor.systemGreen.withAlphaComponent(0.18)
      case "…":
        prefix = "  "
        attrs[.foregroundColor] = NSColor.secondaryLabelColor
        attrs[.font] = NSFontManager.shared.convert(mono, toHaveTrait: .italicFontMask)
      default:
        prefix = "  "
        attrs[.foregroundColor] = NSColor.secondaryLabelColor
      }
      text.append(NSAttributedString(string: prefix + (l.op == "…" ? "⋯ " : "") + l.text + "\n", attributes: attrs))
    }
    let height = min(CGFloat(lines.count) * 15 + 12, 280)
    let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: 480, height: height))
    scroll.hasVerticalScroller = true
    scroll.hasHorizontalScroller = true
    scroll.borderType = .bezelBorder
    let tv = NSTextView(frame: scroll.bounds)
    tv.isEditable = false
    tv.isSelectable = true
    tv.textContainerInset = NSSize(width: 4, height: 4)
    tv.isHorizontallyResizable = true
    tv.textContainer?.widthTracksTextView = false
    tv.textContainer?.containerSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
    tv.textStorage?.setAttributedString(text)
    scroll.documentView = tv
    return scroll
  }

  private static func readLine(_ fd: Int32) -> Data? {
    var data = Data()
    var byte: UInt8 = 0
    while data.count < 256_000 {
      let n = read(fd, &byte, 1)
      if n <= 0 { return nil }
      if byte == 0x0A { return data }
      data.append(byte)
    }
    return nil
  }

  private static func writeAll(_ fd: Int32, _ data: Data) {
    data.withUnsafeBytes { raw in
      guard var p = raw.baseAddress else { return }
      var left = raw.count
      while left > 0 {
        let w = write(fd, p, left)
        if w <= 0 { return }
        p = p.advanced(by: w)
        left -= w
      }
    }
  }

  private func posixError(_ what: String) -> NSError {
    NSError(domain: NSPOSIXErrorDomain, code: Int(errno),
            userInfo: [NSLocalizedDescriptionKey: "\(what): \(String(cString: strerror(errno)))"])
  }
}

/// Wartende Bestätigung, wie sie die Live-Ansichten zeigen.
struct PendingConfirmation: Equatable {
  let client: String
  let title: String
  let tool: String
  let since: Date
}
