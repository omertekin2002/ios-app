// The market feed (`market.json`, schema version 4) read in Swift, with the byte-level JSON reader
// and the ISO 8601 time helpers the funds archive shares.
//
// The reader accepts exactly what the app's `parseMarketSnapshot` (`src/data/market/schema.ts`)
// accepts. Anything it does not accept, including anything it is unsure about (a timestamp format
// it does not read, nesting deeper than it follows), is handed to JavaScript as the body as served,
// so the app's own reader throws its exact `UnsupportedSchemaError` or `InvalidMarketDataError`.
// Foundation only, so the parsing can be tested off-device.

import Foundation
#if canImport(ExpoModulesCore)
import ExpoModulesCore
#endif

// MARK: - JSON bytes

/// Malformed JSON, or JSON the reader does not follow (too deep).
struct VadeJSONError: Error {}

/**
 A cursor over UTF-8 JSON text with exactly `JSON.parse`'s grammar: only space, tab, line feed and
 carriage return as whitespace, no control characters inside strings, numbers as
 `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?` read to the nearest `Double` (so `1e400` is
 infinite, as in JavaScript), and nothing but whitespace after the value.

 Strings are decoded to UTF-8 bytes. Bytes that are not valid UTF-8 become U+FFFD, as `fetch`'s
 text decoding makes them, and a lone surrogate escape (`\ud800`) becomes U+FFFD too.
 */
struct VadeJSONReader {
  private let bytes: UnsafePointer<UInt8>
  let count: Int
  private(set) var position = 0
  /// Whether a string held a lone surrogate escape, which JavaScript keeps and Swift can't: readers
  /// that must match JavaScript exactly then decline the input.
  private(set) var sawLoneSurrogate = false

  /// `nil` for empty input, which is never JSON.
  init?(_ buffer: UnsafeBufferPointer<UInt8>) {
    guard let base = buffer.baseAddress, buffer.count > 0 else {
      return nil
    }
    bytes = base
    count = buffer.count
    // A UTF-8 byte order mark, which `fetch`'s text decoding drops.
    if count >= 3 && base[0] == 0xEF && base[1] == 0xBB && base[2] == 0xBF {
      position = 3
    }
  }

  // MARK: Bytes

  static let quote: UInt8 = 0x22
  static let backslash: UInt8 = 0x5C
  static let comma: UInt8 = 0x2C
  static let colon: UInt8 = 0x3A
  static let openBrace: UInt8 = 0x7B
  static let closeBrace: UInt8 = 0x7D
  static let openBracket: UInt8 = 0x5B
  static let closeBracket: UInt8 = 0x5D

  /// The kind of the value that starts at the cursor (after whitespace).
  enum Kind {
    case object
    case array
    case string
    case number
    case bool
    case null
  }

  /// Skips whitespace and returns the next value's kind.
  mutating func peekKind() throws -> Kind {
    skipWhitespace()
    guard position < count else {
      throw VadeJSONError()
    }
    switch bytes[position] {
    case Self.openBrace: return .object
    case Self.openBracket: return .array
    case Self.quote: return .string
    case 0x2D, 0x30...0x39: return .number
    case 0x74, 0x66: return .bool
    case 0x6E: return .null
    default: throw VadeJSONError()
    }
  }

  @inline(__always)
  mutating func skipWhitespace() {
    while position < count {
      switch bytes[position] {
      case 0x20, 0x09, 0x0A, 0x0D:
        position += 1
      default:
        return
      }
    }
  }

  @inline(__always)
  private mutating func expect(_ byte: UInt8) throws {
    skipWhitespace()
    guard position < count, bytes[position] == byte else {
      throw VadeJSONError()
    }
    position += 1
  }

  /// Requires that only whitespace is left.
  mutating func finish() throws {
    skipWhitespace()
    guard position == count else {
      throw VadeJSONError()
    }
  }

  // MARK: Containers

  /**
   Reads an object, calling `member` with each key (decoded) while the cursor is at its value;
   `member` must read or skip that value.
   */
  mutating func readObject(_ member: (inout VadeJSONReader, VadeJSONKey) throws -> Void) throws {
    try expect(Self.openBrace)
    skipWhitespace()
    if position < count && bytes[position] == Self.closeBrace {
      position += 1
      return
    }
    while true {
      skipWhitespace()
      let key = try readKey()
      try expect(Self.colon)
      try member(&self, key)
      skipWhitespace()
      guard position < count else {
        throw VadeJSONError()
      }
      let next = bytes[position]
      position += 1
      if next == Self.comma {
        continue
      }
      if next == Self.closeBrace {
        return
      }
      throw VadeJSONError()
    }
  }

  /// Reads an array, calling `element` with each index while the cursor is at that element.
  mutating func readArray(_ element: (inout VadeJSONReader, Int) throws -> Void) throws {
    try expect(Self.openBracket)
    skipWhitespace()
    if position < count && bytes[position] == Self.closeBracket {
      position += 1
      return
    }
    var index = 0
    while true {
      try element(&self, index)
      index += 1
      skipWhitespace()
      guard position < count else {
        throw VadeJSONError()
      }
      let next = bytes[position]
      position += 1
      if next == Self.comma {
        continue
      }
      if next == Self.closeBracket {
        return
      }
      throw VadeJSONError()
    }
  }

  /// Skips one value of any kind, however deeply nested, without recursion.
  mutating func skipValue() throws {
    // `true` for an object, `false` for an array.
    var containers: [Bool] = []
    while true {
      // At the start of a value.
      skipWhitespace()
      guard position < count else {
        throw VadeJSONError()
      }
      var closedValue = true
      switch bytes[position] {
      case Self.openBrace:
        position += 1
        skipWhitespace()
        if position < count && bytes[position] == Self.closeBrace {
          position += 1
        } else {
          containers.append(true)
          try skipString()
          try expect(Self.colon)
          closedValue = false
        }
      case Self.openBracket:
        position += 1
        skipWhitespace()
        if position < count && bytes[position] == Self.closeBracket {
          position += 1
        } else {
          containers.append(false)
          closedValue = false
        }
      case Self.quote:
        try skipString()
      case 0x2D, 0x30...0x39:
        _ = try scanNumber()
      case 0x74, 0x66:
        _ = try readBool()
      case 0x6E:
        try readNull()
      default:
        throw VadeJSONError()
      }
      guard closedValue else {
        continue
      }
      // After a complete value: close containers until one continues with another value.
      while true {
        guard let isObject = containers.last else {
          return
        }
        skipWhitespace()
        guard position < count else {
          throw VadeJSONError()
        }
        let next = bytes[position]
        position += 1
        if next == Self.comma {
          if isObject {
            skipWhitespace()
            try skipString()
            try expect(Self.colon)
          }
          break
        }
        if next == (isObject ? Self.closeBrace : Self.closeBracket) {
          containers.removeLast()
          continue
        }
        throw VadeJSONError()
      }
    }
  }

