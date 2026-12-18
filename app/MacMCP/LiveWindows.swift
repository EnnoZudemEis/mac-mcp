import AppKit
import SwiftUI

/// Die vier Live-Ansichten.
enum LiveKind: String, CaseIterable, Codable, Identifiable {
  case notch, orbit, timelapse, network
  var id: String { rawValue }

  var title: String {
    switch self {
    case .notch: return L("Notch Live")
    case .orbit: return L("Orbit")
    case .timelapse: return L("Zeitraffer")
    case .network: return L("Netz")
    }
  }

  var subtitle: String {
    switch self {
    case .notch: return L("Kapsel oben am Bildschirm: zeigt jeden Aufruf und wartende Bestätigungen")
    case .orbit: return L("Der Mac als Kern, Apps als Monde, jeder Aufruf ein Komet")
    case .timelapse: return L("Tagesrückblick zum Abspielen und als Video exportieren")
    case .network: return L("3D-Konstellation aus Clients, Bereichen und Tools")
    }
  }

  var defaultSize: NSSize {
    switch self {
    case .notch: return NSSize(width: 460, height: 150)
    case .orbit: return NSSize(width: 760, height: 560)
    case .timelapse: return NSSize(width: 900, height: 480)
    case .network: return NSSize(width: 620, height: 560)
    }
  }
}

/// Ebene eines Live-Fensters.
enum LiveLevel: String, Codable, CaseIterable, Identifiable {
  case normal, floating, desktop
  var id: String { rawValue }
  var title: String {
    switch self {
    case .normal: return L("Normal")
    case .floating: return L("Immer im Vordergrund")
    case .desktop: return L("Schreibtisch (wie ein Widget)")
    }
  }
}

/// Einstellungen pro Fenster (UserDefaults „live.<art>“). Position und Größe merkt sich das Fenster selbst (Autosave).
struct LiveWindowConfig: Codable, Equatable {
  var enabled = false
  var level = LiveLevel.normal
  var opacity = 1.0
  var clickThrough = false
  /// Vollbild auf diesem Bildschirm (localizedName); nil = freies Fenster.
  var fullscreenScreen: String?
  /// Ansichten automatisch wechseln (Minuten, 0 = aus). Nur Orbit, Zeitraffer, Netz.
  var rotateMinutes = 0
  /// Notch: Bildschirm, an dessen oberem Rand die Kapsel sitzt (nil = Hauptbildschirm).
  var screen: String?
  /// Zuletzt gesetzter Fensterrahmen (Bildschirmkoordinaten), wird bei jedem Verschieben und Ändern der Größe gespeichert.
  var frame: [Double]?

  static func load(_ kind: LiveKind) -> LiveWindowConfig {
    guard let data = UserDefaults.standard.data(forKey: "live.\(kind.rawValue)"),
          let c = try? JSONDecoder().decode(LiveWindowConfig.self, from: data) else { return LiveWindowConfig() }
    return c
  }

  func save(_ kind: LiveKind) {
    UserDefaults.standard.set(try? JSONEncoder().encode(self), forKey: "live.\(kind.rawValue)")
  }
}

/// Panel für Live-Ansichten: randlos, verschiebbar am Hintergrund, bleibt bei offenem Bestätigungsdialog bedienbar.
final class LivePanel: NSPanel {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { false }
}

/// Meldet nur das Schließen durch den Nutzer (nicht das Schließen beim Beenden der App).
final class LivePanelDelegate: NSObject, NSWindowDelegate {
  private let onUserClose: () -> Void
  private let onFrameChange: (NSRect) -> Void
  init(onUserClose: @escaping () -> Void, onFrameChange: @escaping (NSRect) -> Void) {
    self.onUserClose = onUserClose
    self.onFrameChange = onFrameChange
  }

  func windowDidMove(_ notification: Notification) {
    if let w = notification.object as? NSWindow { onFrameChange(w.frame) }
  }

