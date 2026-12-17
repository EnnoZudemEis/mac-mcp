import Security
import SwiftUI

/// Persönliche Tokens für Cloud-Dienste im Schlüsselbund. Die App gibt sie nur an ihre eigenen Server-Prozesse weiter.
enum CloudToken: String, CaseIterable {
  case todoist, notion

  var label: String { self == .todoist ? "Todoist" : "Notion" }
  var envKey: String { self == .todoist ? "MAC_MCP_TODOIST_TOKEN" : "MAC_MCP_NOTION_TOKEN" }
  var hint: String {
    self == .todoist
      ? "Todoist › Einstellungen › Integrationen › Entwickler › API-Token"
      : "notion.so/profile/integrations › neue interne Integration › Token; dann Seiten mit der Integration teilen"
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
  private func connect(_ p: OAuthProvider) {
    busy = p.id
    message = nil
    Task { @MainActor in
      do {
        let account = try await OAuthFlow.connect(p)
        accounts[p.id] = account ?? "verbunden"
        message = "\(p.label) verbunden. Claude bitte neu starten bzw. mit /mcp neu verbinden."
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
    OAuthStore.load(p.id).map { (p.id, $0.account ?? "verbunden") } })
  @State private var busy: String?
  @State private var message: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      ForEach(OAuthProvider.all.filter(\.configured), id: \.id) { p in
        HStack(alignment: .firstTextBaseline) {
          VStack(alignment: .leading, spacing: 2) {
            HStack {
              Text(p.label).bold()
              Text(accounts[p.id].map { "verbunden: \($0)" } ?? "nicht verbunden").foregroundStyle(.secondary)
            }
            Text(p.detail).font(.caption).foregroundStyle(.secondary)
          }
          Spacer()
          if busy == p.id {
            ProgressView().controlSize(.small)
            Text("Anmeldung im Browser …").font(.caption)
          } else if accounts[p.id] != nil {
            Button("Trennen") { OAuthStore.save(p.id, nil); accounts[p.id] = nil; state.cloudTokensChanged() }
          } else {
            Button("Verbinden") { connect(p) }.disabled(busy != nil)
          }
        }
      }
      if let message { Text(message).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
      if OAuthProvider.all.contains(where: \.configured) { Divider() }
      ForEach(CloudToken.allCases, id: \.self) { t in
        VStack(alignment: .leading, spacing: 4) {
          HStack {
            Text(t.label).bold()
            Text(saved.contains(t) ? "verbunden" : "nicht verbunden").foregroundStyle(.secondary)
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