  // MARK: Literals

  mutating func readBool() throws -> Bool {
    skipWhitespace()
    if matchLiteral([0x74, 0x72, 0x75, 0x65]) {
      return true
    }
    if matchLiteral([0x66, 0x61, 0x6C, 0x73, 0x65]) {
      return false
    }
    throw VadeJSONError()
  }

  mutating func readNull() throws {
    skipWhitespace()
    guard matchLiteral([0x6E, 0x75, 0x6C, 0x6C]) else {
      throw VadeJSONError()
    }
  }

  private mutating func matchLiteral(_ literal: [UInt8]) -> Bool {
    guard position + literal.count <= count else {
      return false
    }
    for (offset, byte) in literal.enumerated() where bytes[position + offset] != byte {
      return false
    }
    position += literal.count
    return true
  }

  // MARK: Strings

  /// A key: its raw bytes in the input when it has no escapes, else its decoded bytes.
  private mutating func readKey() throws -> VadeJSONKey {
    guard position < count, bytes[position] == Self.quote else {
      throw VadeJSONError()
    }
    var cursor = position + 1
    while cursor < count {
      let byte = bytes[cursor]
      if byte == Self.quote {
        let key = VadeJSONKey(raw: UnsafeBufferPointer(start: bytes + position + 1, count: cursor - position - 1))
        position = cursor + 1
        return key
      }
      if byte == Self.backslash {
        return VadeJSONKey(decoded: try readStringBytes())
      }
      if byte < 0x20 {
        throw VadeJSONError()
      }
      cursor += 1
    }
    throw VadeJSONError()
  }

  private mutating func skipString() throws {
    guard position < count, bytes[position] == Self.quote else {
      throw VadeJSONError()
    }
    position += 1
    while position < count {
      let byte = bytes[position]
      if byte == Self.quote {
        position += 1
        return
      }
      if byte == Self.backslash {
        position += 1
        guard position < count else {
          throw VadeJSONError()
        }
        switch bytes[position] {
        case Self.quote, Self.backslash, 0x2F, 0x62, 0x66, 0x6E, 0x72, 0x74:
          position += 1
        case 0x75:
          position += 1
          _ = try readHex4()
        default:
          throw VadeJSONError()
        }
        continue
      }
      if byte < 0x20 {
        throw VadeJSONError()
      }
      position += 1
    }
    throw VadeJSONError()
  }

  /// Reads a string value as UTF-8 bytes (see the type's note on invalid UTF-8).
  mutating func readStringBytes() throws -> [UInt8] {
    skipWhitespace()
    guard position < count, bytes[position] == Self.quote else {
      throw VadeJSONError()
    }
    position += 1
    let start = position
    var nonASCII = false
    // Fast path: no escapes.
    while position < count {
      let byte = bytes[position]
      if byte == Self.quote {
        let out = Array(UnsafeBufferPointer(start: bytes + start, count: position - start))
        position += 1
        return nonASCII ? Self.repaired(out) : out
      }
      if byte == Self.backslash {
        break
      }
      if byte < 0x20 {
        throw VadeJSONError()
      }
      if byte >= 0x80 {
        nonASCII = true
      }
      position += 1
    }
    var out = Array(UnsafeBufferPointer(start: bytes + start, count: position - start))
    while position < count {
      let byte = bytes[position]
      if byte == Self.quote {
        position += 1
        return nonASCII ? Self.repaired(out) : out
      }
      if byte < 0x20 {
        throw VadeJSONError()
      }
      guard byte == Self.backslash else {
        if byte >= 0x80 {
          nonASCII = true
        }
        out.append(byte)
        position += 1
        continue
      }
      position += 1
      guard position < count else {
        throw VadeJSONError()
      }
      let escape = bytes[position]
      position += 1
      switch escape {
      case Self.quote: out.append(Self.quote)
      case Self.backslash: out.append(Self.backslash)
      case 0x2F: out.append(0x2F)
      case 0x62: out.append(0x08)
      case 0x66: out.append(0x0C)
      case 0x6E: out.append(0x0A)
      case 0x72: out.append(0x0D)
      case 0x74: out.append(0x09)
      case 0x75:
        var scalar = try readHex4()
        if scalar >= 0xD800 && scalar <= 0xDBFF {
          // A high surrogate: combined with a following low surrogate escape, else replaced.
          if position + 6 <= count && bytes[position] == Self.backslash && bytes[position + 1] == 0x75 {
            let saved = position
            position += 2
            let low = try readHex4()
            if low >= 0xDC00 && low <= 0xDFFF {
              scalar = 0x10000 + ((scalar - 0xD800) << 10) + (low - 0xDC00)
            } else {
              position = saved
              scalar = 0xFFFD
              sawLoneSurrogate = true
            }
          } else {
            scalar = 0xFFFD
            sawLoneSurrogate = true
          }
        } else if scalar >= 0xDC00 && scalar <= 0xDFFF {
          scalar = 0xFFFD
          sawLoneSurrogate = true
        }
        Self.appendUTF8(scalar, to: &out)
      default:
        throw VadeJSONError()
      }
    }
    throw VadeJSONError()
  }

  /// Reads a string value.
  mutating func readString() throws -> String {
    return String(decoding: try readStringBytes(), as: UTF8.self)
  }

  private mutating func readHex4() throws -> UInt32 {
    guard position + 4 <= count else {
      throw VadeJSONError()
    }
    var value: UInt32 = 0
    for _ in 0..<4 {
      let byte = bytes[position]
      let digit: UInt32
      switch byte {
      case 0x30...0x39: digit = UInt32(byte - 0x30)
      case 0x41...0x46: digit = UInt32(byte - 0x41 + 10)
      case 0x61...0x66: digit = UInt32(byte - 0x61 + 10)
      default: throw VadeJSONError()
      }
      value = value << 4 | digit
      position += 1
    }
    return value
  }

  static func appendUTF8(_ scalar: UInt32, to out: inout [UInt8]) {
    switch scalar {
    case 0..<0x80:
      out.append(UInt8(scalar))
    case 0x80..<0x800:
      out.append(UInt8(0xC0 | (scalar >> 6)))
      out.append(UInt8(0x80 | (scalar & 0x3F)))
    case 0x800..<0x10000:
      out.append(UInt8(0xE0 | (scalar >> 12)))
      out.append(UInt8(0x80 | ((scalar >> 6) & 0x3F)))
      out.append(UInt8(0x80 | (scalar & 0x3F)))
    default:
      out.append(UInt8(0xF0 | (scalar >> 18)))
      out.append(UInt8(0x80 | ((scalar >> 12) & 0x3F)))
      out.append(UInt8(0x80 | ((scalar >> 6) & 0x3F)))
      out.append(UInt8(0x80 | (scalar & 0x3F)))
    }
  }

