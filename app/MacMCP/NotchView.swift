import SwiftUI

/// K2 „Notch Live“: Bei jedem Aufruf wächst oben aus der Bildschirmmitte (bzw. der Notch) eine schwarze Kapsel
/// mit „Claude Code liest aus Mail, 12 Einträge“. Wartet eine Bestätigung, zeigt sie Erlauben/Ablehnen.
/// Im Ruhezustand ist sie nur ein schmaler Streifen, der Klicks durchlässt.
struct NotchView: View {
  @EnvironmentObject var state: AppState
  @ObservedObject private var feed = LiveFeed.shared
  @EnvironmentObject var visibility: LiveVisibility

  /// Abstand oben: unter der Notch bzw. knapp unter dem Bildschirmrand.
  private var top: CGFloat { visibility.notchHeight > 0 ? visibility.notchHeight + 4 : 10 }

  static let showSeconds: TimeInterval = 3.5

  var body: some View {
    LiveTimeline { now in
      let last = feed.events.last
      let fresh = last.map { now.timeIntervalSince($0.arrived) < Self.showSeconds } ?? false
      let pending = state.pendingConfirmation
      VStack(spacing: 0) {
        capsule(pending: pending, event: fresh ? last : nil, now: now)
        Spacer(minLength: 0)
      }
      .frame(maxWidth: .infinity)
      .animation(.spring(response: 0.38, dampingFraction: 0.78), value: pending)
      .animation(.spring(response: 0.38, dampingFraction: 0.78), value: fresh ? last?.id : nil)
    }
  }

  @ViewBuilder
  private func capsule(pending: PendingConfirmation?, event: LiveEvent?, now: Date) -> some View {
    let expanded = pending != nil || event != nil
    ZStack {
      UnevenRoundedRectangle(bottomLeadingRadius: expanded ? 22 : 10, bottomTrailingRadius: expanded ? 22 : 10)
        .fill(.black)
        .shadow(color: (pending != nil ? LiveStyle.write : event.map { LiveStyle.color($0.event.kind) } ?? .clear).opacity(0.45),
                radius: expanded ? 14 : 0)
      if let p = pending {
        HStack(spacing: 10) {
          pulse(LiveStyle.write, now: now)
          VStack(alignment: .leading, spacing: 1) {
            Text(L("\(p.client) möchte:")).font(.system(size: 10)).foregroundStyle(.white.opacity(0.6))
            Text(p.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(.white).lineLimit(1)
          }
          Spacer(minLength: 6)
          Button(L("Ablehnen")) { ConfirmServer.answer(allow: false) }
            .buttonStyle(NotchButton(color: .white.opacity(0.18)))
          Button(L("Erlauben")) { ConfirmServer.answer(allow: true) }
            .buttonStyle(NotchButton(color: LiveStyle.write))
        }
        .padding(.horizontal, 16).padding(.top, top).padding(.bottom, 12)
        .transition(.opacity)
      } else if let e = event {
        let progress = min(1, now.timeIntervalSince(e.arrived) / Self.showSeconds)
        VStack(spacing: 6) {
          HStack(spacing: 10) {
            Image(systemName: LiveStyle.symbol(e.event.module)).foregroundStyle(LiveStyle.color(e.event.kind))
            Text("\(e.event.client) ").font(.system(size: 12.5, weight: .semibold)).foregroundStyle(.white)
              + Text(ActivityText.sentence(e.event)).font(.system(size: 12.5)).foregroundStyle(.white.opacity(0.8))
            Spacer(minLength: 0)
            if let (label, color) = ActivityText.status(e.event) {
              Text(label).font(.system(size: 10.5, weight: .medium)).foregroundStyle(color)
            }
          }
          .lineLimit(1)
          GeometryReader { g in
            Capsule().fill(.white.opacity(0.1))
              .overlay(alignment: .leading) {
                Capsule().fill(LiveStyle.color(e.event.kind)).frame(width: g.size.width * (1 - progress))
              }
          }
          .frame(height: 2)
        }
        .padding(.horizontal, 18).padding(.top, top).padding(.bottom, 12)
        .transition(.opacity)
      }
    }
    .frame(width: expanded ? 440 : 190, height: expanded ? top + (pending != nil ? 46 : 36) : max(8, visibility.notchHeight))
  }

  private func pulse(_ color: Color, now: Date) -> some View {
    let p = 0.5 + 0.5 * sin(now.timeIntervalSinceReferenceDate * 5)
    return Circle().fill(color).frame(width: 9, height: 9)
      .shadow(color: color, radius: 3 + 5 * p)
  }
}

private struct NotchButton: ButtonStyle {
  let color: Color
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 11.5, weight: .semibold))
      .foregroundStyle(.white)
      .padding(.horizontal, 12).padding(.vertical, 5)
      .background(Capsule().fill(color.opacity(configuration.isPressed ? 0.6 : 1)))
  }
}
