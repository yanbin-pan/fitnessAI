import SwiftUI

struct HealthView: View {
    var body: some View {
        NavigationStack {
            ContentUnavailableView("Health", systemImage: "hammer", description: Text("Coming in the native core phase."))
                .navigationTitle("Health")
        }
    }
}