  /// `bytes` with every invalid UTF-8 sequence replaced by U+FFFD (unchanged when valid).
  static func repaired(_ bytes: [UInt8]) -> [UInt8] {
    return Array(String(decoding: bytes, as: UTF8.self).utf8)
  }

  // MARK: Numbers

  /// Exact powers of ten: a `Double` holds each one exactly.
  private static let exactPowersOfTen: [Double] = [
    1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11,
    1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
  ]

  /// Reads a number, rounded to the nearest `Double` as `JSON.parse` does.
  mutating func readNumber() throws -> Double {
    skipWhitespace()
    let start = position
    let scanned = try scanNumber()
    if let value = scanned {
      return value
    }
    // More digits than the fast path holds exactly: the standard library's correctly rounded parse.
    let text = String(decoding: UnsafeBufferPointer(start: bytes + start, count: position - start), as: UTF8.self)
    guard let value = Double(text) else {
      throw VadeJSONError()
    }
    return value
  }

  /**
   Moves past a number, checking its grammar. Returns its value when it is exact in one rounding
   (at most 15 significant digits and a power of ten up to 22, Clinger's fast path), else `nil`.
   */
  private mutating func scanNumber() throws -> Double? {
    var negative = false
    if position < count && bytes[position] == 0x2D {
      negative = true
      position += 1
    }
    guard position < count else {
      throw VadeJSONError()
    }
    var mantissa: UInt64 = 0
    var digits = 0
    var exact = true
    var exponent = 0
    let first = bytes[position]
    if first == 0x30 {
      position += 1
    } else if first >= 0x31 && first <= 0x39 {
      while position < count, bytes[position] >= 0x30 && bytes[position] <= 0x39 {
        let digit = UInt64(bytes[position] - 0x30)
        if digits < 19 {
          mantissa = mantissa * 10 + digit
          digits += 1
        } else {
          exact = false
          exponent += 1
        }
        position += 1
      }
    } else {
      throw VadeJSONError()
    }
    if position < count && bytes[position] == 0x2E {
      position += 1
      guard position < count, bytes[position] >= 0x30 && bytes[position] <= 0x39 else {
        throw VadeJSONError()
      }
      while position < count, bytes[position] >= 0x30 && bytes[position] <= 0x39 {
        let digit = UInt64(bytes[position] - 0x30)
        if mantissa == 0 && digit == 0 {
          // A leading zero of the fraction: only shifts the point.
          exponent -= 1
        } else if digits < 19 {
          mantissa = mantissa * 10 + digit
          digits += 1
          exponent -= 1
        } else {
          exact = false
        }
        position += 1
      }
    }
    if position < count && (bytes[position] == 0x65 || bytes[position] == 0x45) {
      position += 1
      var exponentNegative = false
      if position < count && (bytes[position] == 0x2B || bytes[position] == 0x2D) {
        exponentNegative = bytes[position] == 0x2D
        position += 1
      }
      guard position < count, bytes[position] >= 0x30 && bytes[position] <= 0x39 else {
        throw VadeJSONError()
      }
      var explicit = 0
      while position < count, bytes[position] >= 0x30 && bytes[position] <= 0x39 {
        if explicit < 100_000 {
          explicit = explicit * 10 + Int(bytes[position] - 0x30)
        }
        position += 1
      }
      exponent += exponentNegative ? -explicit : explicit
    }
    if mantissa == 0 && exact {
      return negative ? -0.0 : 0.0
    }
    guard exact, digits <= 15, exponent >= -22, exponent <= 22 else {
      return nil
    }
    let value = Double(mantissa)
    let scaled = exponent >= 0 ? value * Self.exactPowersOfTen[exponent] : value / Self.exactPowersOfTen[-exponent]
    return negative ? -scaled : scaled
  }
}

/// An object key, compared against the ASCII names the readers look for.
struct VadeJSONKey {
  private let raw: UnsafeBufferPointer<UInt8>?
  private let decoded: [UInt8]?

  init(raw: UnsafeBufferPointer<UInt8>) {
    self.raw = raw
    self.decoded = nil
  }

  init(decoded: [UInt8]) {
    self.raw = nil
    self.decoded = decoded
  }

  /// Whether the key is exactly `name` (an ASCII literal).
  func `is`(_ name: StaticString) -> Bool {
    let count = name.utf8CodeUnitCount
    let pointer = name.utf8Start
    if let raw {
      guard raw.count == count else {
        return false
      }
      for index in 0..<count where raw[index] != pointer[index] {
        return false
      }
      return true
    }
    guard let decoded, decoded.count == count else {
      return false
    }
    for index in 0..<count where decoded[index] != pointer[index] {
      return false
    }
    return true
  }

  /// The key as a string (repairing invalid UTF-8 as string values are).
  var string: String {
    if let raw {
      return String(decoding: raw, as: UTF8.self)
    }
    return String(decoding: decoded ?? [], as: UTF8.self)
  }
}

// MARK: - A small JSON tree (the market feed is about 28 KB)

/// A parsed JSON value. Objects keep their keys in first-seen order, and a repeated key keeps its
/// first position and its last value, as `JSON.parse` does.
indirect enum VadeJSONValue {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([VadeJSONValue])
  case object(VadeJSONObject)

  /// Deeper than this, the reader gives up and the app's own reader decides.
  static let maximumDepth = 64

  static func parse(_ data: Data) -> VadeJSONValue? {
    return data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> VadeJSONValue? in
      guard var reader = VadeJSONReader(raw.bindMemory(to: UInt8.self)) else {
        return nil
      }
      do {
        let value = try read(&reader, depth: 0)
        try reader.finish()
        return reader.sawLoneSurrogate ? nil : value
      } catch {
        return nil
      }
    }
  }

  private static func read(_ reader: inout VadeJSONReader, depth: Int) throws -> VadeJSONValue {
    guard depth < maximumDepth else {
      throw VadeJSONError()
    }
    switch try reader.peekKind() {
    case .null:
      try reader.readNull()
      return .null
    case .bool:
      return .bool(try reader.readBool())
    case .number:
      return .number(try reader.readNumber())
    case .string:
      return .string(try reader.readString())
    case .array:
      var elements: [VadeJSONValue] = []
      try reader.readArray { reader, _ in
        elements.append(try read(&reader, depth: depth + 1))
      }
      return .array(elements)
    case .object:
      var object = VadeJSONObject()
      try reader.readObject { reader, key in
        object.set(key.string, try read(&reader, depth: depth + 1))
      }
      return .object(object)
    }
  }
}

struct VadeJSONObject {
  private(set) var keys: [String] = []
  // Keyed by the exact UTF-8 bytes: Swift compares strings by canonical equivalence, JavaScript by
  // code units, so two differently encoded but equivalent keys are two properties.
  private var values: [[UInt8]: VadeJSONValue] = [:]

  mutating func set(_ key: String, _ value: VadeJSONValue) {
    if values.updateValue(value, forKey: Array(key.utf8)) == nil {
      keys.append(key)
    }
  }

