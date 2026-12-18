import SwiftUI

/// Einrichtungsfenster: 1. Freigaben, 2. Clients eintragen.
struct SetupView: View {
  @EnvironmentObject var state: AppState
  @EnvironmentObject var permissions: Permissions
  @Environment(\.dismissWindow) private var dismissWindow
  private let timer = Timer.publish(every: 2, on: .main, in: .common).autoconnect()

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      HStack(spacing: 12) {
        Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 64, height: 64)
        VStack(alignment: .leading) {
          Text("Mac MCP").font(.title2.bold())
          Text("Gibt Claude Zugriff auf Mail, Erinnerungen, Notizen, Kalender, Kontakte und Dateien – lokal auf diesem Mac.")
            .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
      }

      GroupBox {
        VStack(alignment: .leading, spacing: 8) {
          ForEach(permissions.required) { item in
            HStack {
              statusIcon(item.state)
              VStack(alignment: .leading, spacing: 1) {
                Text(item.title)
                Text(item.state == .granted ? item.detail : item.state.label)
                  .font(.caption).foregroundStyle(.secondary)
              }
              Spacer()
              if item.state != .granted {
                Button(item.state == .denied ? "Einstellungen …" : "Erlauben") {
                  Task { await permissions.request(item) }
                }
              }
            }
          }
          HStack {
            Spacer()
            Button("Alle fehlenden erlauben") { Task { await permissions.requestAllMissing() } }
              .disabled(permissions.allRequiredGranted)
          }
        }.padding(6)
      } label: {
        Label("1. Freigaben", systemImage: "lock.shield")
      }

      GroupBox {
        VStack(alignment: .leading, spacing: 8) {
          ForEach(permissions.optionalItems) { item in
            HStack {
              statusIcon(item.state, optional: true)
              VStack(alignment: .leading, spacing: 1) {
                Text(item.title)
                Text(item.detail).font(.caption).foregroundStyle(.secondary)
              }
              Spacer()
              if item.state != .granted {
                Button(item.state == .denied || { if case .fullDisk = item.kind { return true }; return false }()
                       ? "Einstellungen …" : "Erlauben") {
                  Task { await permissions.request(item) }
                }
              }
            }
          }
          Text("Nach Festplattenvollzugriff oder Bildschirmaufnahme Mac MCP einmal beenden und neu öffnen.")
            .font(.caption).foregroundStyle(.secondary)
        }.padding(6)
      } label: {
        Label("Optional", systemImage: "plus.circle")
      }

      GroupBox {
        VStack(alignment: .leading, spacing: 8) {
          ForEach(state.clients.filter { $0.installed || $0.configured }) { client in
            HStack {
              Image(systemName: client.configured ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(client.configured ? .green : .secondary)
              VStack(alignment: .leading, spacing: 1) {
                Text(client.name)
                Text(!client.installed ? "Nicht gefunden" : client.configured ? "Eingetragen" : "Nicht eingetragen")
                  .font(.caption).foregroundStyle(.secondary)
              }
              Spacer()
              Button { state.copySnippet(client) } label: { Image(systemName: "doc.on.doc") }
                .buttonStyle(.borderless)
                .help(L("Konfiguration kopieren (zum Selbst-Einfügen)"))
              if client.configured {
                Button("Austragen") { state.remove(client) }
              } else {
                Button("Eintragen") { state.configure(client) }
              }
            }
          }
          let missing = state.clients.filter { !$0.installed && !$0.configured }.map(\.name)
          if !missing.isEmpty {
            Text(L("Nicht gefunden: \(missing.joined(separator: ", "))"))
              .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          }
          if let msg = state.clientMessage {
            Text(msg).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          }
        }.padding(6)
      } label: {
        Label("2. In Claude und andere Clients eintragen", systemImage: "link")
      }

      GroupBox {
        ReadinessView()
          .environmentObject(state.activity)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(6)
      } label: {
        Label("3. Loslegen", systemImage: "sparkles")
      }

      HStack {
        Text(permissions.allRequiredGranted ? "Alles bereit." : "Ohne Freigaben funktionieren die jeweiligen Tools nicht.")
          .font(.caption).foregroundStyle(.secondary)
        Spacer()
        Button("Fertig") {
          Settings.onboardingDone = true
          dismissWindow(id: "setup")
        }.keyboardShortcut(.defaultAction)
      }
    }
    .padding(22)
    .frame(width: 520)
    .onAppear { permissions.refresh(); state.refreshClients() }
    .onReceive(timer) { _ in permissions.refresh() }  // Änderungen in den Systemeinstellungen übernehmen
  }

  @ViewBuilder private func statusIcon(_ s: PermissionState, optional: Bool = false) -> some View {
    switch s {
    case .granted: Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
    case .denied: Image(systemName: "xmark.circle.fill").foregroundStyle(.red)
    default:
      if optional { Image(systemName: "circle").foregroundStyle(.secondary) }
      else { Image(systemName: "questionmark.circle").foregroundStyle(.orange) }
    }
  }
}
