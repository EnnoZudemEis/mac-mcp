// mac-mcp-helper: EventKit bridge for Reminders and Calendar.
// Usage: mac-mcp-helper <action> '<json args>'   → JSON on stdout, {"error": "..."} on stderr + exit 1.
import EventKit
import Foundation
import PDFKit

struct HelperError: Error { let message: String; init(_ m: String) { message = m } }

let store = EKEventStore()
typealias Obj = [String: Any]

// MARK: - Dates

let isoOut: ISO8601DateFormatter = {
  let f = ISO8601DateFormatter()
  f.timeZone = .current
  f.formatOptions = [.withInternetDateTime]
  return f
}()

/// Parses "2026-12-16", "2026-12-16T10:00", "2026-12-16T10:00:00", or full ISO with Z / offset.
/// Returns the date and whether a time of day was given.
func parseDate(_ s: String) throws -> (Date, Bool) {
  for opts: ISO8601DateFormatter.Options in [[.withInternetDateTime, .withFractionalSeconds], [.withInternetDateTime]] {
    let f = ISO8601DateFormatter(); f.formatOptions = opts
    if let d = f.date(from: s) { return (d, true) }
  }
  let df = DateFormatter()
  df.locale = Locale(identifier: "en_US_POSIX"); df.timeZone = .current
  for (fmt, hasTime) in [("yyyy-MM-dd'T'HH:mm:ss", true), ("yyyy-MM-dd'T'HH:mm", true),
                         ("yyyy-MM-dd HH:mm", true), ("yyyy-MM-dd", false)] {
    df.dateFormat = fmt
    if let d = df.date(from: s) { return (d, hasTime) }
  }
  throw HelperError("Ungültiges Datum: \(s) (erwartet z. B. 2026-12-16 oder 2026-12-16T10:00)")
}

func out(_ d: Date?) -> Any { d.map { isoOut.string(from: $0) } ?? NSNull() }

// MARK: - Args helpers

extension Dictionary where Key == String, Value == Any {
  func str(_ k: String) -> String? { self[k] as? String }
  func int(_ k: String) -> Int? { (self[k] as? NSNumber)?.intValue }
  func bool(_ k: String) -> Bool? { (self[k] as? NSNumber)?.boolValue }
  func has(_ k: String) -> Bool { self[k] != nil }
  func isNull(_ k: String) -> Bool { self[k] is NSNull }
}

// MARK: - Access

func requestAccess(_ type: EKEntityType) throws {
  let sem = DispatchSemaphore(value: 0)
  var granted = false
  var err: Error?
  let done: (Bool, Error?) -> Void = { ok, e in granted = ok; err = e; sem.signal() }
  if type == .reminder { store.requestFullAccessToReminders(completion: done) }
  else { store.requestFullAccessToEvents(completion: done) }
  sem.wait()
  if !granted {
    let what = type == .reminder ? "Erinnerungen" : "Kalender"
    throw HelperError("Kein Zugriff auf \(what). Bitte in Systemeinstellungen › Datenschutz & Sicherheit › \(what) dem aufrufenden Programm (Terminal/Claude) vollen Zugriff geben.\(err.map { " (\($0.localizedDescription))" } ?? "")")
  }
}

func calendars(_ type: EKEntityType, named name: String?) throws -> [EKCalendar]? {
  guard let name = name else { return nil }
  let hits = store.calendars(for: type).filter { $0.title == name || $0.calendarIdentifier == name }
  if hits.isEmpty {
    let all = store.calendars(for: type).map { $0.title }.joined(separator: ", ")
    throw HelperError("\(type == .reminder ? "Liste" : "Kalender") nicht gefunden: \(name). Vorhanden: \(all)")
  }
  return hits
}

// MARK: - Reminders

func fetchReminders(_ pred: NSPredicate) -> [EKReminder] {
  let sem = DispatchSemaphore(value: 0)
  var result: [EKReminder] = []
  store.fetchReminders(matching: pred) { rs in result = rs ?? []; sem.signal() }
  sem.wait()
  return result
}

func dueDate(_ r: EKReminder) -> Date? {
  guard let c = r.dueDateComponents else { return nil }
  return Calendar.current.date(from: c)
}