  /// The value for `key`, or `nil` when the object has no such own property (`undefined`).
  subscript(key: String) -> VadeJSONValue? {
    return values[Array(key.utf8)]
  }
}

// MARK: - Times

/// ISO 8601 times as JavaScript's `Date.parse` and `toISOString` read and write them, without
/// `DateFormatter` (no allocation, no locale, safe on any thread).
enum VadeTime {
  /**
   Milliseconds since 1970 for `YYYY-MM-DD` (midnight UTC) or `YYYY-MM-DDTHH:MM[:SS[.fraction]]`
   followed by `Z`, `+HH:MM` or `-HH:MM` (or nothing, for the device's local time, as JavaScript).
   `nil` for anything else, including forms `Date.parse` may read differently on another engine:
   callers then leave the decision to the app's JavaScript.
   */
  static func epochMs(_ text: String) -> Double? {
    var text = text
    return text.withUTF8 { epochMs(utf8: $0) }
  }

  static func epochMs(utf8 bytes: UnsafeBufferPointer<UInt8>) -> Double? {
    let count = bytes.count
    var index = 0

    func digits(_ length: Int) -> Int? {
      guard index + length <= count else {
        return nil
      }
      var value = 0
      for offset in 0..<length {
        let byte = bytes[index + offset]
        guard byte >= 0x30 && byte <= 0x39 else {
          return nil
        }
        value = value * 10 + Int(byte - 0x30)
      }
      index += length
      return value
    }

    func take(_ byte: UInt8) -> Bool {
      guard index < count, bytes[index] == byte else {
        return false
      }
      index += 1
      return true
    }

    guard let year = digits(4), take(0x2D), let month = digits(2), take(0x2D), let day = digits(2) else {
      return nil
    }
    guard month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year: year, month: month) else {
      return nil
    }
    let days = Double(daysFromCivil(year: year, month: month, day: day))
    if index == count {
      return days * 86_400_000
    }
    guard take(0x54), let hour = digits(2), take(0x3A), let minute = digits(2), hour <= 23, minute <= 59 else {
      return nil
    }
    var second = 0
    var millisecond = 0
    if take(0x3A) {
      guard let value = digits(2), value <= 59 else {
        return nil
      }
      second = value
      if take(0x2E) {
        var fractionDigits = 0
        while index < count, bytes[index] >= 0x30 && bytes[index] <= 0x39 {
          if fractionDigits < 3 {
            millisecond = millisecond * 10 + Int(bytes[index] - 0x30)
          }
          fractionDigits += 1
          index += 1
        }
        guard fractionDigits >= 1 && fractionDigits <= 9 else {
          return nil
        }
        if fractionDigits < 3 {
          for _ in fractionDigits..<3 {
            millisecond *= 10
          }
        }
      }
    }
    let local = days * 86_400_000 + Double(hour * 3_600_000 + minute * 60_000 + second * 1000 + millisecond)
    if index == count {
      // No offset: the device's local time, as JavaScript reads a date-time without one.
      let seconds = local / 1000
      let offset = TimeZone.current.secondsFromGMT(for: Date(timeIntervalSince1970: seconds))
      return local - Double(offset) * 1000
    }
    if take(0x5A) {
      return index == count ? local : nil
    }
    let sign: Double
    if take(0x2B) {
      sign = 1
    } else if take(0x2D) {
      sign = -1
    } else {
      return nil
    }
    guard let offsetHours = digits(2), take(0x3A), let offsetMinutes = digits(2), index == count,
      offsetHours <= 23, offsetMinutes <= 59
    else {
      return nil
    }
    return local - sign * Double(offsetHours * 3_600_000 + offsetMinutes * 60_000)
  }

  /// Days from 1970-01-01 to a proleptic Gregorian date (Howard Hinnant's `days_from_civil`).
  static func daysFromCivil(year: Int, month: Int, day: Int) -> Int {
    let y = month <= 2 ? year - 1 : year
    let era = (y >= 0 ? y : y - 399) / 400
    let yearOfEra = y - era * 400
    let dayOfYear = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1
    let dayOfEra = yearOfEra * 365 + yearOfEra / 4 - yearOfEra / 100 + dayOfYear
    return era * 146_097 + dayOfEra - 719_468
  }

  static func daysInMonth(year: Int, month: Int) -> Int {
    switch month {
    case 2:
      let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
      return leap ? 29 : 28
    case 4, 6, 9, 11:
      return 30
    default:
      return 31
    }
  }

  /// True when `candidate` is a later time than `reference`; false when either can't be read.
  static func isStrictlyNewer(_ candidate: String, than reference: String) -> Bool {
    if let candidateMs = epochMs(candidate), let referenceMs = epochMs(reference) {
      return candidateMs > referenceMs
    }
    if candidate.hasSuffix("Z") && reference.hasSuffix("Z") && candidate.utf8.count == reference.utf8.count {
      return candidate > reference
    }
    return false
  }

  /// Milliseconds since 1970, now.
  static func nowMs() -> Double {
    return Date().timeIntervalSince1970 * 1000
  }

  /// `epochMs` as JavaScript's `toISOString()` writes it, e.g. `2026-12-07T08:15:32.123Z`.
  static func isoString(epochMs: Double) -> String {
    guard epochMs.isFinite, abs(epochMs) < 8.64e15 else {
      return "1970-01-01T00:00:00.000Z"
    }
    let totalMs = Int64(epochMs.rounded(.down))
    let seconds = totalMs >= 0 ? totalMs / 1000 : (totalMs - 999) / 1000
    let millisecond = Int(totalMs - seconds * 1000)
    var time = time_t(seconds)
    var parts = tm()
    guard gmtime_r(&time, &parts) != nil else {
      return "1970-01-01T00:00:00.000Z"
    }
    var out = [UInt8]()
    out.reserveCapacity(24)
    func put(_ value: Int, _ width: Int) {
      var divisor = 1
      for _ in 1..<width {
        divisor *= 10
      }
      var rest = value
      while divisor > 0 {
        out.append(UInt8(0x30 + (rest / divisor) % 10))
        rest %= divisor
        divisor /= 10
      }
    }
    put(Int(parts.tm_year) + 1900, 4)
    out.append(0x2D)
    put(Int(parts.tm_mon) + 1, 2)
    out.append(0x2D)
    put(Int(parts.tm_mday), 2)
    out.append(0x54)
    put(Int(parts.tm_hour), 2)
    out.append(0x3A)
    put(Int(parts.tm_min), 2)
    out.append(0x3A)
    put(Int(parts.tm_sec), 2)
    out.append(0x2E)
    put(millisecond, 3)
    out.append(0x5A)
    return String(decoding: out, as: UTF8.self)
  }

  /// Now, as `toISOString()` writes it.
  static func isoNow() -> String {
    return isoString(epochMs: nowMs())
  }
}

// MARK: - The market feed

