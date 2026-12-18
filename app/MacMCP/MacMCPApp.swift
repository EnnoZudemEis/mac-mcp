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

    Window("Mac MCP", id: "setup") {
      MainView()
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
    Image(systemName: !(state.serverRunning && permissions.allRequiredGranted) ? "exclamationmark.triangle"
          : state.isPaused ? "pause.circle" : "point.3.filled.connected.trianglepath.dotted")
      .task {
        // openWindow gibt es nur in Views; so kann auch der AppDelegate das Fenster öffnen.
        state.openMainWindow = { openWindow(id: "setup") }
        try? await Task.sleep(nanoseconds: 800_000_000)
        if !Settings.onboardingDone { state.showWindow(.setup) }
      }
  }
}

struct MenuContent: View {
  @EnvironmentObject var state: AppState

  var body: some View {
    StatusItems()
    ForEach(state.missingPermissions, id: \.self) { id in
      Button("⚠︎ Freigabe fehlt: \(state.permissionTitle(id)) – beheben …") { state.fixPermission(id) }
    }
    PauseItems()
    Divider()
    Button("Einrichtung & Freigaben …") { state.showWindow(.setup) }
    LiveMenu()
    Button("Aktivität …\(state.hotKeys ? "  \(HotKeys.activityLabel)" : "")") { state.showWindow(.activity) }
    MaintenanceItems()
    Divider()
    SettingsItems()
    Button("Bereiche und Schreibrechte …") { state.showWindow(.settings) }
    Divider()
    Button("Deinstallieren …") { state.uninstall() }
    Button("Beenden") { NSApp.terminate(nil) }.keyboardShortcut("q")
  }
}