  func windowDidEndLiveResize(_ notification: Notification) {
    if let w = notification.object as? NSWindow { onFrameChange(w.frame) }
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    // Erst nach dem Schließen ausschalten, damit close(kind) das Fenster nicht doppelt schließt.
    DispatchQueue.main.async { self.onUserClose() }
    return true
  }
}

/// Öffnet, schließt und konfiguriert die Live-Fenster und stellt sie beim Start wieder her.
@MainActor
final class LiveWindowManager: ObservableObject {
  static let shared = LiveWindowManager()

  @Published private(set) var configs: [LiveKind: LiveWindowConfig] = Dictionary(
    uniqueKeysWithValues: LiveKind.allCases.map { ($0, LiveWindowConfig.load($0)) })

  private var panels: [LiveKind: LivePanel] = [:]
  private var visibility: [LiveKind: LiveVisibility] = [:]
  private var observers: [LiveKind: [NSObjectProtocol]] = [:]
  private var delegates: [LiveKind: LivePanelDelegate] = [:]
  private var screenObserver: NSObjectProtocol?

  func restore() {
    for kind in LiveKind.allCases where configs[kind]?.enabled == true { open(kind) }
    screenObserver = NotificationCenter.default.addObserver(
      forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.reapplyAll() }
    }
  }

  func config(_ kind: LiveKind) -> LiveWindowConfig { configs[kind] ?? LiveWindowConfig() }

  func update(_ kind: LiveKind, _ change: (inout LiveWindowConfig) -> Void) {
    var c = config(kind)
    change(&c)
    configs[kind] = c
    c.save(kind)
    if c.enabled {
      if panels[kind] == nil { open(kind) } else { apply(kind) }
    } else {
      close(kind)
    }
  }

  func setEnabled(_ kind: LiveKind, _ on: Bool) { update(kind) { $0.enabled = on } }

  func isOpen(_ kind: LiveKind) -> Bool { panels[kind] != nil }

  // MARK: Fenster

  private func open(_ kind: LiveKind) {
    guard panels[kind] == nil else { return }
    let style: NSWindow.StyleMask = kind == .notch
      ? [.borderless, .nonactivatingPanel]
      : [.titled, .resizable, .fullSizeContentView, .nonactivatingPanel, .closable]
    let panel = LivePanel(contentRect: NSRect(origin: .zero, size: kind.defaultSize), styleMask: style,
                          backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    panel.titleVisibility = .hidden
    panel.titlebarAppearsTransparent = true
    panel.standardWindowButton(.miniaturizeButton)?.isHidden = true
    panel.standardWindowButton(.zoomButton)?.isHidden = true
    panel.isMovableByWindowBackground = kind != .notch
    panel.backgroundColor = .clear
    panel.isOpaque = false
    panel.hasShadow = kind != .notch
    panel.hidesOnDeactivate = false
    panel.worksWhenModal = true       // Knöpfe bleiben bei offenem Bestätigungsdialog klickbar
    panel.becomesKeyOnlyIfNeeded = true
    panel.title = "Mac MCP – \(kind.title)"
    panel.minSize = kind == .notch ? kind.defaultSize : NSSize(width: 360, height: 260)

    let vis = LiveVisibility()
    visibility[kind] = vis
    let root = LiveRoot(kind: kind)
      .environmentObject(AppState.shared)
      .environmentObject(vis)
      .environmentObject(self)
    panel.contentView = NSHostingView(rootView: root)

    if kind != .notch { restoreFrame(kind, panel) }

    var obs: [NSObjectProtocol] = []
    obs.append(NotificationCenter.default.addObserver(forName: NSWindow.didChangeOcclusionStateNotification, object: panel, queue: .main) { [weak panel, weak vis] _ in
      MainActor.assumeIsolated { vis?.visible = panel?.occlusionState.contains(.visible) ?? false }
    })
    // Schließen durch den Nutzer (roter Knopf, ⌘W) = Ansicht ausschalten. windowShouldClose ruft macOS nur dafür auf,
    // nicht beim Beenden der App: So bleiben eingeschaltete Ansichten über Neustarts und Updates erhalten.
    let closer = LivePanelDelegate(
      onUserClose: { [weak self] in self?.setEnabled(kind, false) },
      onFrameChange: { [weak self] f in self?.frameChanged(kind, f) })
    delegates[kind] = closer
    panel.delegate = closer
    observers[kind] = obs
    panels[kind] = panel
    apply(kind)
    panel.orderFrontRegardless()
    // SwiftUI passt die Größe nach dem ersten Layout an; danach den gespeicherten Rahmen noch einmal setzen.
    if kind != .notch {
      DispatchQueue.main.async { [weak self, weak panel] in
        guard let self, let panel, self.config(kind).fullscreenScreen == nil else { return }
        self.restoreFrame(kind, panel)
      }
    }
  }

  /// Gespeicherten Rahmen setzen, wenn er noch auf einem angeschlossenen Bildschirm liegt; sonst mittig auf dem Hauptbildschirm.
  private func restoreFrame(_ kind: LiveKind, _ panel: NSPanel) {
    isRestoring = true
    defer { isRestoring = false }
    if let f = config(kind).frame, f.count == 4 {
      let rect = NSRect(x: f[0], y: f[1], width: max(f[2], 200), height: max(f[3], 150))
      if NSScreen.screens.contains(where: { $0.visibleFrame.intersects(rect.insetBy(dx: 40, dy: 40)) }) {
        panel.setFrame(rect, display: true)
        return
      }
    }
    panel.setContentSize(kind.defaultSize)
    panel.center()
  }

  private var isRestoring = false

  /// Neuer Rahmen nach Verschieben oder Größenänderung durch den Nutzer (nicht im Vollbild, nicht beim Wiederherstellen).
  fileprivate func frameChanged(_ kind: LiveKind, _ f: NSRect) {
    guard !isRestoring, kind != .notch, panels[kind] != nil, config(kind).fullscreenScreen == nil else { return }
    var c = config(kind)
    let v = [f.origin.x, f.origin.y, f.width, f.height].map { Double($0.rounded()) }
    guard c.frame != v else { return }
    c.frame = v
    configs[kind] = c
    c.save(kind)
  }

  private func close(_ kind: LiveKind) {
    guard let panel = panels.removeValue(forKey: kind) else { return }
    observers.removeValue(forKey: kind)?.forEach(NotificationCenter.default.removeObserver)
    visibility[kind] = nil
    panel.delegate = nil
    delegates[kind] = nil
    panel.close()
  }

  private func reapplyAll() { for k in panels.keys { apply(k) } }

  /// Ebene, Deckkraft, Klickdurchlässigkeit und Vollbild auf das Fenster anwenden.
  private func apply(_ kind: LiveKind) {
    guard let panel = panels[kind] else { return }
    let c = config(kind)
    panel.alphaValue = CGFloat(max(0.2, min(1, c.opacity)))

    if kind == .notch {
      // Kapsel oben mittig über allem, auf allen Spaces; Klicks nur bei wartender Bestätigung.
      panel.level = .statusBar
      panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary]
      let screen = NSScreen.screens.first { $0.localizedName == c.screen } ?? NSScreen.main ?? NSScreen.screens.first
      visibility[kind]?.notchHeight = screen?.safeAreaInsets.top ?? 0
      if let f = screen?.frame {
        let size = kind.defaultSize
        panel.setFrame(NSRect(x: f.midX - size.width / 2, y: f.maxY - size.height, width: size.width, height: size.height), display: true)
      }
      updateNotchMouse()
      return
    }

    panel.ignoresMouseEvents = c.clickThrough
    switch c.level {
    case .normal:
      panel.level = .normal
      panel.collectionBehavior = [.fullScreenAuxiliary]
    case .floating:
      panel.level = .floating
      panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    case .desktop:
      // Unter allen Fenstern, über den Schreibtischsymbolen; auf allen Spaces; bedienbar, wo nichts darüber liegt.
      panel.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
      panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
    }
    if let name = c.fullscreenScreen, let screen = NSScreen.screens.first(where: { $0.localizedName == name }) {
      panel.styleMask.remove(.titled)
      panel.setFrame(screen.frame, display: true)
      panel.isMovableByWindowBackground = false
    } else {
      if !panel.styleMask.contains(.titled) {
        panel.styleMask.insert(.titled)
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        restoreFrame(kind, panel)
      }
      panel.isMovableByWindowBackground = true
    }
  }

  /// Die Notch-Kapsel nimmt nur Klicks an, solange eine Bestätigung wartet; sonst klickt man durch sie hindurch.
  func updateNotchMouse() {
    panels[.notch]?.ignoresMouseEvents = AppState.shared.pendingConfirmation == nil
  }
}