func describe(_ r: EKReminder) -> Obj {
  let hasTime = r.dueDateComponents?.hour != nil
  return [
    "id": r.calendarItemIdentifier, "name": r.title ?? "", "body": r.notes ?? "",
    "due": out(dueDate(r)), "due_has_time": hasTime, "priority": r.priority,
    "completed": r.isCompleted, "completed_at": out(r.completionDate), "list": r.calendar.title,
  ]
}

func findReminder(_ id: String?) throws -> EKReminder {
  guard let id = id, let r = store.calendarItem(withIdentifier: id) as? EKReminder else {
    throw HelperError("Erinnerung nicht gefunden: \(id ?? "(keine ID)")")
  }
  return r
}

func setDue(_ r: EKReminder, _ s: String) throws {
  let (d, hasTime) = try parseDate(s)
  let comps: Set<Calendar.Component> = hasTime ? [.year, .month, .day, .hour, .minute] : [.year, .month, .day]
  r.dueDateComponents = Calendar.current.dateComponents(comps, from: d)
  r.alarms?.forEach { r.removeAlarm($0) }
  if hasTime { r.addAlarm(EKAlarm(absoluteDate: d)) }  // so a notification actually fires
}

func remindersAction(_ action: String, _ a: Obj) throws -> Any {
  try requestAccess(.reminder)
  switch action {
  case "lists":
    let open = fetchReminders(store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: nil))
    var counts: [String: Int] = [:]
    open.forEach { counts[$0.calendar.calendarIdentifier, default: 0] += 1 }
    return store.calendars(for: .reminder).map {
      ["name": $0.title, "id": $0.calendarIdentifier, "account": $0.source.title,
       "open": counts[$0.calendarIdentifier] ?? 0, "writable": $0.allowsContentModifications] as Obj
    }

  case "list":
    let cals = try calendars(.reminder, named: a.str("list"))
    let before = try a.str("due_before").map { try parseDate($0).0 }
    let includeCompleted = a.bool("include_completed") ?? false
    let pred = includeCompleted
      ? store.predicateForReminders(in: cals)
      : store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: before, calendars: cals)
    var rs = fetchReminders(pred)
    if let q = a.str("query")?.lowercased(), !q.isEmpty {
      rs = rs.filter { ($0.title ?? "").lowercased().contains(q) || ($0.notes ?? "").lowercased().contains(q) }
    }
    if includeCompleted, let b = before { rs = rs.filter { dueDate($0).map { $0 <= b } ?? false } }
    rs.sort { (dueDate($0) ?? .distantFuture) < (dueDate($1) ?? .distantFuture) }
    let limit = a.int("limit") ?? 50
    return ["total": rs.count, "reminders": rs.prefix(limit).map(describe)] as Obj

  case "create":
    guard let name = a.str("name"), !name.isEmpty else { throw HelperError("name fehlt") }
    let r = EKReminder(eventStore: store)
    r.title = name
    r.notes = a.str("body")
    if let p = a.int("priority") { r.priority = p }
    guard let cal = try calendars(.reminder, named: a.str("list"))?.first ?? store.defaultCalendarForNewReminders()
    else { throw HelperError("Keine Standardliste für Erinnerungen gefunden.") }
    r.calendar = cal
    if let due = a.str("due") { try setDue(r, due) }
    try store.save(r, commit: true)
    return describe(r)

  case "update":
    let r = try findReminder(a.str("id"))
    if let v = a.str("name") { r.title = v }
    if a.has("body") { r.notes = a.str("body") }
    if a.isNull("due") { r.dueDateComponents = nil; r.alarms?.forEach { r.removeAlarm($0) } }
    else if let due = a.str("due") { try setDue(r, due) }
    if let p = a.int("priority") { r.priority = p }
    if let l = try calendars(.reminder, named: a.str("list"))?.first { r.calendar = l }
    try store.save(r, commit: true)
    return describe(r)

  case "complete":
    let r = try findReminder(a.str("id"))
    r.isCompleted = a.bool("completed") ?? true
    try store.save(r, commit: true)
    return describe(r)

  case "delete":
    let r = try findReminder(a.str("id"))
    let info = describe(r)
    try store.remove(r, commit: true)
    return ["deleted": true, "reminder": info] as Obj

  case "create_list":
    guard let name = a.str("name"), !name.isEmpty else { throw HelperError("name fehlt") }
    guard let source = store.defaultCalendarForNewReminders()?.source else { throw HelperError("Kein Konto für Erinnerungen gefunden.") }
    let cal = EKCalendar(for: .reminder, eventStore: store)
    cal.title = name
    cal.source = source
    try store.saveCalendar(cal, commit: true)
    return ["name": cal.title, "id": cal.calendarIdentifier, "account": source.title] as Obj

  default: throw HelperError("Unbekannte Aktion: reminders.\(action)")
  }
}

