import SwiftUI

/// Zabaione's own look, kept from the web app: soft raised cards on a warm grey, with touches of colour per nutrient.
/// Liquid Glass is left to the system tab bar and, later, the composer.
enum Neumorphic {
    static let background = Color(red: 0.93, green: 0.92, blue: 0.90)
    static let green = Color(red: 0.03, green: 0.48, blue: 0.33)      // #087A54
    static let protein = Color(red: 0.96, green: 0.64, blue: 0.55)    // #F4A28C
    static let carbs = Color(red: 0.96, green: 0.80, blue: 0.42)      // #F5CD6A
    static let fat = Color(red: 0.56, green: 0.77, blue: 0.95)        // #8EC5F2
    static let fibre = Color(red: 0.58, green: 0.84, blue: 0.68)      // #95D5AE
}

struct NeumorphicCard: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content
            .background(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .fill(Neumorphic.background)
                    .shadow(color: .white.opacity(scheme == .dark ? 0.05 : 0.8), radius: 8, x: -6, y: -6)
                    .shadow(color: .black.opacity(scheme == .dark ? 0.5 : 0.12), radius: 8, x: 6, y: 6)
            )
    }
}

extension View {
    func neumorphicCard() -> some View { modifier(NeumorphicCard()) }
}
