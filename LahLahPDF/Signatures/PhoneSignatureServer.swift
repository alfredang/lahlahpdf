import Foundation
import Network
import Security
import dnssd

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
    /// Reports whether macOS lets this app use the local network (Privacy & Security ▸
    /// Local Network). While it doesn't, the phone's connection is silently refused.
    /// Called on the main queue whenever the answer changes.
    var onLocalNetworkAccess: ((Bool) -> Void)?

    /// Bonjour type browsed only to trigger, and detect, macOS local network permission.
    /// Must be listed under NSBonjourServices in Info.plist.
    static let bonjourType = "_lahlahpdf._tcp"

    let token: String
    private var listener: NWListener?
    private var browser: NWBrowser?
    private var probe: NWConnection?
    private var probeTimer: DispatchSourceTimer?
    private var lastAccess: Bool?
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
            requestLocalNetworkAccess()
        } catch {
            completion(.failure(error))
        }
    }

    func stop() {
        listener?.cancel()
        listener = nil
        browser?.cancel()
        browser = nil
        probeTimer?.cancel()
        probeTimer = nil
        probe?.cancel()
        probe = nil
    }

    /// Since macOS 15, an app may not exchange traffic with other devices on the local
    /// network until the user allows it, and merely listening never shows the prompt, so the
    /// phone's request is dropped and the Mac waits forever. Browsing for a Bonjour service
    /// is local network activity: it shows the "find devices on your local network" prompt
    /// the first time, and fails with PolicyDenied while access is off.
    private func requestLocalNetworkAccess() {
        let parameters = NWParameters()
        parameters.includePeerToPeer = false
        let browser = NWBrowser(for: .bonjour(type: Self.bonjourType, domain: nil), using: parameters)
        browser.stateUpdateHandler = { [weak self] state in
            switch state {
            case .waiting(let error), .failed(let error):
                if case .dns(let code) = error, code == DNSServiceErrorType(kDNSServiceErr_PolicyDenied) {
                    self?.report(access: false)
                }
            default:
                break
            }
        }
        browser.browseResultsChangedHandler = { _, _ in }
        browser.start(queue: queue)
        self.browser = browser

        // A refused phone connection never reaches the listener, so ask directly: a UDP path to
        // another address on this subnet waits with EPERM (or `.localNetworkDenied`) while access
        // is off. Re-check every 2 s so the sheet recovers as soon as the user switches it on.
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + 0.5, repeating: 2)
        timer.setEventHandler { [weak self] in self?.probeLocalNetwork() }
        timer.resume()
        probeTimer = timer
    }

    private func probeLocalNetwork() {
        guard let peer = LocalNetwork.peerAddress() else { return }
        probe?.cancel()
        let connection = NWConnection(host: NWEndpoint.Host(peer), port: 9, using: .udp)
        connection.stateUpdateHandler = { [weak self, weak connection] state in
            guard let self, let connection else { return }
            switch state {
            case .ready:
                self.report(access: true)
                connection.cancel()
            case .waiting(let error):
                // macOS 26 reports a denied local network as EPERM on a "satisfied" path;
                // older releases use the path's unsatisfied reason instead.
                if case .posix(.EPERM) = error {
                    self.report(access: false)
                } else if connection.currentPath?.unsatisfiedReason == .localNetworkDenied {
                    self.report(access: false)
                }
                connection.cancel()
            case .failed:
                connection.cancel()
            default:
                break
            }
        }
        connection.start(queue: queue)
        probe = connection
    }

    private func report(access: Bool) {
        guard access != lastAccess else { return }
        lastAccess = access
        DispatchQueue.main.async { self.onLocalNetworkAccess?(access) }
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
