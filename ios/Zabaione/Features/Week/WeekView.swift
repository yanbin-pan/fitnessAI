import SwiftUI

struct WeekView: View {
    var body: some View {
        NavigationStack {
            ContentUnavailableView("Week", systemImage: "hammer", description: Text("Coming in the native core phase."))
                .navigationTitle("Week")
        }
    }
}
