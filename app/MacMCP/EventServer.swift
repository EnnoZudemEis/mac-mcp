import Darwin
import Foundation

/// Ein Tool-Aufruf, wie ihn der Server meldet (src/lib/events.ts). Nur Metadaten, nie Inhalte.
struct ToolEvent: Codable, Identifiable, Hashable {
  var id: String { "\(session)-\(time)-\(tool)" }
  let v: Int
  let time: String
  let session: String
  let client: String
  let tool: String
  let module: String
  let kind: String
  let status: String
  let ms: Int
  let bytes: Int
  let items: Int?
  let ext: String?
  let untrusted: Bool?
  let error: String?

  var date: Date { EventServer.isoParser.date(from: time) ?? EventServer.isoParserNoFraction.date(from: time) ?? .distantPast }
}

/// Nimmt den Ereignisstrom aller Serverprozesse an (events.sock), hält die letzten Ereignisse im Speicher
/// und schreibt sie in Tagesdateien (~/Library/Logs/MacMCP/events-YYYY-MM-DD.jsonl, 30 Tage).
/// Die Live-Ansicht und das Aktivitätsprotokoll lesen von hier.
final class EventServer {
  static let keepDays = 30
  static let memoryLimit = 2000

  static let isoParser: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
  }()
  static let isoParserNoFraction = ISO8601DateFormatter()

  private var listenFD: Int32 = -1
  private var acceptSource: DispatchSourceRead?
  private let queue = DispatchQueue(label: "macmcp.events")
  private let fileQueue = DispatchQueue(label: "macmcp.events.file")
  var log: ((String) -> Void)?
  /// Wird auf dem Hauptthread für jedes gültige Ereignis aufgerufen.
  var onEvent: ((ToolEvent) -> Void)?

  func start() throws {
    let path = Paths.eventsSocket.path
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
    guard listen(fd, 32) == 0 else { close(fd); throw posixError("listen") }
    listenFD = fd

    let src = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
    src.setEventHandler { [weak self] in self?.accept() }
    src.resume()
    acceptSource = src
    fileQueue.async { Self.pruneOldFiles() }
  }

  func stop() {
    acceptSource?.cancel()
    if listenFD >= 0 { close(listenFD) }
    unlink(Paths.eventsSocket.path)
  }

  /// Ereignisse der letzten Tage aus den Dateien (für Verlauf beim Start und den Zeitraffer).
  static func load(days: Int = 1, limit: Int = memoryLimit) -> [ToolEvent] {
    var out: [ToolEvent] = []
    let cal = Calendar.current
    for back in stride(from: days - 1, through: 0, by: -1) {
      guard let day = cal.date(byAdding: .day, value: -back, to: Date()),
            let text = try? String(contentsOf: fileURL(for: day), encoding: .utf8) else { continue }
      for line in text.split(separator: "\n") {
        if let ev = try? JSONDecoder().decode(ToolEvent.self, from: Data(line.utf8)) { out.append(ev) }
      }
    }
    return Array(out.suffix(limit))
  }

  /// Alle Ereignisse eines Tages (für den Zeitraffer).
  static func loadDay(_ day: Date) -> [ToolEvent] {
    guard let text = try? String(contentsOf: fileURL(for: day), encoding: .utf8) else { return [] }
    return text.split(separator: "\n").compactMap { try? JSONDecoder().decode(ToolEvent.self, from: Data($0.utf8)) }
  }

  /// Tage mit gespeicherten Ereignissen, neueste zuerst.
  static func availableDays() -> [Date] {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd"
    let files = (try? FileManager.default.contentsOfDirectory(atPath: Paths.logDir.path)) ?? []
    let days = files.compactMap { name -> Date? in
      guard name.hasPrefix("events-"), name.hasSuffix(".jsonl") else { return nil }
      return f.date(from: String(name.dropFirst(7).dropLast(6)))
    }
    return days.sorted(by: >)
  }

  static func fileURL(for day: Date) -> URL {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd"
    return Paths.logDir.appendingPathComponent("events-\(f.string(from: day)).jsonl")
  }

  private func accept() {
    let client = Darwin.accept(listenFD, nil, nil)
    guard client >= 0 else { return }
    var on: Int32 = 1
    setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
    Thread.detachNewThread { [weak self] in
      defer { close(client) }
      var buffer = Data()
      var chunk = [UInt8](repeating: 0, count: 8192)
      while true {
        let n = read(client, &chunk, chunk.count)
        if n <= 0 { return }
        buffer.append(contentsOf: chunk[0..<n])
        while let nl = buffer.firstIndex(of: 0x0A) {
          let line = buffer[buffer.startIndex..<nl]
          buffer.removeSubrange(buffer.startIndex...nl)
          self?.handle(Data(line))
        }
        // Schutz gegen Zeilen ohne Ende: ein Ereignis ist wenige hundert Bytes groß.
        if buffer.count > 64_000 { buffer.removeAll() }
      }
    }
  }

  private func handle(_ line: Data) {
    guard line.count < 4_000, let ev = try? JSONDecoder().decode(ToolEvent.self, from: line), ev.v == 1 else { return }
    // Neu kodiert schreiben: Nur bekannte Felder landen in der Datei.
    if let clean = try? JSONEncoder().encode(ev) {
      fileQueue.async { Self.append(clean) }
    }
    DispatchQueue.main.async { [weak self] in self?.onEvent?(ev) }
  }

  private static func append(_ data: Data) {
    let url = fileURL(for: Date())
    do {
      try Paths.ensurePrivateDir(Paths.logDir)
      if !FileManager.default.fileExists(atPath: url.path) {
        FileManager.default.createFile(atPath: url.path, contents: nil, attributes: [.posixPermissions: 0o600])
      }
      let h = try FileHandle(forWritingTo: url)
      defer { try? h.close() }
      try h.seekToEnd()
      try h.write(contentsOf: data + Data([0x0A]))
    } catch {
      // Protokollfehler dürfen nichts verhindern.
    }
  }

  private static func pruneOldFiles() {
    let fm = FileManager.default
    guard let files = try? fm.contentsOfDirectory(at: Paths.logDir, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
    let cutoff = Date().addingTimeInterval(-Double(keepDays) * 86_400)
    for f in files where f.lastPathComponent.hasPrefix("events-") && f.pathExtension == "jsonl" {
      let mod = (try? f.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date()
      if mod < cutoff { try? fm.removeItem(at: f) }
    }
  }

  /// Löscht alle gespeicherten Ereignisse (Menü „Aktivitätsprotokoll leeren“).
  static func deleteAll() {
    let fm = FileManager.default
    guard let files = try? fm.contentsOfDirectory(at: Paths.logDir, includingPropertiesForKeys: nil) else { return }
    for f in files where f.lastPathComponent.hasPrefix("events-") && f.pathExtension == "jsonl" { try? fm.removeItem(at: f) }
  }

  private func posixError(_ what: String) -> NSError {
    NSError(domain: NSPOSIXErrorDomain, code: Int(errno),
            userInfo: [NSLocalizedDescriptionKey: "\(what): \(String(cString: strerror(errno)))"])
  }
}