struct NativeMarketContractValue {
  var symbol: String
  var label: String
  var maturityDate: String
  var daysToMaturity: Double
  var last: Double?
  var bid: Double?
  var ask: Double?
  var changePercent: Double?
  var premiumPercent: Double?
  var annualizedYieldPercent: Double?
  var updatedAt: String?
  var status: String
  var annualizedPremiumPercent: Double?
  var dailyYieldPercent: Double?
  var monthlyYieldPercent: Double?
  var source: String?
  var open: Double?
  var high: Double?
  var low: Double?
  var volume: Double?
}

struct NativeMarketSpotValue {
  var last: Double
  var changePercent: Double?
  var updatedAt: String?
}

/// One past window of the spot's published pace (`schema.ts`'s `SpotPaceWindow`).
struct NativeMarketSpotPaceWindowValue {
  var lookbackDays: Double
  var startDate: String
  var startSpot: Double
  var endDate: String
  var endSpot: Double
  var annualizedPercent: Double
}

/// A market's published spot pace (`schema.ts`'s `SpotTrend`): the headline window's fields, then the rest.
struct NativeMarketSpotTrendValue {
  var lookbackDays: Double
  var startDate: String
  var startSpot: Double
  var endDate: String
  var endSpot: Double
  var annualizedPercent: Double
  var selection: String?
  var source: String?
  var windows: [NativeMarketSpotPaceWindowValue]
}

struct NativeMarketValue {
  var key: String
  var pair: String
  var priceDigits: Double
  var spot: NativeMarketSpotValue
  var spotTrend: NativeMarketSpotTrendValue?
  var contracts: [NativeMarketContractValue]
}

/// A validated `market.json`, exactly the fields and values `parseMarketSnapshot` returns.
struct NativeMarketSnapshotValue {
  var generatedAt: String
  /// `generatedAt` in milliseconds since 1970, for comparing two snapshots.
  var generatedAtMs: Double
  var marketDate: String
  var timezone: String
  var refreshIntervalMinutes: Double?
  var defaultMarket: String
  var marketOrder: [String]
  /// The keys of `markets` in the file's order.
  var marketKeys: [String]
  var markets: [String: NativeMarketValue]
}

/**
 Reads `market.json` with exactly `parseMarketSnapshot`'s rules: `nil` whenever that reader would
 throw (or this one is unsure), so the caller hands the body to JavaScript instead.
 */
enum VadeMarketParser {
  static let supportedSchemaVersion = 4.0

  static func parse(_ data: Data) -> NativeMarketSnapshotValue? {
    guard let json = VadeJSONValue.parse(data) else {
      return nil
    }
    return snapshot(json)
  }

  static func snapshot(_ json: VadeJSONValue) -> NativeMarketSnapshotValue? {
    guard case .object(let root) = json else {
      return nil
    }
    guard case .number(let version)? = root["schema_version"], version == supportedSchemaVersion else {
      return nil
    }
    guard case .object(let marketsValue)? = root["markets"] else {
      return nil
    }
    var markets: [String: NativeMarketValue] = [:]
    var marketKeys: [String] = []
    var exactKeys = Set<[UInt8]>()
    for key in marketsValue.keys {
      // `markets[key] = …` on a plain object sets the prototype for `__proto__`, and Swift's
      // dictionary would merge two canonically equal keys: both left to JavaScript.
      guard key != "__proto__", markets[key] == nil, let value = marketsValue[key],
        let market = market(expectedKey: key, value)
      else {
        return nil
      }
      markets[key] = market
      marketKeys.append(key)
      exactKeys.insert(Array(key.utf8))
    }

    guard case .array(let order)? = root["market_order"], !order.isEmpty else {
      return nil
    }
    var marketOrder: [String] = []
    marketOrder.reserveCapacity(order.count)
    for entry in order {
      guard case .string(let key) = entry, exactKeys.contains(Array(key.utf8)) else {
        return nil
      }
      marketOrder.append(key)
    }

    guard let defaultMarket = nonEmptyString(root["default_market"]), exactKeys.contains(Array(defaultMarket.utf8)) else {
      return nil
    }
    guard let generatedAt = nonEmptyString(root["generated_at"]), let generatedAtMs = VadeTime.epochMs(generatedAt) else {
      return nil
    }
    guard let marketDate = nonEmptyString(root["market_date"]), let timezone = nonEmptyString(root["timezone"]) else {
      return nil
    }
    let refreshIntervalMinutes: Double?
    switch root["refresh_interval_minutes"] {
    case nil, .null?:
      refreshIntervalMinutes = nil
    case .number(let minutes)? where isInteger(minutes) && minutes > 0:
      refreshIntervalMinutes = minutes
    default:
      return nil
    }

    return NativeMarketSnapshotValue(
      generatedAt: generatedAt,
      generatedAtMs: generatedAtMs,
      marketDate: marketDate,
      timezone: timezone,
      refreshIntervalMinutes: refreshIntervalMinutes,
      defaultMarket: defaultMarket,
      marketOrder: marketOrder,
      marketKeys: marketKeys,
      markets: markets
    )
  }

  private static func market(expectedKey: String, _ value: VadeJSONValue) -> NativeMarketValue? {
    guard case .object(let market) = value else {
      return nil
    }
    guard let key = nonEmptyString(market["key"]), key.utf8.elementsEqual(expectedKey.utf8) else {
      return nil
    }
    guard case .array(let contractValues)? = market["contracts"], !contractValues.isEmpty else {
      return nil
    }
    guard let pair = nonEmptyString(market["pair"]), let priceDigits = nonNegativeInteger(market["price_digits"]) else {
      return nil
    }
    guard case .object(let spotValue)? = market["spot"], let spot = spot(spotValue) else {
      return nil
    }
    var contracts: [NativeMarketContractValue] = []
    contracts.reserveCapacity(contractValues.count)
    for entry in contractValues {
      guard case .object(let object) = entry, let contract = contract(object) else {
        return nil
      }
      contracts.append(contract)
    }
    return NativeMarketValue(
      key: key,
      pair: pair,
      priceDigits: priceDigits,
      spot: spot,
      spotTrend: spotTrend(market["spot_trend"]),
      contracts: contracts
    )
  }

  /**
   `readSpotTrend`: optional extra data, so never a reason to decline. `nil` when `spot_trend` is
   absent, `null`, not an object, or when the headline's fields, `selection`, `source` (absent, `null`
   or a non-empty string) or `windows` (absent, `null` or a list) have the wrong shape; a window with
   the wrong shape is skipped.
   */
  private static func spotTrend(_ value: VadeJSONValue?) -> NativeMarketSpotTrendValue? {
    guard case .object(let trend)? = value, let headline = spotPaceWindow(trend) else {
      return nil
    }
    guard let selection = stringOrAbsent(trend["selection"]), let source = stringOrAbsent(trend["source"]) else {
      return nil
    }
    var windows: [NativeMarketSpotPaceWindowValue] = []
    switch trend["windows"] {
    case nil, .null?:
      break
    case .array(let entries)?:
      for entry in entries {
        if case .object(let object) = entry, let window = spotPaceWindow(object) {
          windows.append(window)
        }
      }
    default:
      return nil
    }
    return NativeMarketSpotTrendValue(
      lookbackDays: headline.lookbackDays,
      startDate: headline.startDate,
      startSpot: headline.startSpot,
      endDate: headline.endDate,
      endSpot: headline.endSpot,
      annualizedPercent: headline.annualizedPercent,
      selection: selection,
      source: source,
      windows: windows
    )
  }

