import SwiftUI

struct SettingsView: View {
    @Environment(SessionStore.self) private var session
    @Environment(APIClient.self) private var api
    @State private var confirmingDelete = false
    @State private var deleteFailed = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Button("Sign out") { session.signOut() }
                }
                // App Store guideline 5.1.1(v): an account made in the app can be deleted in the app.
                Section {
                    Button("Delete account", role: .destructive) { confirmingDelete = true }
                } footer: {
                    Text("Deletes your logs, chats, photos and health records from Zabaione's server. This can't be undone.")
                }
            }
            .navigationTitle("Settings")
            .confirmationDialog("Delete your account and all your data?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete everything", role: .destructive) {
                    Task {
                        do { try await api.deleteAccount() } catch { deleteFailed = true }
                    }
                }
            }
            .alert("Couldn't delete the account", isPresented: $deleteFailed) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("Check your connection and try again.")
            }
        }
    }
}
