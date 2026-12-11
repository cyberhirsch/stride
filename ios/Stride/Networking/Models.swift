import Foundation
import CoreLocation

struct UserRecord: Codable, Equatable {
    let id: String
    var email: String?
    var name: String?
}

struct AuthResponse: Decodable {
    let token: String
    let record: UserRecord
}

struct ListResponse<T: Decodable>: Decodable {
    let items: [T]
}

/// Map list item (fields= subset from the bbox query).
struct PhotoSummary: Decodable, Identifiable, Equatable {
    let id: String
    let collectionId: String?
    let image: String
    let lat: Double
    let lon: Double
    let heading: Double?
    let hasHeading: Bool?
    let fovH: Double?
    let capturedAt: String?
    let title: String?
    /// "panoramax" / "commons" for photos hosted elsewhere; then `image` is empty.
    var source: String? = nil
    var external: External? = nil

    enum CodingKeys: String, CodingKey {
        case id, collectionId, image, lat, lon, heading, title, source, external
        case hasHeading = "has_heading"
        case fovH = "fov_h"
        case capturedAt = "captured_at"
    }

    var ext: External? { (source ?? "").isEmpty ? nil : external }

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: lat, longitude: lon)
    }

    /// Heading only when it was actually measured (PocketBase stores absent numbers as 0).
    var measuredHeading: Double? {
        guard hasHeading == true, let heading else { return nil }
        return heading
    }
}

struct PhotoDetail: Decodable {
    let id: String
    let image: String
    let author: String?
    let title: String?
    let license: String?
    let platform: String?
    let device: String?
    let capturedAt: String?
    let lat: Double?
    let lon: Double?
    let gpsAccuracy: Double?
    let heading: Double?
    let headingAccuracy: Double?
    let hasHeading: Bool?
    let hasTilt: Bool?
    let pitch: Double?
    let roll: Double?
    let fovH: Double?
    let fovV: Double?
    let focalLength35mm: Double?
    let width: Double?
    let height: Double?
    var source: String? = nil
    var external: External? = nil
    let expand: Expand?

    struct Expand: Decodable {
        let author: UserRecord?
    }

    enum CodingKeys: String, CodingKey {
        case id, image, author, title, license, platform, device, lat, lon, heading, pitch, roll, width, height, expand
        case source, external
        case capturedAt = "captured_at"
        case gpsAccuracy = "gps_accuracy"
        case headingAccuracy = "heading_accuracy"
        case hasHeading = "has_heading"
        case hasTilt = "has_tilt"
        case fovH = "fov_h"
        case fovV = "fov_v"
        case focalLength35mm = "focal_length_35mm"
    }

    var ext: External? { (source ?? "").isEmpty ? nil : external }

    var authorName: String? {
        if let ext, !ext.author.isEmpty { return ext.author }
        guard let user = expand?.author else { return nil }
        if let name = user.name, !name.isEmpty { return name }
        return nil
    }
}

/// Where an imported photo lives and how to credit it (see API.md "External photos").
struct External: Decodable, Equatable {
    var image: String = ""
    var thumb: String = ""
    var original: String = ""
    var page: String = ""
    var author: String = ""
    var licenseName: String = ""
    var licenseUrl: String = ""

    enum CodingKeys: String, CodingKey {
        case image, thumb, original, page, author
        case licenseName = "license_name"
        case licenseUrl = "license_url"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        image = try c.decodeIfPresent(String.self, forKey: .image) ?? ""
        thumb = try c.decodeIfPresent(String.self, forKey: .thumb) ?? ""
        original = try c.decodeIfPresent(String.self, forKey: .original) ?? ""
        page = try c.decodeIfPresent(String.self, forKey: .page) ?? ""
        author = try c.decodeIfPresent(String.self, forKey: .author) ?? ""
        licenseName = try c.decodeIfPresent(String.self, forKey: .licenseName) ?? ""
        licenseUrl = try c.decodeIfPresent(String.self, forKey: .licenseUrl) ?? ""
    }

    static func sourceName(_ source: String?) -> String {
        switch source {
        case "panoramax": return "Panoramax"
        case "commons": return "Wikimedia Commons"
        default: return source ?? ""
        }
    }
}

/// PocketBase error body: {status, message, data: {field: {code, message}}}.
struct PBErrorBody: Decodable {
    struct FieldError: Decodable {
        let code: String?
        let message: String?
    }

    let status: Int?
    let message: String?
    let data: [String: FieldError]?

    var readable: String {
        var parts: [String] = []
        if let message, !message.isEmpty { parts.append(message) }
        if let data {
            for key in data.keys.sorted() {
                if let m = data[key]?.message { parts.append("\(key): \(m)") }
            }
        }
        return parts.joined(separator: "\n")
    }
}

enum PBDate {
    /// PocketBase returns "2026-10-04 09:12:33.123Z"; also accepts RFC 3339.
    static func parse(_ text: String?) -> Date? {
        guard var s = text?.trimmingCharacters(in: .whitespaces), !s.isEmpty else { return nil }
        s = s.replacingOccurrences(of: " ", with: "T")
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = withFraction.date(from: s) { return d }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: s)
    }

    /// ISO 8601 UTC with milliseconds, e.g. 2026-10-04T09:12:33.123Z.
    static func format(_ date: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        f.timeZone = TimeZone(secondsFromGMT: 0)
        return f.string(from: date)
    }
}
