import AppKit
import CryptoKit
import Darwin
import Foundation
import Security

// MARK: - Client-IDs (einmalig vom Herausgeber registriert, siehe docs/cloud-setup.md)

/// Öffentliche Client-IDs der App-Registrierungen. Sie sind nicht geheim (Desktop-Apps nutzen PKCE);
/// das Google-„Client-Secret“ von Desktop-Clients gilt laut Google ebenfalls nicht als Geheimnis.
/// Leere Werte = Dienst noch nicht eingerichtet; der „Verbinden“-Knopf erscheint dann nicht.
enum OAuthClients {
  static let microsoft = ""
  static let google = ""
  static let googleSecret = ""
  static let slack = ""
}

// MARK: - Dienste

struct OAuthTokens: Codable {
  var accessToken: String
  var refreshToken: String?
  var expiresAt: Date?
  var account: String?
}

struct OAuthProvider {
  let id: String
  let label: String
  let detail: String
  let authorizeURL: String
  let tokenURL: String
  let clientID: String
  var clientSecret: String? = nil
  let scopes: [String]
  /// Slack erwartet die Nutzer-Berechtigungen als user_scope.
  var scopeParam = "scope"
  var extraParams: [String: String] = [:]
  /// Von Microsoft/Google/Slack geprüft? Solange nicht, zeigt die App die Grenzen an.
  var verified = false
  /// Grenzen, solange die App nicht geprüft ist (für den Hinweis in den Einstellungen).
  var limits = ""
  /// Weg ohne Cloud-Anmeldung.
  var alternative = ""

  /// Liest Tokens aus der Antwort (Slack verschachtelt sie unter authed_user).
  var parse: (_ json: [String: Any]) -> OAuthTokens? = OAuthProvider.standardParse
  /// Konto-Bezeichnung nach der Anmeldung (z. B. E-Mail-Adresse).
  var identity: (_ accessToken: String) async -> String? = { _ in nil }

  var configured: Bool { !clientID.isEmpty }

  static let redirectPort: UInt16 = 47301
  static let redirectURI = "http://localhost:47301/oauth/callback"

  static func standardParse(_ j: [String: Any]) -> OAuthTokens? {
    guard let access = j["access_token"] as? String else { return nil }
    let expires = (j["expires_in"] as? NSNumber).map { Date().addingTimeInterval($0.doubleValue) }
    return OAuthTokens(accessToken: access, refreshToken: j["refresh_token"] as? String, expiresAt: expires)
  }

  static let all: [OAuthProvider] = [
    OAuthProvider(
      id: "microsoft", label: "Microsoft 365", detail: L("Outlook-Mail, Kalender, OneDrive, Teams-Chats"),
      authorizeURL: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
      tokenURL: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
      clientID: OAuthClients.microsoft,
      scopes: ["offline_access", "User.Read", "Mail.ReadWrite", "Mail.Send", "Calendars.ReadWrite", "Files.Read.All", "Chat.Read"],
      extraParams: ["prompt": "select_account"],
      limits: L("Noch nicht von Microsoft verifiziert: Bei der Anmeldung steht „nicht verifizierter Herausgeber“; manche Firmen erlauben solche Apps nur nach Freigabe durch die IT."),
      alternative: L("Outlook/Exchange-Konto in Apple Mail und Kalender hinzufügen (Internetaccounts), OneDrive-App installieren: Dann nutzt Mac MCP Mail, Kalender und Dateien ohne Anmeldung."),
      identity: { token in
        let j = await getJSON("https://graph.microsoft.com/v1.0/me", token)
        return (j?["mail"] as? String) ?? (j?["userPrincipalName"] as? String)
      }),
    OAuthProvider(
      id: "google", label: "Google", detail: L("Gmail, Kalender, Drive"),
      authorizeURL: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenURL: "https://oauth2.googleapis.com/token",
      clientID: OAuthClients.google, clientSecret: OAuthClients.googleSecret,
      scopes: ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose",
               "https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/drive.readonly"],
      extraParams: ["access_type": "offline", "prompt": "consent"],
      limits: L("Noch nicht von Google geprüft: Google zeigt „App nicht überprüft“ (über „Erweitert“ fortfahren), die Anmeldung läuft nach 7 Tagen ab und höchstens 100 Personen können sich anmelden."),
      alternative: L("Google-Konto in Apple Mail und Kalender hinzufügen (Internetaccounts) oder in Thunderbird, Google Drive für den Desktop installieren: Dann nutzt Mac MCP Gmail, Kalender und Drive-Dateien ohne Anmeldung."),
      identity: { token in (await getJSON("https://openidconnect.googleapis.com/v1/userinfo", token))?["email"] as? String }),
    OAuthProvider(
      id: "slack", label: "Slack", detail: L("Kanäle, Direktnachrichten, Suche, Nachrichten senden"),
      authorizeURL: "https://slack.com/oauth/v2/authorize",
      tokenURL: "https://slack.com/api/oauth.v2.access",
      clientID: OAuthClients.slack,
      scopes: ["channels:read", "channels:history", "groups:read", "groups:history", "im:read", "im:history",
               "mpim:read", "mpim:history", "users:read", "search:read", "chat:write"],
      scopeParam: "user_scope",
      limits: L("Slack-Anmeldungen laufen nach 30 Tagen ab; manche Firmen-Workspaces verlangen eine Freigabe durch Administratoren."),
      alternative: L("Ohne Anmeldung gibt es für Slack keinen Weg; Benachrichtigungen per Mail lassen sich über Apple Mail lesen."),
      parse: { j in
        guard (j["ok"] as? Bool) == true else { return nil }
        let u = (j["authed_user"] as? [String: Any]) ?? j
        guard var t = OAuthProvider.standardParse(u) else { return nil }
        if let team = (j["team"] as? [String: Any])?["name"] as? String { t.account = team }
        return t
      },
      identity: { token in
        let j = await getJSON("https://slack.com/api/auth.test", token)
        guard let user = j?["user"] as? String else { return nil }
        return [user, j?["team"] as? String].compactMap { $0 }.joined(separator: " @ ")
      }),
  ]

  static func find(_ id: String) -> OAuthProvider? { all.first { $0.id == id } }
}