  /// `readSpotPaceWindow`: `nil` when a field it shows has the wrong shape.
  private static func spotPaceWindow(_ window: VadeJSONObject) -> NativeMarketSpotPaceWindowValue? {
    guard case .number(let lookbackDays)? = window["lookback_days"], isInteger(lookbackDays), lookbackDays > 0,
      let startDate = calendarDate(window["start_date"]),
      let startSpot = finiteNumber(window["start_spot"]),
      let endDate = calendarDate(window["end_date"]),
      let endSpot = finiteNumber(window["end_spot"]),
      let annualizedPercent = finiteNumber(window["annualized_percent"])
    else {
      return nil
    }
    return NativeMarketSpotPaceWindowValue(
      lookbackDays: lookbackDays,
      startDate: startDate,
      startSpot: startSpot,
      endDate: endDate,
      endSpot: endSpot,
      annualizedPercent: annualizedPercent
    )
  }

  private static func spot(_ spot: VadeJSONObject) -> NativeMarketSpotValue? {
    guard let last = finiteNumber(spot["last"]), let changePercent = numberOrNull(spot["change_percent"]) else {
      return nil
    }
    let updatedAt: String??
    if spot["updated_at"] == nil {
      updatedAt = .some(nil)
    } else {
      updatedAt = stringOrNull(spot["updated_at"])
    }
    guard let updatedAt else {
      return nil
    }
    return NativeMarketSpotValue(last: last, changePercent: changePercent, updatedAt: updatedAt)
  }

  private static func contract(_ contract: VadeJSONObject) -> NativeMarketContractValue? {
    guard let symbol = nonEmptyString(contract["symbol"]),
      let label = nonEmptyString(contract["label"]),
      let maturityDate = nonEmptyString(contract["maturity_date"]),
      let daysToMaturity = nonNegativeInteger(contract["days_to_maturity"]),
      let last = numberOrNull(contract["last"]),
      let bid = numberOrNull(contract["bid"]),
      let ask = numberOrNull(contract["ask"]),
      let changePercent = numberOrNull(contract["change_percent"]),
      let premiumPercent = numberOrNull(contract["premium_percent"]),
      let annualizedYieldPercent = numberOrNull(contract["annualized_yield_percent"]),
      let updatedAt = stringOrNull(contract["updated_at"]),
      let status = nonEmptyString(contract["status"]),
      let annualizedPremiumPercent = numberOrAbsent(contract["annualized_premium_percent"]),
      let dailyYieldPercent = numberOrAbsent(contract["daily_yield_percent"]),
      let monthlyYieldPercent = numberOrAbsent(contract["monthly_yield_percent"]),
      let source = stringOrAbsent(contract["source"])
    else {
      return nil
    }
    return NativeMarketContractValue(
      symbol: symbol,
      label: label,
      maturityDate: maturityDate,
      daysToMaturity: daysToMaturity,
      last: last,
      bid: bid,
      ask: ask,
      changePercent: changePercent,
      premiumPercent: premiumPercent,
      annualizedYieldPercent: annualizedYieldPercent,
      updatedAt: updatedAt,
      status: status,
      annualizedPremiumPercent: annualizedPremiumPercent,
      dailyYieldPercent: dailyYieldPercent,
      monthlyYieldPercent: monthlyYieldPercent,
      source: source,
      open: lenientNumber(contract["open"]),
      high: lenientNumber(contract["high"]),
      low: lenientNumber(contract["low"]),
      volume: lenientNumber(contract["volume"])
    )
  }

  // MARK: Field rules (each mirrors the helper of the same name in `schema.ts`)

  static func isInteger(_ value: Double) -> Bool {
    return value.isFinite && value.rounded(.towardZero) == value
  }

  /// `string`: a non-empty string.
  private static func nonEmptyString(_ value: VadeJSONValue?) -> String? {
    guard case .string(let string)? = value, !string.isEmpty else {
      return nil
    }
    return string
  }

  /// `isCalendarDate`: a `YYYY-MM-DD` date that exists (`VadeTime.epochMs` reads exactly those when
  /// the text is ten bytes long, and rejects 30 February).
  private static func calendarDate(_ value: VadeJSONValue?) -> String? {
    guard case .string(let string)? = value, string.utf8.count == 10, VadeTime.epochMs(string) != nil else {
      return nil
    }
    return string
  }

  /// `number`: a finite number.
  private static func finiteNumber(_ value: VadeJSONValue?) -> Double? {
    guard case .number(let number)? = value, number.isFinite else {
      return nil
    }
    return number
  }

  /// `lenientNumber`: optional extra data, so never a reason to decline. A finite number itself;
  /// absent, `null` or anything else gives `nil`.
  private static func lenientNumber(_ value: VadeJSONValue?) -> Double? {
    return finiteNumber(value)
  }

  /// `numberOrNull`: `null` or a finite number (the key must be there). Outer `nil` means invalid.
  private static func numberOrNull(_ value: VadeJSONValue?) -> Double?? {
    switch value {
    case .null?:
      return .some(nil)
    case .number(let number)? where number.isFinite:
      return .some(number)
    default:
      return nil
    }
  }

  /// `numberOrAbsent`: absent, `null` or a finite number. Outer `nil` means invalid.
  private static func numberOrAbsent(_ value: VadeJSONValue?) -> Double?? {
    guard let value else {
      return .some(nil)
    }
    return numberOrNull(value)
  }

  /// `stringOrNull`: `null` or a non-empty string (the key must be there). Outer `nil` means invalid.
  private static func stringOrNull(_ value: VadeJSONValue?) -> String?? {
    switch value {
    case .null?:
      return .some(nil)
    case .string(let string)? where !string.isEmpty:
      return .some(string)
    default:
      return nil
    }
  }

  /// `stringOrAbsent`: absent, `null` or a non-empty string. Outer `nil` means invalid.
  private static func stringOrAbsent(_ value: VadeJSONValue?) -> String?? {
    guard let value else {
      return .some(nil)
    }
    return stringOrNull(value)
  }

  /// `nonNegativeInteger`: an integer `>= 0` (`-0` included, as `Number.isInteger(-0) && -0 >= 0`).
  private static func nonNegativeInteger(_ value: VadeJSONValue?) -> Double? {
    guard case .number(let number)? = value, isInteger(number), number >= 0 else {
      return nil
    }
    return number
  }
}

