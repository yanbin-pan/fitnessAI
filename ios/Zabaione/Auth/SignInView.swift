import AuthenticationServices
import SwiftUI

struct SignInView: View {
    @Environment(SessionStore.self) private var session
    @Environment(APIClient.self) private var api
    @State private var message: String?
    @State private var working = false

    var body: some View {
        VStack(spacing: 24) {
            Spacer()
            Text("Zabaione")
                .font(.largeTitle.weight(.semibold))
            Text("A coach that remembers your week.")
                .foregroundStyle(.secondary)
            Spacer()
            SignInWithAppleButton(.signIn) { request in
                request.requestedScopes = [.email]
            } onCompletion: { result in
                Task { await handle(result) }
            }
            .signInWithAppleButtonStyle(.black)
            .frame(height: 50)
            .disabled(working)
            if let message {
                Text(message)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
        }
        .padding(32)
    }

    private func handle(_ result: Result<ASAuthorization, Error>) async {
        guard case .success(let authorization) = result,
              let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let data = credential.identityToken,
              let identityToken = String(data: data, encoding: .utf8)
        else {
            message = "Sign in didn't finish. Try again."
            return
        }
        working = true
        defer { working = false }
        do {
            let reply = try await api.signInWithApple(identityToken: identityToken)
            session.signIn(token: reply.token, expiresAt: reply.expiresAt)
        } catch APIError.notInvited {
            message = "Zabaione is invite-only for now. Ask Bin to add the email on your Apple ID."
        } catch {
            message = "Couldn't reach Zabaione. Check your connection and try again."
        }
    }
}
