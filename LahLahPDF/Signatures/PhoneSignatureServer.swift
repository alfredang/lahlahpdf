import Foundation
import Network
import Security

/// A tiny one-shot HTTP server on the local network. The QR code points the phone at
/// `http://<mac-ip>:<port>/sign/<token>`; the page lets the user draw with a finger and
/// POSTs the strokes back. Only requests carrying the random token are accepted, only one
/// signature is taken, and the server stops when the QR sheet closes.
final class PhoneSignatureServer {
    enum ServerError: LocalizedError {
        case noNetwork
        var errorDescription: String? {
            "This Mac isn't connected to a Wi-Fi or wired network. Connect it to the same Wi-Fi as your phone and try again."
        }
    }

    var onPageOpened: (() -> Void)?
    var onSignature: (([[CGPoint]]) -> Void)?

    let token: String
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "com.tertiaryinfotech.lahlahpdf.phone-signature")
    private var delivered = false

    init() {
        var bytes = [UInt8](repeating: 0, count: 16)
        if SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) != errSecSuccess {
            bytes = (0..<16).map { _ in UInt8.random(in: 0...255) }
        }
        token = bytes.map { String(format: "%02x", $0) }.joined()
    }

    func start(completion: @escaping (Result<URL, Error>) -> Void) {
        guard let ip = LocalNetwork.ipv4Address() else {
            completion(.failure(ServerError.noNetwork))
            return
        }
        do {
            let listener = try NWListener(using: .tcp, on: .any)
            listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
            listener.stateUpdateHandler = { [weak self, weak listener] state in
                guard let self else { return }
                switch state {
                case .ready:
                    guard let port = listener?.port?.rawValue,
                          let url = URL(string: "http://\(ip):\(port)/sign/\(self.token)") else { return }
                    DispatchQueue.main.async { completion(.success(url)) }
                case .failed(let error):
                    DispatchQueue.main.async { completion(.failure(error)) }
                default:
                    break
                }
            }
            listener.start(queue: queue)
            self.listener = listener
        } catch {
            completion(.failure(error))
        }
    }

    func stop() {
        listener?.cancel()
        listener = nil
    }

    // MARK: - Connections

    private func accept(_ connection: NWConnection) {
        connection.start(queue: queue)
        receive(on: connection, buffer: Data())
    }

    private func receive(on connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, isComplete, error in
            guard let self else { connection.cancel(); return }
            var buffer = buffer
            if let data { buffer.append(data) }
            if let request = HTTPRequest.parse(buffer) {
                self.respond(to: request, on: connection)
            } else if isComplete || error != nil || buffer.count > 2_000_000 {
                connection.cancel()
            } else {
                self.receive(on: connection, buffer: buffer)
            }
        }
    }

    private func respond(to request: HTTPRequest, on connection: NWConnection) {
        let signPath = "/sign/\(token)"
        switch (request.method, request.path) {
        case ("GET", signPath):
            DispatchQueue.main.async { self.onPageOpened?() }
            send(connection, status: "200 OK", type: "text/html; charset=utf-8", body: Data(PhoneSignaturePage.html.utf8))

        case ("POST", signPath):
            guard !delivered else {
                send(connection, status: "410 Gone", type: "text/plain", body: Data("This signature request has already been used.".utf8))
                return
            }
            guard let payload = try? JSONDecoder().decode(Payload.self, from: request.body),
                  !payload.strokes.isEmpty else {
                send(connection, status: "400 Bad Request", type: "text/plain", body: Data("The signature could not be read.".utf8))
                return
            }
            delivered = true
            let strokes = payload.strokes.map { stroke in
                stroke.compactMap { $0.count >= 2 ? CGPoint(x: $0[0], y: $0[1]) : nil }
            }
            DispatchQueue.main.async { self.onSignature?(strokes) }
            send(connection, status: "200 OK", type: "application/json", body: Data(#"{"ok":true}"#.utf8))

        case (_, let path) where path.hasPrefix("/sign/"):
            send(connection, status: "403 Forbidden", type: "text/html; charset=utf-8",
                 body: Data("<meta name=viewport content='width=device-width'><h2 style='font-family:-apple-system'>This QR code has expired. Scan the new code on your Mac.</h2>".utf8))

        default:
            send(connection, status: "404 Not Found", type: "text/plain", body: Data("Not found".utf8))
        }
    }

    private func send(_ connection: NWConnection, status: String, type: String, body: Data) {
        let head = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(body.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        var response = Data(head.utf8)
        response.append(body)
        connection.send(content: response, completion: .contentProcessed { _ in connection.cancel() })
    }

    private struct Payload: Decodable {
        let width: Double
        let height: Double
        let strokes: [[[Double]]]
    }
}

struct HTTPRequest {
    let method: String
    let path: String
    let body: Data

    /// Parses a complete request, or returns nil while more bytes are still needed.
    static func parse(_ data: Data) -> HTTPRequest? {
        guard let headerEnd = data.range(of: Data("\r\n\r\n".utf8)),
              let head = String(data: data[data.startIndex..<headerEnd.lowerBound], encoding: .utf8) else { return nil }
        let lines = head.components(separatedBy: "\r\n")
        let requestLine = lines.first?.split(separator: " ") ?? []
        guard requestLine.count >= 2 else { return nil }

        var length = 0
        for line in lines.dropFirst() {
            let kv = line.split(separator: ":", maxSplits: 1)
            if kv.count == 2, kv[0].trimmingCharacters(in: .whitespaces).lowercased() == "content-length" {
                length = Int(kv[1].trimmingCharacters(in: .whitespaces)) ?? 0
            }
        }
        let bodyStart = headerEnd.upperBound
        guard data.distance(from: bodyStart, to: data.endIndex) >= length else { return nil }
        let body = Data(data[bodyStart..<data.index(bodyStart, offsetBy: length)])
        let path = String(requestLine[1].split(separator: "?", maxSplits: 1).first ?? "")
        return HTTPRequest(method: String(requestLine[0]), path: path, body: body)
    }
}
