import Foundation
import Observation
import Security

/// The server session from Sign in with Apple, kept in the Keychain so it survives restarts. The access group is shared
/// so the watch and widgets can reach the API later without signing in again.
@MainActor
@Observable
final class SessionStore {
    private(set) var token: String?
    private(set) var expiresAt: Date?

    private static let service = "app.zabaione.session"
    private static let account = "server"

    init() {
        if let stored = Self.read(), stored.expiresAt > .now {
            token = stored.token
            expiresAt = stored.expiresAt
        }
    }

    var isSignedIn: Bool {
        guard token != nil, let expiresAt else { return false }
        return expiresAt > .now
    }

    func signIn(token: String, expiresAt: Date) {
        self.token = token
        self.expiresAt = expiresAt
        Self.write(Stored(token: token, expiresAt: expiresAt))
    }

    func signOut() {
        token = nil
        expiresAt = nil
        Self.delete()
    }

    // MARK: Keychain

    private struct Stored: Codable {
        var token: String
        var expiresAt: Date
    }

    private static func baseQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    private static func read() -> Stored? {
        var query = baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(Stored.self, from: data)
    }

    private static func write(_ stored: Stored) {
        guard let data = try? JSONEncoder().encode(stored) else { return }
        delete()
        var query = baseQuery()
        query[kSecValueData as String] = data
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(query as CFDictionary, nil)
    }

    private static func delete() {
        SecItemDelete(baseQuery() as CFDictionary)
    }
}
