import Security
import SwiftUI

/// Persönliche Tokens für Cloud-Dienste im Schlüsselbund. Die App gibt sie nur an ihre eigenen Server-Prozesse weiter.
enum CloudToken: String, CaseIterable {
  case todoist, notion

  var label: String { self == .todoist ? "Todoist" : "Notion" }
  var envKey: String { self == .todoist ? "MAC_MCP_TODOIST_TOKEN" : "MAC_MCP_NOTION_TOKEN" }
  var hint: String {
    self == .todoist
      ? L("Todoist › Einstellungen › Integrationen › Entwickler › API-Token")
      : L("notion.so/profile/integrations › neue interne Integration › Token; dann Seiten mit der Integration teilen")
  }
  private var service: String { "io.github.ennozudemeis.macmcp.\(rawValue)" }

  var value: String? {
    let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                            kSecAttrAccount as String: "token", kSecReturnData as String: true]
    var out: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
    return String(data: d, encoding: .utf8)
  }

  func save(_ token: String?) {
    let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                               kSecAttrAccount as String: "token"]
    SecItemDelete(base as CFDictionary)
    guard let token, !token.isEmpty else { return }
    var add = base
    add[kSecValueData as String] = Data(token.utf8)
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(add as CFDictionary, nil)
  }
}

struct CloudView: View {
  private func openInternetAccounts() {
    let urls = ["x-apple.systempreferences:com.apple.Internet-Accounts-Settings.extension",
                "x-apple.systempreferences:com.apple.preferences.internetaccounts"]
    for u in urls { if let url = URL(string: u), NSWorkspace.shared.open(url) { return } }
    NSWorkspace.shared.open(URL(fileURLWithPath: "/System/Applications/System Settings.app"))
  }

  private func connect(_ p: OAuthProvider) {
    busy = p.id
    message = nil
    Task { @MainActor in
      do {
        let account = try await OAuthFlow.connect(p)
        accounts[p.id] = account ?? L("verbunden")
        message = L("\(p.label) verbunden. Claude bitte neu starten bzw. mit /mcp neu verbinden.")
        state.cloudTokensChanged()
      } catch {
        message = error.localizedDescription
      }
      busy = nil
    }
  }

  @EnvironmentObject var state: AppState
  @State private var input: [CloudToken: String] = [:]
  @State private var saved: Set<CloudToken> = Set(CloudToken.allCases.filter { $0.value != nil })

  @State private var accounts: [String: String] = Dictionary(uniqueKeysWithValues: OAuthProvider.all.compactMap { p in
    OAuthStore.load(p.id).map { (p.id, $0.account ?? L("verbunden")) } })
  @State private var busy: String?
  @State private var message: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(OAuthProvider.all, id: \.id) { p in
        VStack(alignment: .leading, spacing: 4) {
          HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
              HStack {
                Text(p.label).bold()
                Text(!p.configured ? L("noch nicht verfügbar") : accounts[p.id].map { L("verbunden: \($0)") } ?? L("nicht verbunden"))
                  .foregroundStyle(.secondary)
              }
              Text(p.detail).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            if !p.configured {
              EmptyView()
            } else if busy == p.id {
              ProgressView().controlSize(.small)
              Text("Anmeldung im Browser …").font(.caption)
            } else if accounts[p.id] != nil {
              Button("Trennen") { OAuthStore.save(p.id, nil); accounts[p.id] = nil; state.cloudTokensChanged() }
            } else {
              Button("Verbinden") { connect(p) }.disabled(busy != nil)
            }
          }
          if p.configured && !p.verified {
            Label(p.limits, systemImage: "exclamationmark.triangle")
              .font(.caption).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
          }
          if !p.configured || !p.verified {
            Text("Ohne Anmeldung: \(p.alternative)")
              .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          }
        }
      }
      HStack {
        Button("Internetaccounts öffnen") { openInternetAccounts() }
        Text("Gmail, Outlook, Exchange u. a. dort hinzufügen: Mac MCP nutzt sie dann über Mail und Kalender.")
          .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      }
      if let message { Text(message).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
      Divider()
      ForEach(CloudToken.allCases, id: \.self) { t in
        VStack(alignment: .leading, spacing: 4) {
          HStack {
            Text(t.label).bold()
            Text(saved.contains(t) ? L("verbunden") : L("nicht verbunden")).foregroundStyle(.secondary)
            Spacer()
            if saved.contains(t) {
              Button("Entfernen") { t.save(nil); saved.remove(t); state.cloudTokensChanged() }
            }
          }
          if !saved.contains(t) {
            HStack {
              SecureField("Token", text: Binding(get: { input[t] ?? "" }, set: { input[t] = $0 }))
              Button("Speichern") {
                t.save(input[t]?.trimmingCharacters(in: .whitespacesAndNewlines))
                input[t] = ""
                if t.value != nil { saved.insert(t) }
                state.cloudTokensChanged()
              }.disabled((input[t] ?? "").isEmpty)
            }
            Text(t.hint).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          }
        }
      }
      Text("Verbundene Dienste erscheinen bei neuen Verbindungen (Client neu starten). Anfragen gehen direkt an den Dienst; Anmeldungen und Tokens liegen im Schlüsselbund.")
        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
  }
}
