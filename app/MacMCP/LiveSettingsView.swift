import AppKit
import SwiftUI

/// Reiter „Live“ im Hauptfenster: jede Ansicht einzeln ein- und ausschalten und einstellen.
struct LiveSettingsView: View {
  @ObservedObject var manager = LiveWindowManager.shared

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(L("Jede Ansicht ist ein eigenes Fenster: dorthin ziehen, wo sie laufen soll. Position, Größe und Bildschirm bleiben gespeichert. Rechtsklick in eine Ansicht öffnet dieselben Einstellungen."))
        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      ForEach(LiveKind.allCases) { kind in
        GroupBox {
          LiveKindSettings(kind: kind)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(6)
        } label: {
          Toggle(isOn: Binding(get: { manager.config(kind).enabled }, set: { manager.setEnabled(kind, $0) })) {
            VStack(alignment: .leading, spacing: 1) {
              Text(kind.title).font(.headline)
              Text(kind.subtitle).font(.caption).foregroundStyle(.secondary)
            }
          }
          .toggleStyle(.switch)
        }
      }
      Text(L("„Schreibtisch“ legt die Ansicht unter alle Fenster, auf allen Spaces, wie ein Widget; wo nichts darüber liegt, bleibt sie bedienbar. Bestätigungen erscheinen trotzdem immer ganz oben. Ist ein Fenster verdeckt, wird nicht gezeichnet; im Leerlauf läuft die Animation gedrosselt."))
        .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
    }
    .padding(22)
    .frame(width: 520)
  }
}

private struct LiveKindSettings: View {
  let kind: LiveKind
  @ObservedObject var manager = LiveWindowManager.shared

  var body: some View {
    let c = manager.config(kind)
    VStack(alignment: .leading, spacing: 8) {
      if kind == .notch {
        Picker(L("Bildschirm"), selection: Binding(get: { c.screen ?? "" }, set: { v in manager.update(kind) { $0.screen = v.isEmpty ? nil : v } })) {
          Text(L("Hauptbildschirm")).tag("")
          ForEach(NSScreen.screens, id: \.localizedName) { Text($0.localizedName).tag($0.localizedName) }
        }
      } else {
        Picker(L("Ebene"), selection: Binding(get: { c.level }, set: { v in manager.update(kind) { $0.level = v } })) {
          ForEach(LiveLevel.allCases) { Text($0.title).tag($0) }
        }
        Picker(L("Vollbild auf"), selection: Binding(get: { c.fullscreenScreen ?? "" }, set: { v in manager.update(kind) { $0.fullscreenScreen = v.isEmpty ? nil : v } })) {
          Text(L("Aus (freies Fenster)")).tag("")
          ForEach(NSScreen.screens, id: \.localizedName) { Text($0.localizedName).tag($0.localizedName) }
        }
        HStack {
          Text(L("Deckkraft"))
          Slider(value: Binding(get: { c.opacity }, set: { v in manager.update(kind) { $0.opacity = v } }), in: 0.2...1)
          Text("\(Int(c.opacity * 100)) %").monospacedDigit().frame(width: 44, alignment: .trailing)
        }
        Toggle(L("Klickdurchlässig (Klicks gehen an das Fenster darunter)"), isOn: Binding(get: { c.clickThrough }, set: { v in manager.update(kind) { $0.clickThrough = v } }))
        Picker(L("Ansichten wechseln"), selection: Binding(get: { c.rotateMinutes }, set: { v in manager.update(kind) { $0.rotateMinutes = v } })) {
          Text(L("Aus")).tag(0)
          ForEach([1, 5, 15], id: \.self) { Text(L("alle \($0) Min.")).tag($0) }
        }
      }
    }
    .disabled(!c.enabled)
  }
}

/// Untermenü „Live-Ansichten“ in der Menüleiste.
struct LiveMenu: View {
  @ObservedObject var manager = LiveWindowManager.shared

  var body: some View {
    Menu(L("Live-Ansichten")) {
      ForEach(LiveKind.allCases) { kind in
        Toggle(kind.title, isOn: Binding(get: { manager.config(kind).enabled }, set: { manager.setEnabled(kind, $0) }))
      }
    }
  }
}
