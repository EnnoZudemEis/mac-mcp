import SwiftUI

enum MainTab: Hashable { case setup, activity, live, settings }

/// Hauptfenster. Enthält alle Menüeinträge, damit die App auch bedienbar bleibt,
/// wenn macOS das Symbol in einer vollen Menüleiste ausblendet.
struct MainView: View {
  @EnvironmentObject var state: AppState
  @State private var contentHeight: CGFloat = 600

  /// Platz für den Inhalt ohne Titelleiste und Reiter. Auf kleinen Displays wird gescrollt.
  private var maxHeight: CGFloat { (NSScreen.main?.visibleFrame.height ?? 800) - 90 }

  var body: some View {
    VStack(spacing: 0) {
      Picker("Bereich", selection: $state.tab) {
        Text("Einrichtung").tag(MainTab.setup)
        Text("Aktivität").tag(MainTab.activity)
        Text("Live").tag(MainTab.live)
        Text("Einstellungen").tag(MainTab.settings)
      }
      .pickerStyle(.segmented).labelsHidden().fixedSize()
      .padding(.top, 14)

      ScrollView {
        Group {
          switch state.tab {
          case .setup: SetupView()
          case .activity: ActivityView().environmentObject(state.activity)
          case .live: LiveSettingsView()
          case .settings: SettingsView()
          }
        }
        .background(GeometryReader { geo in
          Color.clear
            .onAppear { contentHeight = geo.size.height }
            .onChange(of: geo.size.height) { _, height in contentHeight = height }
        })
      }
      .frame(width: 520, height: min(contentHeight, maxHeight))
    }
  }
}

struct SettingsView: View {
  @EnvironmentObject var state: AppState

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      VStack(alignment: .leading, spacing: 2) {
        StatusItems()
      }

      GroupBox {
        VStack(alignment: .leading, spacing: 8) {
          SettingsItems()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(6)
      } label: {
        Label("Einstellungen", systemImage: "gearshape")
      }

      GroupBox {
        PrivacyView()
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(6)
      } label: {
        Label("Pause und Privatsphäre", systemImage: "eye.slash")
      }

      GroupBox {
        ModulesView()
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(6)
      } label: {
        Label("Bereiche (Tool-Profil)", systemImage: "square.grid.2x2")
      }

      GroupBox {
        WriteAccessView()
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(6)
      } label: {
        Label("Schreibrechte", systemImage: "pencil.and.outline")
      }

      GroupBox {
        CloudView()
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(6)
      } label: {
        Label("Cloud-Dienste", systemImage: "cloud")
      }

      GroupBox {
        HttpAccessView()
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(6)
      } label: {
        Label("HTTP-Zugang (für Clients ohne stdio)", systemImage: "network")
      }

      GroupBox {
        VStack(alignment: .leading, spacing: 8) {
          MaintenanceItems()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(6)
      } label: {
        Label("Updates und Protokolle", systemImage: "doc.text")
      }

      Text("Symbol in der Menüleiste nicht sichtbar? Mac MCP einfach erneut öffnen, z. B. über Spotlight. Dann erscheint dieses Fenster.")
        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)

      HStack {
        Button("Deinstallieren …") { state.uninstall() }
        Spacer()
        Button("Mac MCP beenden") { NSApp.terminate(nil) }
      }
    }
    .padding(22)
    .frame(width: 520)
  }
}

// MARK: - Gemeinsame Einträge für Menü und Fenster

struct StatusItems: View {
  @EnvironmentObject var state: AppState
  @EnvironmentObject var permissions: Permissions

  var body: some View {
    if let err = state.serverError {
      Text("Server-Fehler: \(err)")
    } else {
      Text(state.sessions == 0 ? L("Bereit · kein Client verbunden")
           : state.sessions == 1 ? L("Aktiv · 1 Client verbunden") : L("Aktiv · \(state.sessions) Clients verbunden"))
    }
    if !permissions.allRequiredGranted {
      Text("⚠︎ Freigaben unvollständig")
    }
    Text("Version \(Paths.version)").foregroundStyle(.secondary)
  }
}

struct MaintenanceItems: View {
  @EnvironmentObject var state: AppState

  var body: some View {
    Button("Nach Updates suchen …") { state.updater.checkForUpdates(nil) }
    Button("Änderungsprotokoll öffnen") { state.openAuditLog() }
    Button("Server-Protokoll öffnen") { state.openLog() }
  }
}

struct SettingsItems: View {
  @EnvironmentObject var state: AppState

  var body: some View {
    if state.readOnly {
      Text("Nur lesen aktiv: Claude kann nichts ändern oder senden.")
    } else {
      Button("Not-Aus: alle Schreibzugriffe stoppen\(state.hotKeys ? "  (\(HotKeys.stopLabel))" : "")") { state.emergencyStop() }
    }
    Toggle("Nur lesen (keine Änderungen, kein Senden)", isOn: Binding(
      get: { state.readOnly }, set: { state.setReadOnly($0) }))
    Toggle("Vor Senden und Löschen nachfragen", isOn: Binding(
      get: { state.confirmDestructive }, set: { state.setConfirmDestructive($0) }))
    if state.alwaysAllowedCount > 0 {
      Button("„Immer erlauben“ zurücksetzen (\(state.alwaysAllowedCount))") { state.resetAlwaysAllowed() }
    }
    Toggle("Aktivitätsprotokoll (nur Metadaten, keine Inhalte)", isOn: Binding(
      get: { state.activityLog }, set: { state.setActivityLog($0) }))
    Toggle("Tastenkürzel: \(HotKeys.activityLabel) Aktivität, \(HotKeys.stopLabel) Not-Aus", isOn: Binding(
      get: { state.hotKeys }, set: { state.setHotKeys($0) }))
    Toggle("Mail, Notizen, Kontakte bei Bedarf starten", isOn: Binding(
      get: { state.autoLaunch }, set: { state.setAutoLaunch($0) }))
    Toggle("Bei Anmeldung starten", isOn: Binding(
      get: { state.launchAtLogin }, set: { state.setLaunchAtLogin($0) }))
  }
}

struct HttpAccessView: View {
  @EnvironmentObject var state: AppState
  @State private var copied = false

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Toggle("HTTP-Zugang auf diesem Mac einschalten", isOn: Binding(
        get: { state.httpEnabled }, set: { state.setHttpEnabled($0) }))
      if state.httpEnabled {
        Text(state.http.url).font(.system(.callout, design: .monospaced)).textSelection(.enabled)
        HStack {
          Button(copied ? "Kopiert" : "Token kopieren") {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(HttpToken.current(), forType: .string)
            copied = true
          }
          Button("Neues Token") { state.renewHttpToken(); copied = false }
        }
        Text("Clients senden das Token als „Authorization: Bearer …“. Erreichbar nur von diesem Mac (127.0.0.1).")
          .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      } else {
        Text("Standard ist der Zugang über stdio (Claude Code, Claude Desktop). HTTP nur einschalten, wenn ein Client das braucht.")
          .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      }
    }
  }
}