private func getJSON(_ url: String, _ token: String) async -> [String: Any]? {
  guard let u = URL(string: url) else { return nil }
  var req = URLRequest(url: u)
  req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
  guard let (data, _) = try? await URLSession.shared.data(for: req) else { return nil }
  return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
}

// MARK: - Schlüsselbund

enum OAuthStore {
  private static func service(_ id: String) -> String { "io.github.ennozudemeis.macmcp.oauth.\(id)" }

  static func load(_ id: String) -> OAuthTokens? {
    let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service(id),
                            kSecAttrAccount as String: "tokens", kSecReturnData as String: true]
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
    return try? JSONDecoder().decode(OAuthTokens.self, from: d)
  }

  static func save(_ id: String, _ tokens: OAuthTokens?) {
    let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service(id),
                               kSecAttrAccount as String: "tokens"]
    SecItemDelete(base as CFDictionary)
    guard let tokens, let data = try? JSONEncoder().encode(tokens) else { return }
    var add = base
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(add as CFDictionary, nil)
  }

  /// Verbundene Dienste (für MAC_MCP_CONNECTED).
  static var connected: [String] { OAuthProvider.all.filter { $0.configured && load($0.id) != nil }.map(\.id) }
}

// MARK: - Anmeldung im Browser (PKCE, Rückkehr an localhost)

enum OAuthError: LocalizedError {
  case message(String)
  var errorDescription: String? { if case .message(let m) = self { return m }; return nil }
}

enum OAuthFlow {
  /// Öffnet die Anmeldeseite (im Test ersetzbar).
  static var openURL: (URL) -> Void = { NSWorkspace.shared.open($0) }

  static func randomURLSafe(_ bytes: Int) -> String {
    var b = [UInt8](repeating: 0, count: bytes)
    _ = SecRandomCopyBytes(kSecRandomDefault, b.count, &b)
    return Data(b).base64EncodedString().replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }

  static func challenge(_ verifier: String) -> String {
    Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString().replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }

