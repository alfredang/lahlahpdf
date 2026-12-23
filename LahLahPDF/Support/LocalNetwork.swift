import Foundation

enum LocalNetwork {
    /// The Mac's IPv4 address on the local network, preferring Wi-Fi/Ethernet (en*) interfaces.
    static func ipv4Address() -> String? {
        ipv4Interface()?.ip
    }

    /// Another address on the Mac's own subnet (the first host, usually the router). Used only
    /// to ask macOS whether this app may reach the local network; nothing needs to answer there.
    static func peerAddress() -> String? {
        guard let iface = ipv4Interface(),
              let ip = parse(iface.ip), let mask = parse(iface.netmask) else { return nil }
        var host = (ip & mask) + 1
        if host == ip { host += 1 }
        return [24, 16, 8, 0].map { String((host >> UInt32($0)) & 0xff) }.joined(separator: ".")
    }

    private static func parse(_ dotted: String) -> UInt32? {
        let parts = dotted.split(separator: ".").compactMap { UInt32($0) }
        guard parts.count == 4, parts.allSatisfy({ $0 < 256 }) else { return nil }
        return parts.reduce(0) { $0 << 8 | $1 }
    }

    private static func ipv4Interface() -> (ip: String, netmask: String)? {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return nil }
        defer { freeifaddrs(ifaddr) }

        var candidates: [(name: String, ip: String, netmask: String)] = []
        for ptr in sequence(first: first, next: { $0.pointee.ifa_next }) {
            let flags = Int32(ptr.pointee.ifa_flags)
            guard let addr = ptr.pointee.ifa_addr,
                  addr.pointee.sa_family == UInt8(AF_INET),
                  flags & IFF_UP != 0,
                  flags & IFF_LOOPBACK == 0 else { continue }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count),
                              nil, 0, NI_NUMERICHOST) == 0 else { continue }
            let ip = String(cString: host)
            if ip.hasPrefix("169.254.") { continue } // link-local, unreachable from a phone
            var mask = "255.255.255.0"
            if let netmask = ptr.pointee.ifa_netmask {
                var maskHost = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                if getnameinfo(netmask, socklen_t(netmask.pointee.sa_len), &maskHost, socklen_t(maskHost.count),
                               nil, 0, NI_NUMERICHOST) == 0 {
                    mask = String(cString: maskHost)
                }
            }
            candidates.append((String(cString: ptr.pointee.ifa_name), ip, mask))
        }
        let best = candidates.first(where: { $0.name == "en0" })
            ?? candidates.first(where: { $0.name.hasPrefix("en") })
            ?? candidates.first
        return best.map { ($0.ip, $0.netmask) }
    }
}
