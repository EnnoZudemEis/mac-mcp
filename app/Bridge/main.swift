// mac-mcp-bridge: verbindet einen MCP-Client (stdio) mit der laufenden Mac MCP App (Unix-Socket).
// Läuft die App nicht, wird sie im Hintergrund gestartet. Die Bridge selbst greift auf keine Daten zu.
import Darwin
import Foundation

let socketPath = FileManager.default.homeDirectoryForCurrentUser
  .appendingPathComponent("Library/Application Support/MacMCP/mcp.sock").path

func log(_ msg: String) {
  FileHandle.standardError.write(("mac-mcp-bridge: " + msg + "\n").data(using: .utf8)!)
}

func connectSocket() -> Int32? {
  let fd = socket(AF_UNIX, SOCK_STREAM, 0)
  guard fd >= 0 else { return nil }
  var addr = sockaddr_un()
  addr.sun_family = sa_family_t(AF_UNIX)
  let bytes = Array(socketPath.utf8CString)
  guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else { close(fd); return nil }
  withUnsafeMutableBytes(of: &addr.sun_path) { buf in
    bytes.withUnsafeBytes { buf.copyMemory(from: $0) }
  }
  let ok = withUnsafePointer(to: &addr) {
    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
      connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
    }
  }
  if ok != 0 { close(fd); return nil }
  return fd
}

/// Pfad der App, in der diese Bridge liegt (…/MacMCP.app/Contents/MacOS/mac-mcp-bridge).
func appBundlePath() -> String? {
  let exe = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
  let app = exe.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  return app.pathExtension == "app" ? app.path : nil
}

func launchApp() {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
  if let app = appBundlePath() {
    p.arguments = ["-g", app]
  } else {
    p.arguments = ["-g", "-b", "io.github.ennozudemeis.macmcp"]
  }
  try? p.run()
  p.waitUntilExit()
}

var fd = connectSocket()
if fd == nil {
  launchApp()
  let deadline = Date().addingTimeInterval(15)
  while fd == nil && Date() < deadline {
    usleep(200_000)
    fd = connectSocket()
  }
}
guard let sock = fd else {
  log("Keine Verbindung zur Mac MCP App. Bitte die App starten (Programme › MacMCP) und die Freigaben prüfen.")
  exit(1)
}

signal(SIGPIPE, SIG_IGN)

/// Kopiert Bytes von `from` nach `to`, bis `from` endet.
func pump(from: Int32, to: Int32) {
  var buf = [UInt8](repeating: 0, count: 65536)
  while true {
    let n = read(from, &buf, buf.count)
    if n <= 0 { return }
    var off = 0
    while off < n {
      let w = buf[off..<n].withUnsafeBytes { write(to, $0.baseAddress, n - off) }
      if w <= 0 { return }
      off += w
    }
  }
}

// stdin → Socket. Endet stdin (Client beendet), wird die Schreibrichtung geschlossen.
Thread.detachNewThread {
  pump(from: STDIN_FILENO, to: sock)
  shutdown(sock, SHUT_WR)
}
// Socket → stdout. Endet der Socket (Server beendet), beendet sich die Bridge.
pump(from: sock, to: STDOUT_FILENO)
exit(0)