  /// Öffnet die Anmeldung im Browser, wartet auf die Rückkehr und speichert die Tokens. Liefert die Konto-Bezeichnung.
  static func connect(_ p: OAuthProvider) async throws -> String? {
    guard p.configured else { throw OAuthError.message("\(p.label) ist noch nicht eingerichtet (Client-ID fehlt).") }
    let verifier = randomURLSafe(48)
    let state = randomURLSafe(24)
    var comps = URLComponents(string: p.authorizeURL)!
    var items = [
      URLQueryItem(name: "client_id", value: p.clientID),
      URLQueryItem(name: "response_type", value: "code"),
      URLQueryItem(name: "redirect_uri", value: OAuthProvider.redirectURI),
      URLQueryItem(name: p.scopeParam, value: p.scopes.joined(separator: p.id == "slack" ? "," : " ")),
      URLQueryItem(name: "state", value: state),
      URLQueryItem(name: "code_challenge", value: challenge(verifier)),
      URLQueryItem(name: "code_challenge_method", value: "S256"),
    ]
    items += p.extraParams.map { URLQueryItem(name: $0.key, value: $0.value) }
    comps.queryItems = items
    let listener = try LoopbackListener(port: OAuthProvider.redirectPort)
    openURL(comps.url!)
    let query = try await listener.waitForCallback(timeout: 300)
    guard query["state"] == state else { throw OAuthError.message("Anmeldung abgebrochen (ungültiger Status).") }
    if let err = query["error"] {
      throw OAuthError.message(err == "access_denied" ? "Anmeldung abgelehnt." : "Anmeldung fehlgeschlagen: \(query["error_description"] ?? err)")
    }
    guard let code = query["code"] else { throw OAuthError.message("Keine Anmeldebestätigung erhalten.") }
    var form = ["grant_type": "authorization_code", "code": code, "redirect_uri": OAuthProvider.redirectURI,
                "client_id": p.clientID, "code_verifier": verifier]
    if let s = p.clientSecret, !s.isEmpty { form["client_secret"] = s }
    var tokens = try await tokenRequest(p, form)
    if tokens.account == nil || p.id == "slack" { tokens.account = await p.identity(tokens.accessToken) ?? tokens.account }
    OAuthStore.save(p.id, tokens)
    return tokens.account
  }

  /// Gültiges Zugriffstoken, bei Bedarf erneuert (neue Refresh-Tokens werden gespeichert).
  static func accessToken(_ p: OAuthProvider) async throws -> String {
    guard var t = OAuthStore.load(p.id) else { throw OAuthError.message("\(p.label) ist nicht verbunden. In Mac MCP › Einstellungen › Cloud-Dienste auf „Verbinden“ klicken.") }
    if let exp = t.expiresAt, exp.timeIntervalSinceNow < 120 {
      guard let refresh = t.refreshToken else { throw OAuthError.message("\(p.label): Anmeldung abgelaufen. In Mac MCP neu verbinden.") }
      var form = ["grant_type": "refresh_token", "refresh_token": refresh, "client_id": p.clientID]
      if let s = p.clientSecret, !s.isEmpty { form["client_secret"] = s }
      let fresh: OAuthTokens
      do { fresh = try await tokenRequest(p, form) } catch {
        throw OAuthError.message("\(p.label): Anmeldung abgelaufen (\(error.localizedDescription)). In Mac MCP neu verbinden.")
      }
      t.accessToken = fresh.accessToken
      t.expiresAt = fresh.expiresAt
      if let r = fresh.refreshToken { t.refreshToken = r }
      OAuthStore.save(p.id, t)
    }
    return t.accessToken
  }

  private static func tokenRequest(_ p: OAuthProvider, _ form: [String: String]) async throws -> OAuthTokens {
    var req = URLRequest(url: URL(string: p.tokenURL)!)
    req.httpMethod = "POST"
    req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
    // Formular streng kodieren (nur A–Z, a–z, 0–9 und -._~ bleiben stehen).
    let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
    let enc = { (s: String) in s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s }
    req.httpBody = form.map { "\(enc($0.key))=\(enc($0.value))" }.joined(separator: "&").data(using: .utf8)
    let (data, _) = try await URLSession.shared.data(for: req)
    guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw OAuthError.message("Unerwartete Antwort von \(p.label).")
    }
    guard let tokens = p.parse(json) else {
      let msg = (json["error_description"] as? String) ?? (json["error"] as? String) ?? L("unbekannter Fehler")
      throw OAuthError.message("\(p.label): \(msg)")
    }
    return tokens
  }
}

/// Wartet auf genau einen Aufruf von http://localhost:47301/oauth/callback und antwortet mit einer kurzen Seite.
final class LoopbackListener {
  private let fd: Int32

