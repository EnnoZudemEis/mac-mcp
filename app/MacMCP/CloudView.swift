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
  @EnvironmentObject var state: AppState
  @State private var input: [CloudToken: String] = [:]
  @State private var saved: Set<CloudToken> = Set(CloudToken.allCases.filter { $0.value != nil })

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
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
      Text("Mit Token erscheinen die Tools des Dienstes für neue Verbindungen. Anfragen gehen direkt an den Dienst; das Token liegt im Schlüsselbund.")
        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
  }
}
