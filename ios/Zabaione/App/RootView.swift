import SwiftUI

/// Signed out: the sign-in screen. Signed in: the four tabs. On iOS 26 the system tab bar is Liquid Glass by itself;
/// the cards above it keep Zabaione's own neumorphic look.
struct RootView: View {
    @Environment(SessionStore.self) private var session

    var body: some View {
        if session.isSignedIn {
            TabView {
                Tab("Today", systemImage: "sun.max") { TodayView() }
                Tab("Week", systemImage: "chart.bar") { WeekView() }
                Tab("Health", systemImage: "heart.text.square") { HealthView() }
                Tab("Settings", systemImage: "gearshape") { SettingsView() }
            }
        } else {
            SignInView()
        }
    }
}