  init(port: UInt16) throws {
    fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { throw OAuthError.message("Anmeldung: Socket konnte nicht geöffnet werden.") }
    var on: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, socklen_t(MemoryLayout<Int32>.size))
    var addr = sockaddr_in()
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    let bound = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
    guard bound == 0, listen(fd, 4) == 0 else {
      close(fd)
      throw OAuthError.message("Anmeldung: Port \(port) ist belegt. Läuft noch eine andere Anmeldung?")
    }
  }

  deinit { close(fd) }

  func waitForCallback(timeout: TimeInterval) async throws -> [String: String] {
    let fd = self.fd
    return try await withCheckedThrowingContinuation { cont in
      Thread.detachNewThread {
        var tv = timeval(tv_sec: Int(timeout), tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
          var pfd = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
          if poll(&pfd, 1, Int32(max(0, deadline.timeIntervalSinceNow) * 1000)) <= 0 { break }
          let client = accept(fd, nil, nil)
          if client < 0 { continue }
          var buf = [UInt8](repeating: 0, count: 8192)
          let n = read(client, &buf, buf.count)
          let request = n > 0 ? String(decoding: buf[0..<n], as: UTF8.self) : ""
          let target = request.split(separator: " ").dropFirst().first.map(String.init) ?? ""
          guard target.hasPrefix("/oauth/callback") else {
            LoopbackListener.respond(client, status: "404 Not Found", body: "Nicht gefunden")
            close(client)
            continue
          }
          let items = URLComponents(string: "http://localhost\(target)")?.queryItems ?? []
          let query = Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
          let ok = query["code"] != nil
          LoopbackListener.respond(client, status: "200 OK", body: ok
            ? L("<h2>Mac MCP ist verbunden.</h2><p>Du kannst dieses Fenster schließen.</p>")
            : L("<h2>Anmeldung nicht abgeschlossen.</h2><p>Du kannst dieses Fenster schließen und es in Mac MCP erneut versuchen.</p>"))
          close(client)
          cont.resume(returning: query)
          return
        }
        cont.resume(throwing: OAuthError.message("Anmeldung nicht abgeschlossen (Zeit abgelaufen)."))
      }
    }
  }

  private static func respond(_ client: Int32, status: String, body: String) {
    let html = "<!doctype html><meta charset=utf-8><title>Mac MCP</title><body style=\"font-family:-apple-system;margin:3em\">\(body)</body>"
    let resp = "HTTP/1.1 \(status)\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(html.utf8.count)\r\nConnection: close\r\n\r\n\(html)"
    _ = resp.withCString { write(client, $0, strlen($0)) }
  }
}

// MARK: - Token-Socket für den Server

/// Der Server schickt {"service": "google"} und erhält {"access_token": "…"} oder {"error": "…"}.
final class TokenServer {
  private var listenFD: Int32 = -1
  private var acceptSource: DispatchSourceRead?
  private let queue = DispatchQueue(label: "macmcp.token")
  var log: ((String) -> Void)?

  func start() throws {
    let path = Paths.tokenSocket.path
    unlink(path)
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { throw OAuthError.message("Token-Socket: socket") }
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(path.utf8CString)
    guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else { close(fd); throw OAuthError.message("Socket-Pfad zu lang.") }
    withUnsafeMutableBytes(of: &addr.sun_path) { buf in bytes.withUnsafeBytes { buf.copyMemory(from: $0) } }
    let bound = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
    guard bound == 0 else { close(fd); throw OAuthError.message("Token-Socket: bind") }
    chmod(path, 0o600)
    guard listen(fd, 16) == 0 else { close(fd); throw OAuthError.message("Token-Socket: listen") }
    listenFD = fd
    let src = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
    src.setEventHandler { [weak self] in self?.accept() }
    src.resume()
    acceptSource = src
  }

  func stop() {
    acceptSource?.cancel()
    if listenFD >= 0 { close(listenFD) }
    unlink(Paths.tokenSocket.path)
  }

  private func accept() {
    let client = Darwin.accept(listenFD, nil, nil)
    guard client >= 0 else { return }
    var on: Int32 = 1
    setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
    Task.detached { [weak self] in
      defer { close(client) }
      guard let line = TokenServer.readLine(client),
            let req = try? JSONSerialization.jsonObject(with: line) as? [String: Any],
            let service = req["service"] as? String else { return }
      var reply: [String: Any]
      if let p = OAuthProvider.find(service) {
        do { reply = ["access_token": try await OAuthFlow.accessToken(p)] } catch {
          reply = ["error": error.localizedDescription]
          self?.log?("Token \(service): \(error.localizedDescription)")
        }
      } else {
        reply = ["error": "Unbekannter Dienst: \(service)"]
      }
      if var data = try? JSONSerialization.data(withJSONObject: reply) {
        data.append(0x0A)
        _ = data.withUnsafeBytes { write(client, $0.baseAddress, data.count) }
      }
    }
  }

  private static func readLine(_ fd: Int32) -> Data? {
    var data = Data()
    var byte: UInt8 = 0
    while data.count < 4096 {
      if read(fd, &byte, 1) <= 0 { return nil }
      if byte == 0x0A { return data }
      data.append(byte)
    }
    return nil
  }
}