/// Inhalt eines Live-Fensters, mit automatischem Wechsel der Ansicht und Kontextmenü für die Fenster-Einstellungen.
struct LiveRoot: View {
  let kind: LiveKind
  @EnvironmentObject var state: AppState
  @EnvironmentObject var manager: LiveWindowManager
  @State private var shown: LiveKind?

  private let rotation: [LiveKind] = [.orbit, .timelapse, .network]

  var body: some View {
    let current = shown ?? kind
    Group {
      switch current {
      case .notch: NotchView()
      case .orbit: OrbitView()
      case .timelapse: TimelapseView()
      case .network: NetworkView()
      }
    }
    .contextMenu { if kind != .notch { LiveWindowMenu(kind: kind) } }
    .onChange(of: state.pendingConfirmation) { _, _ in manager.updateNotchMouse() }
    .task(id: manager.config(kind).rotateMinutes) {
      let minutes = manager.config(kind).rotateMinutes
      guard kind != .notch, minutes > 0 else { shown = nil; return }
      while !Task.isCancelled {
        try? await Task.sleep(nanoseconds: UInt64(minutes) * 60 * 1_000_000_000)
        let c = shown ?? kind
        let i = rotation.firstIndex(of: c) ?? 0
        withAnimation(.easeInOut(duration: 0.8)) { shown = rotation[(i + 1) % rotation.count] }
      }
    }
  }
}

