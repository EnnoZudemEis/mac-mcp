import AppKit
import ServiceManagement
import Sparkle
import SwiftUI

@MainActor
final class AppState: ObservableObject {
  static let shared = AppState()

  @Published var serverRunning = false
  @Published var serverError: String?
  @Published var sessions = 0
  @Published var clients: [MCPClient] = []
  @Published var launchAtLogin = SMAppService.mainApp.status == .enabled
  @Published var readOnly = Settings.readOnly
  @Published var autoLaunch = Settings.autoLaunch
  @Published var confirmDestructive = Settings.confirmDestructive
  @Published var alwaysAllowedCount = Settings.alwaysAllowed.count
  @Published var readOnlyModules = Set(Settings.readOnlyModules)
  @Published var enabledModules = Settings.enabledModules.map(Set.init)
  @Published var writeCalendars = Settings.writeCalendars.map(Set.init)
  @Published var writeReminderLists = Settings.writeReminderLists.map(Set.init)
  @Published var clientMessage: String?
  @Published var tab = MainTab.setup

  /// Wird vom Menüleisten-Symbol gesetzt (siehe MenuBarIcon).
  var openMainWindow: (() -> Void)?

  let permissions = Permissions()
  let server = ServerHost()
  let http = HttpHost()
  let tokens = TokenServer()
  @Published var httpEnabled = Settings.httpEnabled
  let confirm = ConfirmServer()
  let events = EventServer()
  let activity = ActivityStore()
  @Published var activityLog = Settings.activityLog
  @Published var pausedUntil = Settings.pausedUntil
  @Published var privacy = Settings.privacy
  private var pauseTimer: Timer?
  /// Freigaben, die laut Aktivitätsprotokoll gerade fehlen (PermissionItem.id), für Menü und Hinweise.
  @Published var missingPermissions: [String] = []
  @Published var hotKeys = Settings.hotKeys
  /// Offener Bestätigungsdialog (Live-Ansichten zeigen ihn und können ihn beantworten).
  @Published var pendingConfirmation: PendingConfirmation?
  private var lastPermissionNotice: [String: Date] = [:]
  /// Startet in startup() (nicht schon beim Anlegen), damit z. B. `--render-live` ohne Updater läuft.
  lazy var updater = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil)

  var needsSetup: Bool {
    !Settings.onboardingDone || !permissions.allRequiredGranted || !clients.contains { $0.installed && $0.configured }
  }

  func startup() {
    _ = updater
    server.onSessionsChanged = { [weak self] n in self?.sessions = n }
    do {
      try server.start()
      serverRunning = true
    } catch {
      serverError = error.localizedDescription
    }
    confirm.log = { [weak self] msg in self?.server.log(msg) }
    do {
      try confirm.start()
    } catch {
      // Ohne Bestätigungs-Socket lehnt der Server destruktive Aktionen ab (fail closed).
      server.log("Bestätigungsdialog nicht verfügbar: \(error.localizedDescription)")
    }
    writePolicy()
    schedulePauseEnd()
    applyHotKeys()
    events.onEvent = { [weak self] ev in
      self?.activity.append(ev)
      LiveFeed.shared.append(ev)
      if ev.error == "permission" { self?.permissionFailed(ev) }
    }
    activity.load()
    LiveFeed.shared.load(activity.events)
    do { try events.start() } catch { server.log("Aktivitätsprotokoll nicht verfügbar: \(error.localizedDescription)") }
    tokens.log = { [weak self] msg in self?.server.log(msg) }
    do { try tokens.start() } catch { server.log("Token-Socket nicht verfügbar: \(error.localizedDescription)") }
    http.onLog = { [weak self] msg in self?.server.log(msg) }
    http.start()
    LiveWindowManager.shared.restore()
    permissions.refresh()
    refreshClients()
    if !Settings.onboardingDone {
      // Beim ersten Start automatisch bei Anmeldung starten.
      setLaunchAtLogin(true)
    }
  }

  func showWindow(_ tab: MainTab) {
    self.tab = tab
    NSApp.activate(ignoringOtherApps: true)
    openMainWindow?()
  }

  func shutdown() {
    http.stop()
    tokens.stop()
    confirm.stop()
    events.stop()
    server.stop()
  }

  func refreshClients() { clients = ClientSetup.detect() }

  func configure(_ client: MCPClient) {
    do {
      try ClientSetup.install(client.kind)
      clientMessage = L("\(client.name): eingetragen. \(client.note)")
    } catch {
      clientMessage = "\(client.name): \(error.localizedDescription)"
    }
    refreshClients()
  }

  func copySnippet(_ client: MCPClient) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(ClientSetup.snippet(client.kind), forType: .string)
    clientMessage = L("\(client.name): Eintrag kopiert. In \(ClientSetup.configFile(client.kind).path) einfügen.")
  }

  func remove(_ client: MCPClient) {
    ClientSetup.uninstall(client.kind)
    clientMessage = L("\(client.name): ausgetragen.")
    refreshClients()
  }

  func setLaunchAtLogin(_ on: Bool) {
    do {
      if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
    } catch {
      NSLog("Login-Item: \(error.localizedDescription)")
    }
    launchAtLogin = SMAppService.mainApp.status == .enabled
  }

  func setReadOnly(_ on: Bool) {
    Settings.readOnly = on
    readOnly = on
    settingsChanged()
  }

  /// Der HTTP-Server läuft dauerhaft; nach geänderten Einstellungen neu starten, damit sie dort sofort gelten.
  private func settingsChanged() {
    if Settings.httpEnabled { http.restart() }
  }

  func cloudTokensChanged() { settingsChanged() }

  func setHttpEnabled(_ on: Bool) {
    Settings.httpEnabled = on
    httpEnabled = on
    if on { http.start() } else { http.stop() }
  }

  /// Neues Token: alte Verbindungen werden ungültig.
  func renewHttpToken() {
    _ = HttpToken.renew()
    settingsChanged()
  }

  /// Not-Aus: sofort „Nur lesen“ und alle laufenden Server beenden, damit keine schreibende Aktion mehr läuft.
  /// Clients verbinden sich neu und bekommen nur noch lesende Tools. Aufheben über den Schalter „Nur lesen“.
  func emergencyStop() {
    setReadOnly(true)
    ConfirmServer.resetSessionAllowed()
    server.log("Not-Aus: alle Schreibzugriffe gestoppt, Sitzungen beendet")
    server.terminateSessions()
  }

  func setAutoLaunch(_ on: Bool) {
    Settings.autoLaunch = on
    autoLaunch = on
    settingsChanged()
  }

  /// Gilt ab der nächsten Client-Verbindung; der Socket bleibt offen, damit laufende Sitzungen nicht ins Leere senden.
  func setActivityLog(_ on: Bool) {
    Settings.activityLog = on
    activityLog = on
    settingsChanged()
  }

  // MARK: Pause und Privatmodus (wirken sofort über die Richtlinien-Datei)

  var isPaused: Bool { (pausedUntil ?? .distantPast) > Date() }

  /// Pausiert den Zugriff für alle Clients. nil = bis morgen früh (6 Uhr).
  func pause(minutes: Int?) {
    let until: Date
    if let m = minutes {
      until = Date().addingTimeInterval(TimeInterval(m * 60))
    } else {
      let cal = Calendar.current
      let tomorrow = cal.date(byAdding: .day, value: 1, to: cal.startOfDay(for: Date()))!
      until = cal.date(bySettingHour: 6, minute: 0, second: 0, of: tomorrow)!
    }
    pausedUntil = until
    Settings.pausedUntil = until
    writePolicy()
    schedulePauseEnd()
    server.log("Pause bis \(until.formatted(date: .omitted, time: .shortened))")
  }

  func resume() {
    pausedUntil = nil
    Settings.pausedUntil = nil
    writePolicy()
    pauseTimer?.invalidate()
    server.log("Pause beendet")
  }

  func setPrivacy(_ p: PrivacyExclusions) {
    privacy = p
    Settings.privacy = p
    writePolicy()
  }

  private func writePolicy() {
    PolicyFile.write(pausedUntil: pausedUntil, privacy: privacy)
  }

  /// Hebt die Anzeige „pausiert“ zum Ende der Pause auf (der Server prüft die Zeit selbst).
  private func schedulePauseEnd() {
    pauseTimer?.invalidate()
    guard let until = pausedUntil else { return }
    if until <= Date() { resume(); return }
    let t = Timer(fire: until, interval: 0, repeats: false) { [weak self] _ in
      Task { @MainActor in self?.resume() }
    }
    RunLoop.main.add(t, forMode: .common)
    pauseTimer = t
  }

  // MARK: Fehlende Freigaben (Ein-Klick-Lösung)

  private func permissionFailed(_ ev: ToolEvent) {
    guard let id = PermissionFix.itemID(tool: ev.tool, module: ev.module) else { return }
    permissions.refresh()
    guard let item = permissions.items.first(where: { $0.id == id }), item.state != .granted else { return }
    if !missingPermissions.contains(id) { missingPermissions.append(id) }
    // Höchstens eine Mitteilung pro Freigabe alle 10 Minuten.
    if let last = lastPermissionNotice[id], Date().timeIntervalSince(last) < 600 { return }
    lastPermissionNotice[id] = Date()
    PermissionFix.notify(item: item, client: ev.client)
  }

  /// Öffnet die passende Freigabe (Systemdialog oder Systemeinstellungen).
  func fixPermission(_ id: String) {
    guard let item = permissions.items.first(where: { $0.id == id }) else { return }
    NSApp.activate(ignoringOtherApps: true)
    Task {
      await permissions.request(item)
      permissions.refresh()
      missingPermissions.removeAll { pid in permissions.items.first { $0.id == pid }?.state == .granted }
    }
  }

  func permissionTitle(_ id: String) -> String {
    permissions.items.first { $0.id == id }?.title ?? id
  }

  func setHotKeys(_ on: Bool) {
    Settings.hotKeys = on
    hotKeys = on
    applyHotKeys()
  }

  private func applyHotKeys() {
    if hotKeys {
      HotKeys.shared.enable(
        activity: { [weak self] in self?.showWindow(.activity) },
        emergencyStop: { [weak self] in
          guard let self, !self.readOnly else { return }
          self.emergencyStop()
          NSSound.beep()
        })
    } else {
      HotKeys.shared.disable()
    }
  }

  func clearActivity() {
    EventServer.deleteAll()
    activity.clear()
  }

  func setConfirmDestructive(_ on: Bool) {
    Settings.confirmDestructive = on
    confirmDestructive = on
  }

  /// Schreibrechte für einen Bereich (gilt ab der nächsten Client-Verbindung).
  func setModuleWritable(_ module: String, _ on: Bool) {
    if on { readOnlyModules.remove(module) } else { readOnlyModules.insert(module) }
    Settings.readOnlyModules = readOnlyModules.sorted()
    settingsChanged()
  }

  /// Tool-Profil: nil = alle Bereiche (gilt ab der nächsten Client-Verbindung).
  func setEnabledModules(_ ids: Set<String>?) {
    enabledModules = ids
    Settings.enabledModules = ids.map { $0.sorted() }
    settingsChanged()
  }

  /// nil = alle Kalender bzw. Listen; sonst nur die angegebenen IDs.
  func setWriteCalendars(_ ids: Set<String>?) {
    writeCalendars = ids
    Settings.writeCalendars = ids.map { $0.sorted() }
    settingsChanged()
  }

  func setWriteReminderLists(_ ids: Set<String>?) {
    writeReminderLists = ids
    Settings.writeReminderLists = ids.map { $0.sorted() }
    settingsChanged()
  }

  func resetAlwaysAllowed() {
    ConfirmServer.resetSessionAllowed()
    Settings.alwaysAllowed = []
    alwaysAllowedCount = 0
  }

  func openAuditLog() {
    if !FileManager.default.fileExists(atPath: Paths.auditLog.path) {
      FileManager.default.createFile(atPath: Paths.auditLog.path, contents: nil, attributes: [.posixPermissions: 0o600])
    }
    NSWorkspace.shared.open(Paths.auditLog)
  }

  func openLog() {
    if !FileManager.default.fileExists(atPath: Paths.serverLog.path) { server.log("Protokoll angelegt") }
    NSWorkspace.shared.open(Paths.serverLog)
  }

  /// Entfernt Client-Einträge, Login-Item, Daten und die App selbst.
  func uninstall() {
    NSApp.activate(ignoringOtherApps: true)
    let alert = NSAlert()
    alert.messageText = L("Mac MCP deinstallieren?")
    alert.informativeText = L("Die Einträge in allen MCP-Clients (Claude, Cursor, VS Code …), der Start bei Anmeldung, die Protokolle und die App selbst werden entfernt. Die macOS-Freigaben lassen sich danach in den Systemeinstellungen löschen.")
    alert.addButton(withTitle: L("Deinstallieren"))
    alert.addButton(withTitle: L("Abbrechen"))
    alert.alertStyle = .warning
    guard alert.runModal() == .alertFirstButtonReturn else { return }

    for kind in MCPClient.Kind.allCases where ClientSetup.isConfigured(kind) { ClientSetup.uninstall(kind) }
    try? SMAppService.mainApp.unregister()
    server.stop()
    try? FileManager.default.removeItem(at: Paths.supportDir)
    try? FileManager.default.removeItem(at: Paths.logDir)
    if let domain = Bundle.main.bundleIdentifier { UserDefaults.standard.removePersistentDomain(forName: domain) }
    NSWorkspace.shared.recycle([Paths.bundle]) { _, _ in
      DispatchQueue.main.async { NSApp.terminate(nil) }
    }
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
  func applicationDidFinishLaunching(_ notification: Notification) {
    // Entwicklerhilfe: Live-Ansichten mit Beispieldaten als PNG zeichnen, ohne Server zu starten.
    if let i = CommandLine.arguments.firstIndex(of: "--render-live"), i + 1 < CommandLine.arguments.count {
      MainActor.assumeIsolated { LiveSnapshot.run(to: URL(fileURLWithPath: CommandLine.arguments[i + 1])) }
      exit(0)
    }
    PermissionFix.setUp(delegate: self)
    Task { @MainActor in AppState.shared.startup() }
  }

  /// Erneutes Öffnen (Spotlight, Programme-Ordner) zeigt das Fenster, auch wenn das Symbol verdeckt ist.
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    MainActor.assumeIsolated {
      let state = AppState.shared
      guard state.openMainWindow != nil else { return true }
      state.showWindow(Settings.onboardingDone && state.permissions.allRequiredGranted ? .settings : .setup)
      return false
    }
  }

  func applicationWillTerminate(_ notification: Notification) {
    MainActor.assumeIsolated { AppState.shared.shutdown() }
  }
}
