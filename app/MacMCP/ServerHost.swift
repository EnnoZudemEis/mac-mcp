import Darwin
import Foundation

/// Unix-Socket-Server. Jede Verbindung (eine Bridge = ein MCP-Client) bekommt einen eigenen Node-Serverprozess.
/// Weil die Prozesse Kinder dieser App sind, gelten für sie die Freigaben von „Mac MCP“.
final class ServerHost {
  private var listenFD: Int32 = -1
  private var acceptSource: DispatchSourceRead?
  private let queue = DispatchQueue(label: "macmcp.server")
  private var sessions: [Int32: Process] = [:]
  private let logLock = NSLock()
  var onSessionsChanged: ((Int) -> Void)?
  private(set) var lastError: String?

  func start() throws {
    try Paths.ensurePrivateDir(Paths.supportDir)
    try Paths.ensurePrivateDir(Paths.logDir)
    guard FileManager.default.isExecutableFile(atPath: Paths.node.path),
          FileManager.default.fileExists(atPath: Paths.serverScript.path) else {
      throw NSError(domain: "MacMCP", code: 1, userInfo: [NSLocalizedDescriptionKey:
        "Server-Dateien fehlen im App-Paket. Bitte die App neu installieren."])
    }
    unlink(Paths.socket.path)

    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { throw posixError("socket") }
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(Paths.socket.path.utf8CString)
    guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else {
      close(fd)
      throw NSError(domain: "MacMCP", code: 2, userInfo: [NSLocalizedDescriptionKey: "Socket-Pfad zu lang."])
    }
    withUnsafeMutableBytes(of: &addr.sun_path) { buf in bytes.withUnsafeBytes { buf.copyMemory(from: $0) } }
    let bound = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
    }
    guard bound == 0 else { close(fd); throw posixError("bind") }
    chmod(Paths.socket.path, 0o600)
    guard listen(fd, 16) == 0 else { close(fd); throw posixError("listen") }
    listenFD = fd

    let src = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
    src.setEventHandler { [weak self] in self?.acceptConnection() }
    src.resume()
    acceptSource = src
    log("Server bereit (Version \(Paths.version)) auf \(Paths.socket.path)")
  }

  func stop() {
    acceptSource?.cancel()
    if listenFD >= 0 { close(listenFD) }
    unlink(Paths.socket.path)
    queue.sync { sessions.values.forEach { $0.terminate() } }
  }

  var sessionCount: Int { queue.sync { sessions.count } }

  /// Beendet alle laufenden Server-Prozesse (Not-Aus). Clients verbinden sich danach neu, mit den dann gültigen Einstellungen.
  func terminateSessions() {
    queue.sync { sessions.values.forEach { $0.terminate() } }
  }

  private func acceptConnection() {
    let client = accept(listenFD, nil, nil)
    guard client >= 0 else { return }
    var on: Int32 = 1
    setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))

    let proc = Process()
    proc.executableURL = Paths.node
    proc.arguments = [Paths.serverScript.path]
    var env = ProcessInfo.processInfo.environment
    env["MAC_MCP_HELPER"] = Paths.helper.path
    env["MAC_MCP_JXA_DIR"] = Paths.serverDir.appendingPathComponent("jxa").path
    env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
    for (k, v) in Settings.serverEnvironment() { env[k] = v }
    proc.environment = env

    let stdinPipe = Pipe(), stdoutPipe = Pipe(), stderrPipe = Pipe()
    proc.standardInput = stdinPipe
    proc.standardOutput = stdoutPipe
    proc.standardError = stderrPipe

    // Server → Client
    stdoutPipe.fileHandleForReading.readabilityHandler = { h in
      let data = h.availableData
      if data.isEmpty { h.readabilityHandler = nil; return }
      ServerHost.writeAll(client, data)
    }
    stderrPipe.fileHandleForReading.readabilityHandler = { [weak self] h in
      let data = h.availableData
      if data.isEmpty { h.readabilityHandler = nil; return }
      self?.appendLog(data)
    }
    proc.terminationHandler = { [weak self] p in
      guard let self else { return }
      self.queue.async {
        self.sessions.removeValue(forKey: client)
        shutdown(client, SHUT_RDWR)
        close(client)
        self.log("Sitzung beendet (Exit \(p.terminationStatus)), aktiv: \(self.sessions.count)")
        let n = self.sessions.count
        DispatchQueue.main.async { self.onSessionsChanged?(n) }
      }
    }

    do {
      try proc.run()
    } catch {
      log("Node konnte nicht gestartet werden: \(error.localizedDescription)")
      close(client)
      return
    }
    sessions[client] = proc
    log("Neue Sitzung (PID \(proc.processIdentifier)), aktiv: \(sessions.count)")
    let n = sessions.count
    DispatchQueue.main.async { self.onSessionsChanged?(n) }

    // Client → Server (eigener Thread, blockierendes Lesen)
    let input = stdinPipe.fileHandleForWriting
    Thread.detachNewThread {
      var buf = [UInt8](repeating: 0, count: 65536)
      while true {
        let n = read(client, &buf, buf.count)
        if n <= 0 { break }
        input.write(Data(buf[0..<n]))
      }
      try? input.close()  // stdin zu → Node-Server beendet sich
      DispatchQueue.global().asyncAfter(deadline: .now() + 5) {
        if proc.isRunning { proc.terminate() }
      }
    }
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

  // MARK: - Protokoll

  func log(_ msg: String) {
    let line = "[\(ISO8601DateFormatter().string(from: Date()))] \(msg)\n"
    appendLog(line.data(using: .utf8)!)
  }

  private func appendLog(_ data: Data) {
    logLock.lock(); defer { logLock.unlock() }
    let path = Paths.serverLog.path
    if let attrs = try? FileManager.default.attributesOfItem(atPath: path),
       let size = attrs[.size] as? Int, size > 5_000_000 {
      let old = path + ".1"
      try? FileManager.default.removeItem(atPath: old)
      try? FileManager.default.moveItem(atPath: path, toPath: old)
    }
    if !FileManager.default.fileExists(atPath: path) {
      FileManager.default.createFile(atPath: path, contents: nil, attributes: [.posixPermissions: 0o600])
    }
    if let h = FileHandle(forWritingAtPath: path) {
      h.seekToEndOfFile()
      h.write(data)
      try? h.close()
    }
  }

  private func posixError(_ what: String) -> NSError {
    NSError(domain: NSPOSIXErrorDomain, code: Int(errno),
            userInfo: [NSLocalizedDescriptionKey: "\(what): \(String(cString: strerror(errno)))"])
  }
}