// MARK: - JavaScript records

/**
 A market snapshot as the values JavaScript receives, field for field as `parseMarketSnapshot`
 returns them. The dictionaries are Foundation only, so the parity check
 (`scripts/check-native-parity.ts`) compares them with `parseMarketSnapshot`'s output off-device;
 the JavaScript objects below build the same fields, and `src/data/market/native-mapping.test.ts`
 checks that both name the same fields.
 */
enum MarketObjects {
  // MARK: Dictionaries (Expo's fallback conversion; the JavaScript objects below are the path taken)

  static func orNull(_ value: Any?) -> Any {
    return value ?? NSNull()
  }

  static func snapshotDictionary(_ snapshot: NativeMarketSnapshotValue) -> [String: Any] {
    var markets: [String: Any] = [:]
    for key in snapshot.marketKeys {
      if let market = snapshot.markets[key] {
        markets[key] = marketDictionary(market)
      }
    }
    return [
      "schemaVersion": VadeMarketParser.supportedSchemaVersion,
      "generatedAt": snapshot.generatedAt,
      "marketDate": snapshot.marketDate,
      "timezone": snapshot.timezone,
      "refreshIntervalMinutes": orNull(snapshot.refreshIntervalMinutes),
      "defaultMarket": snapshot.defaultMarket,
      "marketOrder": snapshot.marketOrder,
      "markets": markets,
    ]
  }

  private static func marketDictionary(_ market: NativeMarketValue) -> [String: Any] {
    return [
      "key": market.key,
      "pair": market.pair,
      "priceDigits": market.priceDigits,
      "spotTrend": market.spotTrend.map { spotTrendDictionary($0) as Any } ?? NSNull(),
      "spot": [
        "last": market.spot.last,
        "changePercent": orNull(market.spot.changePercent),
        "updatedAt": orNull(market.spot.updatedAt),
      ] as [String: Any],
      "contracts": market.contracts.map { contract -> [String: Any] in
        return [
          "symbol": contract.symbol,
          "label": contract.label,
          "maturityDate": contract.maturityDate,
          "daysToMaturity": contract.daysToMaturity,
          "last": orNull(contract.last),
          "bid": orNull(contract.bid),
          "ask": orNull(contract.ask),
          "changePercent": orNull(contract.changePercent),
          "premiumPercent": orNull(contract.premiumPercent),
          "annualizedYieldPercent": orNull(contract.annualizedYieldPercent),
          "updatedAt": orNull(contract.updatedAt),
          "status": contract.status,
          "annualizedPremiumPercent": orNull(contract.annualizedPremiumPercent),
          "dailyYieldPercent": orNull(contract.dailyYieldPercent),
          "monthlyYieldPercent": orNull(contract.monthlyYieldPercent),
          "source": orNull(contract.source),
          "open": orNull(contract.open),
          "high": orNull(contract.high),
          "low": orNull(contract.low),
          "volume": orNull(contract.volume),
        ]
      },
    ]
  }

  private static func spotTrendDictionary(_ trend: NativeMarketSpotTrendValue) -> [String: Any] {
    return [
      "lookbackDays": trend.lookbackDays,
      "startDate": trend.startDate,
      "startSpot": trend.startSpot,
      "endDate": trend.endDate,
      "endSpot": trend.endSpot,
      "annualizedPercent": trend.annualizedPercent,
      "selection": orNull(trend.selection),
      "source": orNull(trend.source),
      "windows": trend.windows.map { spotPaceWindowDictionary($0) },
    ]
  }

  private static func spotPaceWindowDictionary(_ window: NativeMarketSpotPaceWindowValue) -> [String: Any] {
    return [
      "lookbackDays": window.lookbackDays,
      "startDate": window.startDate,
      "startSpot": window.startSpot,
      "endDate": window.endDate,
      "endSpot": window.endSpot,
      "annualizedPercent": window.annualizedPercent,
    ]
  }
}

#if canImport(ExpoModulesCore)

/// Builds the JavaScript objects of a market snapshot, the same fields as the dictionaries above.
extension MarketObjects {
  @JavaScriptActor
  static func snapshot(_ snapshot: NativeMarketSnapshotValue, in runtime: JavaScriptRuntime) -> JavaScriptObject {
    let object = runtime.createObject()
    object.setProperty("schemaVersion", value: VadeMarketParser.supportedSchemaVersion)
    object.setProperty("generatedAt", value: snapshot.generatedAt)
    object.setProperty("marketDate", value: snapshot.marketDate)
    object.setProperty("timezone", value: snapshot.timezone)
    object.setProperty("refreshIntervalMinutes", value: snapshot.refreshIntervalMinutes)
    object.setProperty("defaultMarket", value: snapshot.defaultMarket)
    object.setProperty("marketOrder", value: snapshot.marketOrder)
    let markets = runtime.createObject()
    for key in snapshot.marketKeys {
      if let market = snapshot.markets[key] {
        markets.setProperty(key, Self.market(market, in: runtime))
      }
    }
    object.setProperty("markets", markets)
    return object
  }

  @JavaScriptActor
  private static func market(_ market: NativeMarketValue, in runtime: JavaScriptRuntime) -> JavaScriptObject {
    let object = runtime.createObject()
    object.setProperty("key", value: market.key)
    object.setProperty("pair", value: market.pair)
    object.setProperty("priceDigits", value: market.priceDigits)
    let spot = runtime.createObject()
    spot.setProperty("last", value: market.spot.last)
    spot.setProperty("changePercent", value: market.spot.changePercent)
    spot.setProperty("updatedAt", value: market.spot.updatedAt)
    object.setProperty("spot", spot)
    if let trend = market.spotTrend {
      object.setProperty("spotTrend", Self.spotTrend(trend, in: runtime))
    } else {
      object.setProperty("spotTrend", value: JavaScriptValue.null())
    }
    let contracts = runtime.createArray(length: market.contracts.count)
    for (index, contract) in market.contracts.enumerated() {
      contracts[index] = Self.contract(contract, in: runtime).takeValue()
    }
    object.setProperty("contracts", value: contracts.takeValue())
    return object
  }

  @JavaScriptActor
  private static func contract(_ contract: NativeMarketContractValue, in runtime: JavaScriptRuntime) -> JavaScriptObject {
    let object = runtime.createObject()
    object.setProperty("symbol", value: contract.symbol)
    object.setProperty("label", value: contract.label)
    object.setProperty("maturityDate", value: contract.maturityDate)
    object.setProperty("daysToMaturity", value: contract.daysToMaturity)
    object.setProperty("last", value: contract.last)
    object.setProperty("bid", value: contract.bid)
    object.setProperty("ask", value: contract.ask)
    object.setProperty("changePercent", value: contract.changePercent)
    object.setProperty("premiumPercent", value: contract.premiumPercent)
    object.setProperty("annualizedYieldPercent", value: contract.annualizedYieldPercent)
    object.setProperty("updatedAt", value: contract.updatedAt)
    object.setProperty("status", value: contract.status)
    object.setProperty("annualizedPremiumPercent", value: contract.annualizedPremiumPercent)
    object.setProperty("dailyYieldPercent", value: contract.dailyYieldPercent)
    object.setProperty("monthlyYieldPercent", value: contract.monthlyYieldPercent)
    object.setProperty("source", value: contract.source)
    object.setProperty("open", value: contract.open)
    object.setProperty("high", value: contract.high)
    object.setProperty("low", value: contract.low)
    object.setProperty("volume", value: contract.volume)
    return object
  }

