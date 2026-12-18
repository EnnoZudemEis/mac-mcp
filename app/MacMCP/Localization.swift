import Foundation

/// Übersetzbarer Text für Stellen, an denen ein String statt eines SwiftUI-Literals entsteht
/// (Listen, Dialoge, Mitteilungen). Quellsprache Deutsch, Übersetzungen in Localizable.xcstrings.
func L(_ key: String.LocalizationValue) -> String { String(localized: key) }
