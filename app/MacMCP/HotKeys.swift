import Carbon.HIToolbox
import Foundation

/// Globale Tastenkürzel über Carbon (RegisterEventHotKey): funktionieren ohne Bedienungshilfen-Freigabe.
/// ⌥⌘M öffnet die Aktivität, ⌃⌥⌘M löst den Not-Aus aus.
@MainActor
final class HotKeys {
  static let shared = HotKeys()

  private var refs: [EventHotKeyRef] = []
  private var handler: EventHandlerRef?
  private var actions: [UInt32: () -> Void] = [:]

  static let activityLabel = "⌥⌘M"
  static let stopLabel = "⌃⌥⌘M"

  func enable(activity: @escaping () -> Void, emergencyStop: @escaping () -> Void) {
    disable()
    actions = [1: activity, 2: emergencyStop]
    var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    InstallEventHandler(GetApplicationEventTarget(), { _, event, _ -> OSStatus in
      var id = EventHotKeyID()
      GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                        nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
      let key = id.id
      DispatchQueue.main.async { MainActor.assumeIsolated { HotKeys.shared.actions[key]?() } }
      return noErr
    }, 1, &spec, nil, &handler)
    register(id: 1, key: UInt32(kVK_ANSI_M), modifiers: UInt32(optionKey | cmdKey))
    register(id: 2, key: UInt32(kVK_ANSI_M), modifiers: UInt32(controlKey | optionKey | cmdKey))
  }

  func disable() {
    for r in refs { UnregisterEventHotKey(r) }
    refs = []
    if let h = handler { RemoveEventHandler(h) }
    handler = nil
  }

  private func register(id: UInt32, key: UInt32, modifiers: UInt32) {
    var ref: EventHotKeyRef?
    let hkID = EventHotKeyID(signature: OSType(0x4D434D50), id: id)  // 'MCMP'
    if RegisterEventHotKey(key, modifiers, hkID, GetApplicationEventTarget(), 0, &ref) == noErr, let ref {
      refs.append(ref)
    }
  }
}
