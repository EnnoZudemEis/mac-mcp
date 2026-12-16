import SwiftUI

@main
struct MacMCPApp: App {
  @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
  @StateObject private var state = AppState.shared

  var body: some Scene {
    MenuBarExtra {
      MenuContent()
        .environmentObject(state)
        .environmentObject(state.permissions)
    } label: {
      MenuBarIcon()
        .environmentObject(state)
        .environmentObject(state.permissions)
    }

    Window("Mac MCP einrichten", id: "setup") {
      SetupView()
        .environmentObject(state)
        .environmentObject(state.permissions)
    }
    .windowResizability(.contentSize)
    .defaultPosition(.center)
  }
}

/// Symbol in der Menüleiste. Öffnet beim ersten Start automatisch die Einrichtung.
struct MenuBarIcon: View {
  @EnvironmentObject var state: AppState
  @EnvironmentObject var permissions: Permissions
  @Environment(\.openWindow) private var openWindow

  var body: some View {
    Image(systemName: state.serverRunning && permissions.allRequiredGranted
          ? "point.3.filled.connected.trianglepath.dotted" : "exclamationmark.triangle")
      .task {
        try? await Task.sleep(nanoseconds: 800_000_000)
        if !Settings.onboardingDone {
          NSApp.activate(ignoringOtherApps: true)
          openWindow(id: "setup")
        }
      }
  }
}

struct MenuContent: View {
  @EnvironmentObject var state: AppState
  @EnvironmentObject var permissions: Permissions
  @Environment(\.openWindow) private var openWindow

  var body: some View {
    if let err = state.serverError {
      Text("Server-Fehler: \(err)")
    } else {
      Text(state.sessions == 0 ? "Bereit · kein Client verbunden"
           : "Aktiv · \(state.sessions) Client\(state.sessions == 1 ? "" : "s") verbunden")
    }
    if !permissions.allRequiredGranted {
      Text("⚠︎ Freigaben unvollständig")
    }
    Text("Version \(Paths.version)").foregroundStyle(.secondary)
    Divider()
    Button("Einrichtung & Freigaben …") {
      NSApp.activate(ignoringOtherApps: true)
      openWindow(id: "setup")
    }
    Button("Nach Updates suchen …") { state.updater.checkForUpdates(nil) }
    Button("Änderungsprotokoll öffnen") { state.openAuditLog() }
    Button("Server-Protokoll öffnen") { state.openLog() }
    Divider()
    Toggle("Nur lesen (keine Änderungen, kein Senden)", isOn: Binding(
      get: { state.readOnly }, set: { state.setReadOnly($0) }))
    Toggle("Vor Senden und Löschen nachfragen", isOn: Binding(
      get: { state.confirmDestructive }, set: { state.setConfirmDestructive($0) }))
    if state.alwaysAllowedCount > 0 {
      Button("„Immer erlauben“ zurücksetzen (\(state.alwaysAllowedCount))") { state.resetAlwaysAllowed() }
    }
    Toggle("Mail, Notizen, Kontakte bei Bedarf starten", isOn: Binding(
      get: { state.autoLaunch }, set: { state.setAutoLaunch($0) }))
    Toggle("Bei Anmeldung starten", isOn: Binding(
      get: { state.launchAtLogin }, set: { state.setLaunchAtLogin($0) }))
    Divider()
    Button("Deinstallieren …") { state.uninstall() }
    Button("Beenden") { NSApp.terminate(nil) }.keyboardShortcut("q")
  }
}