  @JavaScriptActor
  private static func spotTrend(_ trend: NativeMarketSpotTrendValue, in runtime: JavaScriptRuntime) -> JavaScriptObject {
    let object = runtime.createObject()
    object.setProperty("lookbackDays", value: trend.lookbackDays)
    object.setProperty("startDate", value: trend.startDate)
    object.setProperty("startSpot", value: trend.startSpot)
    object.setProperty("endDate", value: trend.endDate)
    object.setProperty("endSpot", value: trend.endSpot)
    object.setProperty("annualizedPercent", value: trend.annualizedPercent)
    object.setProperty("selection", value: trend.selection)
    object.setProperty("source", value: trend.source)
    let windows = runtime.createArray(length: trend.windows.count)
    for (index, window) in trend.windows.enumerated() {
      windows[index] = Self.spotPaceWindow(window, in: runtime).takeValue()
    }
    object.setProperty("windows", value: windows.takeValue())
    return object
  }

  @JavaScriptActor
  private static func spotPaceWindow(_ window: NativeMarketSpotPaceWindowValue, in runtime: JavaScriptRuntime) -> JavaScriptObject {
    let object = runtime.createObject()
    object.setProperty("lookbackDays", value: window.lookbackDays)
    object.setProperty("startDate", value: window.startDate)
    object.setProperty("startSpot", value: window.startSpot)
    object.setProperty("endDate", value: window.endDate)
    object.setProperty("endSpot", value: window.endSpot)
    object.setProperty("annualizedPercent", value: window.annualizedPercent)
    return object
  }
}

/// `CachedMarketSnapshot`: the saved feed, already parsed.
struct CachedMarketSnapshotRecord: Record {
  var snapshot: NativeMarketSnapshotValue?
  var savedAt: String?
  var etag: String?

  init() {}

  init(snapshot: NativeMarketSnapshotValue, savedAt: String?, etag: String?) {
    self.snapshot = snapshot
    self.savedAt = savedAt
    self.etag = etag
  }

  @JavaScriptActor
  func toObject(appContext: AppContext) throws -> JavaScriptObject {
    let runtime = try appContext.runtime
    let object = runtime.createObject()
    if let snapshot {
      object.setProperty("snapshot", MarketObjects.snapshot(snapshot, in: runtime))
    } else {
      object.setProperty("snapshot", value: JavaScriptValue.null())
    }
    object.setProperty("savedAt", value: savedAt)
    object.setProperty("etag", value: etag)
    return object
  }

  func toDictionary(appContext: AppContext? = nil) -> Dict {
    return [
      "snapshot": snapshot.map { MarketObjects.snapshotDictionary($0) as Any } ?? NSNull(),
      "savedAt": MarketObjects.orNull(savedAt),
      "etag": MarketObjects.orNull(etag),
    ]
  }
}

/**
 `MarketFetchResult` (and `ConsumedMarketFetchResult` with `source`), or the raw `FetchResult` of
 `fetchConditional`: only the keys of its kind are set.
 */
struct MarketFetchResultRecord: Record {
  var outcome: MarketFetchOutcome = .timeout
  var source: String?

  init() {}

  init(_ outcome: MarketFetchOutcome, source: String? = nil) {
    self.outcome = outcome
    self.source = source
  }

  @JavaScriptActor
  func toObject(appContext: AppContext) throws -> JavaScriptObject {
    let runtime = try appContext.runtime
    let object = runtime.createObject()
    switch outcome {
    case .parsed(let snapshot, let savedAt, let etag):
      object.setProperty("kind", value: "ok")
      object.setProperty("parsed", value: true)
      object.setProperty("snapshot", MarketObjects.snapshot(snapshot, in: runtime))
      object.setProperty("savedAt", value: savedAt)
      object.setProperty("etag", value: etag)
    case .unparsed(let body, let etag):
      object.setProperty("kind", value: "ok")
      object.setProperty("parsed", value: false)
      object.setProperty("body", value: body)
      object.setProperty("etag", value: etag)
    case .raw(let body, let etag):
      object.setProperty("kind", value: "ok")
      object.setProperty("body", value: body)
      object.setProperty("etag", value: etag)
    case .notModified(let etag):
      object.setProperty("kind", value: "not-modified")
      object.setProperty("etag", value: etag)
    case .httpError(let status):
      object.setProperty("kind", value: "http-error")
      object.setProperty("status", value: status)
    case .timeout:
      object.setProperty("kind", value: "timeout")
    case .networkError(let message):
      object.setProperty("kind", value: "network-error")
      object.setProperty("message", value: message)
    }
    if let source {
      object.setProperty("source", value: source)
    }
    return object
  }

  func toDictionary(appContext: AppContext? = nil) -> Dict {
    var dictionary: Dict
    switch outcome {
    case .parsed(let snapshot, let savedAt, let etag):
      dictionary = [
        "kind": "ok", "parsed": true, "snapshot": MarketObjects.snapshotDictionary(snapshot),
        "savedAt": savedAt, "etag": MarketObjects.orNull(etag),
      ]
    case .unparsed(let body, let etag):
      dictionary = ["kind": "ok", "parsed": false, "body": body, "etag": MarketObjects.orNull(etag)]
    case .raw(let body, let etag):
      dictionary = ["kind": "ok", "body": body, "etag": MarketObjects.orNull(etag)]
    case .notModified(let etag):
      dictionary = ["kind": "not-modified", "etag": MarketObjects.orNull(etag)]
    case .httpError(let status):
      dictionary = ["kind": "http-error", "status": status]
    case .timeout:
      dictionary = ["kind": "timeout"]
    case .networkError(let message):
      dictionary = ["kind": "network-error", "message": message]
    }
    if let source {
      dictionary["source"] = source
    }
    return dictionary
  }
}

#endif

/// A market download's outcome, as handed to JavaScript.
enum MarketFetchOutcome {
  /// A schema-4 feed, parsed (and saved unless it is older than the shown or saved one).
  case parsed(NativeMarketSnapshotValue, savedAt: String, etag: String?)
  /// A body the native reader does not accept, as served: the app's reader reports what is wrong.
  case unparsed(body: String, etag: String?)
  /// `fetchConditional`'s plain body.
  case raw(body: String, etag: String?)
  case notModified(etag: String?)
  case httpError(Int)
  case timeout
  case networkError(String)
}