/// Rechtsklick-Menü in einem Live-Fenster.
struct LiveWindowMenu: View {
  let kind: LiveKind
  @EnvironmentObject var manager: LiveWindowManager

  var body: some View {
    let c = manager.config(kind)
    Picker(L("Ebene"), selection: Binding(get: { c.level }, set: { v in manager.update(kind) { $0.level = v } })) {
      ForEach(LiveLevel.allCases) { Text($0.title).tag($0) }
    }
    Menu(L("Deckkraft")) {
      ForEach([1.0, 0.85, 0.7, 0.5, 0.35], id: \.self) { v in
        Button("\(Int(v * 100)) %") { manager.update(kind) { $0.opacity = v } }
      }
    }
    Toggle(L("Klickdurchlässig"), isOn: Binding(get: { c.clickThrough }, set: { v in manager.update(kind) { $0.clickThrough = v } }))
    Menu(L("Vollbild auf")) {
      Button(L("Aus (freies Fenster)")) { manager.update(kind) { $0.fullscreenScreen = nil } }
      ForEach(NSScreen.screens, id: \.localizedName) { s in
        Button(s.localizedName) { manager.update(kind) { $0.fullscreenScreen = s.localizedName } }
      }
    }
    Menu(L("Ansichten wechseln")) {
      ForEach([0, 1, 5, 15], id: \.self) { m in
        Button(m == 0 ? L("Aus") : L("alle \(m) Min.")) { manager.update(kind) { $0.rotateMinutes = m } }
      }
    }
    Divider()
    Button(L("Ansicht schließen")) { manager.setEnabled(kind, false) }
  }
}