// MARK: - Calendar

func describe(_ e: EKEvent, full: Bool = false) -> Obj {
  var o: Obj = [
    "id": e.eventIdentifier ?? "", "title": e.title ?? "", "start": out(e.startDate), "end": out(e.endDate),
    "all_day": e.isAllDay, "location": e.location ?? "", "calendar": e.calendar.title,
    "recurring": e.hasRecurrenceRules,
  ]
  if full {
    o["notes"] = String((e.notes ?? "").prefix(4000))
    o["url"] = e.url?.absoluteString ?? ""
    o["organizer"] = e.organizer?.name ?? ""
    o["attendees"] = (e.attendees ?? []).map { p -> Obj in
      ["name": p.name ?? "", "email": p.url.absoluteString.replacingOccurrences(of: "mailto:", with: ""),
       "status": p.participantStatus.rawValue]
    }
  }
  return o
}

/// Finds an event; with occurrence_start, the specific occurrence of a recurring series.
func findEvent(_ a: Obj) throws -> EKEvent {
  guard let id = a.str("id") else { throw HelperError("id fehlt") }
  if let occ = a.str("occurrence_start") {
    let (d, _) = try parseDate(occ)
    let pred = store.predicateForEvents(withStart: d.addingTimeInterval(-60), end: d.addingTimeInterval(86_400), calendars: nil)
    if let e = store.events(matching: pred).first(where: { $0.eventIdentifier == id && abs($0.startDate.timeIntervalSince(d)) < 60 }) {
      return e
    }
    throw HelperError("Termin \(id) am \(occ) nicht gefunden.")
  }
  guard let e = store.event(withIdentifier: id) else { throw HelperError("Termin nicht gefunden: \(id)") }
  return e
}

func span(_ a: Obj) -> EKSpan { a.str("span") == "future" ? .futureEvents : .thisEvent }

func applyEventFields(_ e: EKEvent, _ a: Obj, creating: Bool) throws {
  if let t = a.str("title") { e.title = t }
  if a.has("location") { e.location = a.str("location") }
  if a.has("notes") { e.notes = a.str("notes") }
  if let u = a.str("url") { e.url = URL(string: u) }
  if let allDay = a.bool("all_day") { e.isAllDay = allDay }
  if let s = a.str("start") {
    let (d, hasTime) = try parseDate(s)
    e.startDate = d
    if creating && !hasTime && a.bool("all_day") == nil { e.isAllDay = true }
  }
  if let s = a.str("end") { e.endDate = try parseDate(s).0 }
  else if creating { e.endDate = e.isAllDay ? e.startDate : e.startDate.addingTimeInterval(3600) }
  if let m = a.int("alarm_minutes") {
    e.alarms?.forEach { e.removeAlarm($0) }
    e.addAlarm(EKAlarm(relativeOffset: TimeInterval(-60 * m)))
  }
  if let cal = try calendars(.event, named: a.str("calendar"))?.first {
    guard cal.allowsContentModifications else { throw HelperError("Kalender \(cal.title) ist schreibgeschützt.") }
    e.calendar = cal
  }
  if e.endDate < e.startDate { throw HelperError("Ende liegt vor dem Beginn.") }
}

