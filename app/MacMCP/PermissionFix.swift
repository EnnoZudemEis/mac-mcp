import AppKit
import UserNotifications

/// Ein-Klick-Lösung bei fehlender Freigabe: Ein Ereignis mit error "permission" wird der passenden
/// macOS-Freigabe zugeordnet; die App zeigt eine Mitteilung mit „Freigabe öffnen“, einen Menüeintrag
/// und im Aktivitätsprotokoll einen Knopf „Beheben“.
enum PermissionFix {
  /// Welche Freigabe (PermissionItem.id) braucht dieses Tool?
  static func itemID(tool: String, module: String) -> String? {
    switch tool {
    case "send_message": return "messages"
    case "list_windows", "screenshot_capture": return "screen"
    case "window_focus", "window_set_frame": return "accessibility"
    case "transcribe_voice_memo", "transcribe_audio": return "speech"
    case "safari_list_tabs": return "safari"
    case "chrome_list_tabs": return "chrome"
    default: break
    }
    if tool.hasPrefix("music_") { return "music" }
    if tool.hasPrefix("safari_") { return "fulldisk" }
    switch module {
    case "mail": return "mail"
    case "notes": return "notes"
    case "calendar": return "calendar"
    case "reminders": return "reminders"
    case "contacts": return "contacts"
    case "photos": return "photos"
    case "messages", "voice": return "fulldisk"
    case "screen": return "screen"
    case "brief": return "calendar"
    default: return nil
    }
  }

  static let category = "permission-fix"
  static let openAction = "open-permission"

  /// Mitteilungen gehen nur aus der fertigen App (UNUserNotificationCenter braucht ein Bundle).
  static var notificationsAvailable: Bool {
    Bundle.main.bundleURL.pathExtension == "app" && Bundle.main.bundleIdentifier != nil
  }

  static func setUp(delegate: UNUserNotificationCenterDelegate) {
    guard notificationsAvailable else { return }
    let center = UNUserNotificationCenter.current()
    center.delegate = delegate
    let open = UNNotificationAction(identifier: openAction, title: "Freigabe öffnen", options: [.foreground])
    center.setNotificationCategories([UNNotificationCategory(identifier: category, actions: [open], intentIdentifiers: [])])
  }

  static func notify(item: PermissionItem, client: String) {
    guard notificationsAvailable else { return }
    let center = UNUserNotificationCenter.current()
    center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
      guard granted else { return }
      let content = UNMutableNotificationContent()
      content.title = "Freigabe fehlt: \(item.title)"
      content.body = "\(client) wollte \(item.detail.lowercased(with: Locale(identifier: "de_DE"))), aber macOS hat es blockiert. Klicken, um die Freigabe zu öffnen."
      content.categoryIdentifier = category
      content.userInfo = ["item": item.id]
      center.add(UNNotificationRequest(identifier: "permission-\(item.id)", content: content, trigger: nil))
    }
  }
}

extension AppDelegate: UNUserNotificationCenterDelegate {
  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
    guard let id = response.notification.request.content.userInfo["item"] as? String else { return }
    await MainActor.run { AppState.shared.fixPermission(id) }
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
    [.banner, .sound]
  }
}
