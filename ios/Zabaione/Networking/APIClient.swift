import Foundation
import Observation
import WidgetKit

enum APIError: Error, Equatable {
    case notInvited
    case signedOut
    case status(Int)
}

/// The Zabaione server's JSON API, the same one the web app uses. Snake-case fields map to Swift names automatically.
@MainActor
@Observable
final class APIClient {
    let baseURL: URL
    private let session: SessionStore
    private let urlSession: URLSession = .shared

    init(session: SessionStore, baseURL: URL = APIClient.configuredBaseURL) {
        self.session = session
        self.baseURL = baseURL
    }

    /// From Info.plist (API_BASE_URL in project.yml): localhost in Debug, production in Release.
    static var configuredBaseURL: URL {
        let value = Bundle.main.object(forInfoDictionaryKey: "ZabaioneAPIBaseURL") as? String
        return URL(string: value ?? "") ?? URL(string: "http://localhost:8080")!
    }

    private static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }()

    private static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        return encoder
    }()

    // MARK: Endpoints

    struct SignInReply: Decodable, Sendable {
        var token: String
        var expiresAt: Date
        var owner: Bool
    }

    func signInWithApple(identityToken: String) async throws -> SignInReply {
        // This body is camelCase on the server, so it is written by hand rather than through the snake-case encoder.
        let body = try JSONSerialization.data(withJSONObject: ["identityToken": identityToken])
        return try await send("POST", "/api/auth/apple", body: body, authorised: false)
    }

    func today() async throws -> DayView {
        let day: DayView = try await send("GET", "/api/days/today")
        AppGroup.save(day.snapshot)
        WatchSync.shared.send(day.snapshot)
        WidgetCenter.shared.reloadAllTimelines()
        return day
    }

    func deleteAccount() async throws {
        let body = try JSONSerialization.data(withJSONObject: ["confirm": "DELETE"])
        let _: Empty = try await send("DELETE", "/api/account", body: body)
        session.signOut()
    }

    // MARK: Transport

    private struct Empty: Decodable {}

    private func send<T: Decodable>(_ method: String, _ path: String, body: Data? = nil, authorised: Bool = true) async throws -> T {
        var request = URLRequest(url: baseURL.appending(path: path))
        request.httpMethod = method
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if authorised {
            guard let token = session.token else { throw APIError.signedOut }
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let (data, response) = try await urlSession.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        switch status {
        case 200..<300:
            if T.self == Empty.self, let empty = Empty() as? T { return empty }
            return try Self.decoder.decode(T.self, from: data)
        case 401:
            session.signOut()
            throw APIError.signedOut
        case 403 where path == "/api/auth/apple":
            throw APIError.notInvited
        default:
            throw APIError.status(status)
        }
    }
}
