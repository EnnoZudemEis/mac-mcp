import AppKit
import SwiftUI

/// Pause: im Menü und im Fenster gleich.
struct PauseItems: View {
  @EnvironmentObject var state: AppState

  var body: some View {
    if state.isPaused, let until = state.pausedUntil {
      Text("⏸ Pausiert bis \(until.formatted(date: Calendar.current.isDateInToday(until) ? .omitted : .abbreviated, time: .shortened))")
      Button("Pause beenden") { state.resume() }
    } else {
      Menu("Zugriff pausieren") {
        Button("15 Minuten") { state.pause(minutes: 15) }
        Button("30 Minuten") { state.pause(minutes: 30) }
        Button("1 Stunde") { state.pause(minutes: 60) }
        Button("Bis morgen früh") { state.pause(minutes: nil) }
      }
    }
  }
}

/// Privatmodus: Mailordner, Notizordner, Ordner und Kontakte, die Claude nie zu sehen bekommt.
struct PrivacyView: View {
  @EnvironmentObject var state: AppState

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 10) {
        if state.isPaused, let until = state.pausedUntil {
          Label("Pausiert bis \(until.formatted(date: .omitted, time: .shortened))", systemImage: "pause.circle.fill")
            .foregroundStyle(.orange)
          Button("Pause beenden") { state.resume() }
        } else {
          Text("Zugriff pausieren:")
          Button("30 Min.") { state.pause(minutes: 30) }
          Button("1 Std.") { state.pause(minutes: 60) }
          Button("Bis morgen") { state.pause(minutes: nil) }
        }
      }

      ExclusionList(title: L("Mailordner"), placeholder: L("z. B. Privat"), items: binding(\.mailFolders))
      ExclusionList(title: L("Notizordner"), placeholder: L("z. B. Tagebuch"), items: binding(\.noteFolders))
      ExclusionList(title: L("Ordner auf dem Mac"), placeholder: L("~/Finanzen"), items: binding(\.paths), pickFolder: true)
      ExclusionList(title: L("Kontakte"), placeholder: L("Vor- und Nachname"), items: binding(\.contacts))

      Text("Ausgeschlossene Einträge tauchen in keinem Ergebnis auf, auch nicht in Suche und Tagesüberblick. Gezielte Zugriffe darauf lehnt Mac MCP ab. Gilt sofort, auch für verbundene Clients.")
        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
  }

  private func binding(_ key: WritableKeyPath<PrivacyExclusions, [String]>) -> Binding<[String]> {
    Binding(get: { state.privacy[keyPath: key] }, set: { v in
      var p = state.privacy
      p[keyPath: key] = v
      state.setPrivacy(p)
    })
  }
}

private struct ExclusionList: View {
  let title: String
  let placeholder: String
  @Binding var items: [String]
  var pickFolder = false
  @State private var draft = ""

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(title).font(.callout.weight(.medium))
      if !items.isEmpty {
        FlowRow(items: items) { item in
          HStack(spacing: 4) {
            Text(item).lineLimit(1)
            Button { items.removeAll { $0 == item } } label: { Image(systemName: "xmark.circle.fill") }
              .buttonStyle(.plain).foregroundStyle(.secondary)
              .help("\(item) wieder freigeben")
          }
          .padding(.horizontal, 8).padding(.vertical, 3)
          .background(Capsule().fill(Color.secondary.opacity(0.15)))
        }
      }
      HStack {
        TextField(placeholder, text: $draft).textFieldStyle(.roundedBorder).onSubmit(add)
        Button("Hinzufügen", action: add).disabled(draft.trimmingCharacters(in: .whitespaces).isEmpty)
        if pickFolder { Button("Wählen …", action: choose) }
      }
    }
  }

  private func add() {
    let v = draft.trimmingCharacters(in: .whitespaces)
    guard !v.isEmpty, !items.contains(v) else { draft = ""; return }
    items.append(v)
    draft = ""
  }

  private func choose() {
    let panel = NSOpenPanel()
    panel.canChooseFiles = false
    panel.canChooseDirectories = true
    panel.allowsMultipleSelection = true
    panel.prompt = L("Ausschließen")
    guard panel.runModal() == .OK else { return }
    let home = FileManager.default.homeDirectoryForCurrentUser.path
    for url in panel.urls {
      let p = url.path.hasPrefix(home + "/") ? "~" + url.path.dropFirst(home.count) : url.path
      if !items.contains(p) { items.append(p) }
    }
  }
}

/// Einfacher Zeilenumbruch für Marken.
private struct FlowRow<Content: View>: View {
  let items: [String]
  @ViewBuilder let content: (String) -> Content

  var body: some View {
    Flow(spacing: 6) { ForEach(items, id: \.self) { content($0) } }
  }
}

private struct Flow: Layout {
  var spacing: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 400
    var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0
    for s in subviews {
      let size = s.sizeThatFits(.unspecified)
      if x + size.width > width, x > 0 { x = 0; y += row + spacing; row = 0 }
      x += size.width + spacing
      row = max(row, size.height)
    }
    return CGSize(width: width, height: y + row)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
    for s in subviews {
      let size = s.sizeThatFits(.unspecified)
      if x + size.width > bounds.maxX, x > bounds.minX { x = bounds.minX; y += row + spacing; row = 0 }
      s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
      x += size.width + spacing
      row = max(row, size.height)
    }
  }
}