func calendarAction(_ action: String, _ a: Obj) throws -> Any {
  try requestAccess(.event)
  switch action {
  case "calendars":
    return store.calendars(for: .event).map {
      ["name": $0.title, "id": $0.calendarIdentifier, "account": $0.source.title,
       "writable": $0.allowsContentModifications] as Obj
    }

  case "events":
    guard let s = a.str("start"), let en = a.str("end") else { throw HelperError("start und end sind Pflicht") }
    let start = try parseDate(s).0
    var end = try parseDate(en)
    if !end.1 { end.0 = Calendar.current.date(byAdding: .day, value: 1, to: end.0)! }  // date-only end = inclusive day
    let pred = store.predicateForEvents(withStart: start, end: end.0, calendars: try calendars(.event, named: a.str("calendar")))
    var evs = store.events(matching: pred).sorted { $0.startDate < $1.startDate }
    if let q = a.str("query")?.lowercased(), !q.isEmpty {
      evs = evs.filter { ($0.title ?? "").lowercased().contains(q) || ($0.location ?? "").lowercased().contains(q) || ($0.notes ?? "").lowercased().contains(q) }
    }
    let limit = a.int("limit") ?? 100
    let full = a.bool("details") ?? false
    return ["total": evs.count, "events": evs.prefix(limit).map { describe($0, full: full) }] as Obj

  case "get":
    return describe(try findEvent(a), full: true)

  case "create":
    guard a.str("title") != nil, a.str("start") != nil else { throw HelperError("title und start sind Pflicht") }
    let e = EKEvent(eventStore: store)
    guard let cal = store.defaultCalendarForNewEvents else { throw HelperError("Kein Standardkalender.") }
    e.calendar = cal
    try applyEventFields(e, a, creating: true)
    try store.save(e, span: .thisEvent, commit: true)
    return describe(e, full: true)

  case "update":
    let e = try findEvent(a)
    try applyEventFields(e, a, creating: false)
    try store.save(e, span: span(a), commit: true)
    return describe(e, full: true)

  case "delete":
    let e = try findEvent(a)
    let info = describe(e)
    try store.remove(e, span: span(a), commit: true)
    return ["deleted": true, "event": info] as Obj

  default: throw HelperError("Unbekannte Aktion: calendar.\(action)")
  }
}

// MARK: - Files

func filesAction(_ action: String, _ a: Obj) throws -> Any {
  switch action {
  case "pdf_text":
    guard let p = a.str("path"), let doc = PDFDocument(url: URL(fileURLWithPath: p)) else {
      throw HelperError("PDF konnte nicht geöffnet werden.")
    }
    let first = max(1, a.int("first_page") ?? 1)
    let last = min(doc.pageCount, a.int("last_page") ?? doc.pageCount)
    var text = ""
    if first <= last {
      for i in (first - 1)..<last { text += (doc.page(at: i)?.string ?? "") + "\n\n" }
    }
    return ["pages": doc.pageCount, "first_page": first, "last_page": last, "text": text] as Obj
  default: throw HelperError("Unbekannte Aktion: files.\(action)")
  }
}

// MARK: - Main

func fail(_ msg: String) -> Never {
  let data = (try? JSONSerialization.data(withJSONObject: ["error": msg])) ?? Data()
  FileHandle.standardError.write(data)
  exit(1)
}

let argv = CommandLine.arguments
guard argv.count >= 2 else { fail("Aufruf: mac-mcp-helper <bereich.aktion> '<json>'") }
let parts = argv[1].split(separator: ".", maxSplits: 1).map(String.init)
guard parts.count == 2 else { fail("Aktion muss die Form bereich.aktion haben") }
var args: Obj = [:]
if argv.count >= 3, !argv[2].isEmpty {
  guard let data = argv[2].data(using: .utf8),
        let parsed = try? JSONSerialization.jsonObject(with: data) as? Obj else { fail("Argumente sind kein JSON-Objekt") }
  args = parsed
}

do {
  let result: Any
  switch parts[0] {
  case "reminders": result = try remindersAction(parts[1], args)
  case "calendar": result = try calendarAction(parts[1], args)
  case "files": result = try filesAction(parts[1], args)
  default: fail("Unbekannter Bereich: \(parts[0])")
  }
  let data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
  FileHandle.standardOutput.write(data)
} catch let e as HelperError {
  fail(e.message)
} catch {
  fail(error.localizedDescription)
}
