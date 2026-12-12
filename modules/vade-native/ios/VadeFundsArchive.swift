// The funds feed (`funds.json`) indexed natively: read in one pass, then saved as one binary file,
// `funds_native.bin`, that the funds list and the fund screen read directly (memory-mapped), so no
// fund row and no price series is ever parsed in JavaScript.
//
// The text rules the list shows (search folding, percent and count formatting, the row's
// VoiceOver label, the whole-word text size cap) are ported here from `src/lib/funds.ts`,
// `src/lib/format.ts`, `src/lib/pins.ts` and `src/lib/text-scale.ts`, rule for rule.
// Foundation only, so the parsing and the text rules can be tested off-device.

import Foundation
#if canImport(ExpoModulesCore)
import ExpoModulesCore
#endif

// MARK: - Text rules

enum VadeFundsText {
  /// `RETURN_HORIZONS`: the keys of `returns`, shortest first, as stored in a fund record.
  static let horizonKeys = ["1m", "3m", "6m", "ytd", "1y", "3y", "5y"]
  static let horizonLabels = ["1 mo", "3 mo", "6 mo", "YTD", "1 yr", "3 yr", "5 yr"]
  static let horizonSpoken = ["1-month", "3-month", "6-month", "Year-to-date", "1-year", "3-year", "5-year"]
  /// `DEFAULT_HORIZON`, `1y`.
  static let defaultHorizon = 4

  static func horizonIndex(_ key: String) -> Int {
    return horizonKeys.firstIndex(of: key) ?? defaultHorizon
  }

  /// `MISSING`, an em dash.
  static let missing = "\u{2014}"

  // MARK: Search

  /// JavaScript's `\s` (and what `String.prototype.trim` removes).
  @inline(__always)
  static func isJSWhitespace(_ value: UInt32) -> Bool {
    switch value {
    case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF:
      return true
    default:
      return false
    }
  }

  /**
   `foldForSearch` as UTF-8: `i`, `ı` and `İ` to `I`, then upper case (each code point's full
   mapping, as `toUpperCase`), then `Ç Ğ Ö Ş Ü Â Î Û` to `C G O S U A I U`.
   */
  static func foldedUTF8(_ text: String) -> [UInt8] {
    var out: [UInt8] = []
    out.reserveCapacity(text.utf8.count)
    for scalar in text.unicodeScalars {
      let value = scalar.value
      if value < 0x80 {
        // ASCII: `i` folds to `I`, as every other lower-case letter upper-cases.
        out.append(value >= 0x61 && value <= 0x7A ? UInt8(value - 0x20) : UInt8(value))
        continue
      }
      if value == 0x131 || value == 0x130 {
        out.append(0x49)
        continue
      }
      for upper in scalar.properties.uppercaseMapping.unicodeScalars {
        appendFolded(upper, to: &out)
      }
    }
    return out
  }

  private static func appendFolded(_ scalar: Unicode.Scalar, to out: inout [UInt8]) {
    switch scalar.value {
    case 0xC7: out.append(0x43)  // Ç
    case 0x11E: out.append(0x47)  // Ğ
    case 0xD6: out.append(0x4F)  // Ö
    case 0x15E: out.append(0x53)  // Ş
    case 0xDC, 0xDB: out.append(0x55)  // Ü, Û
    case 0xC2: out.append(0x41)  // Â
    case 0xCE: out.append(0x49)  // Î
    default: VadeJSONReader.appendUTF8(scalar.value, to: &out)
    }
  }

  /// `queryWords`: the folded query split on whitespace, without empty words.
  static func queryWords(_ query: String) -> [[UInt8]] {
    var words: [[UInt8]] = []
    var word = ""
    for scalar in query.unicodeScalars {
      if isJSWhitespace(scalar.value) {
        if !word.isEmpty {
          words.append(foldedUTF8(word))
          word = ""
        }
      } else {
        word.unicodeScalars.append(scalar)
      }
    }
    if !word.isEmpty {
      words.append(foldedUTF8(word))
    }
    return words
  }

  /// `String.prototype.trim`.
  static func trimmed(_ text: String) -> String {
    let scalars = text.unicodeScalars
    guard let first = scalars.firstIndex(where: { !isJSWhitespace($0.value) }),
      let last = scalars.lastIndex(where: { !isJSWhitespace($0.value) })
    else {
      return ""
    }
    return String(scalars[first...last])
  }

  // MARK: Numbers

  /**
   The shortest decimal digits that read back as `value` (as JavaScript's number to string), with
   `value == 0.d₀d₁d₂… × 10^exponent`; no digits for zero. `value` must be finite and not negative.
   */
  static func shortestDigits(_ value: Double) -> (digits: [UInt8], exponent: Int) {
    if value == 0 {
      return ([], 0)
    }
    var digits: [UInt8] = []
    digits.reserveCapacity(17)
    var pointAt: Int?
    var exponent = 0
    var exponentNegative = false
    var inExponent = false
    for byte in value.description.utf8 {
      switch byte {
      case 0x30...0x39:
        if inExponent {
          exponent = exponent * 10 + Int(byte - 0x30)
        } else {
          digits.append(byte - 0x30)
        }
      case 0x2E:
        pointAt = digits.count
      case 0x65, 0x45:
        inExponent = true
      case 0x2D:
        exponentNegative = inExponent
      default:
        break
      }
    }
    if exponentNegative {
      exponent = -exponent
    }
    var leading = 0
    while leading < digits.count && digits[leading] == 0 {
      leading += 1
    }
    let integerDigits = pointAt ?? digits.count
    digits.removeFirst(leading)
    while digits.last == 0 {
      digits.removeLast()
    }
    return (digits, integerDigits - leading + exponent)
  }

  /**
   `Intl.NumberFormat('en-US', { minimumFractionDigits: n, maximumFractionDigits: n }).format(value)`:
   the shortest decimal rounded half away from zero, grouped by thousands with `,`, `.` before the
   fraction, and a `-` for any negative value, `-0` and values that round to zero included.
   */
  static func fixedDigits(_ value: Double, fractionDigits: Int) -> String {
    let negative = value.sign == .minus
    let (digits, exponent) = shortestDigits(abs(value))
    // The value in units of 10^-fractionDigits, rounded, most significant digit first.
    let kept = exponent + fractionDigits
    var units: [UInt8]
    if kept <= 0 {
      units = kept == 0 && !digits.isEmpty && digits[0] >= 5 ? [1] : [0]
    } else {
      units = Array(digits.prefix(kept))
      while units.count < kept {
        units.append(0)
      }
      if kept < digits.count && digits[kept] >= 5 {
        var index = units.count - 1
        while index >= 0 {
          if units[index] == 9 {
            units[index] = 0
            index -= 1
          } else {
            units[index] += 1
            break
          }
        }
        if index < 0 {
          units.insert(1, at: 0)
        }
      }
    }
    if units.count < fractionDigits + 1 {
      units.insert(contentsOf: [UInt8](repeating: 0, count: fractionDigits + 1 - units.count), at: 0)
    }
    let integerCount = units.count - fractionDigits
    var out: [UInt8] = []
    out.reserveCapacity(units.count + units.count / 3 + 2)
    if negative {
      out.append(0x2D)
    }
    for index in 0..<integerCount {
      if index > 0 && (integerCount - index) % 3 == 0 {
        out.append(0x2C)
      }
      out.append(0x30 + units[index])
    }
    if fractionDigits > 0 {
      out.append(0x2E)
      for index in integerCount..<units.count {
        out.append(0x30 + units[index])
      }
    }
    return String(decoding: out, as: UTF8.self)
  }

  /// `localizeNumber`: `.` and `,` swapped for the region's decimal and grouping separators.
  static func localized(_ text: String, decimal: String, grouping: String) -> String {
    if decimal == "." && grouping == "," {
      return text
    }
    var out = ""
    out.reserveCapacity(text.utf8.count + 4)
    for character in text {
      if character == "." {
        out += decimal
      } else if character == "," {
        out += grouping
      } else {
        out.append(character)
      }
    }
    return out
  }

  /// `formatPercent(value)`, two fraction digits, e.g. "35.44%"; `—` for no value.
  static func percentText(_ value: Double?, decimal: String, grouping: String) -> String {
    guard let value, value.isFinite else {
      return missing
    }
    return localized(fixedDigits(value, fractionDigits: 2), decimal: decimal, grouping: grouping) + "%"
  }

  /// `formatCount`: e.g. 1078 → "1,078".
  static func countText(_ count: Int, decimal: String, grouping: String) -> String {
    return localized(fixedDigits(Double(count), fractionDigits: 0), decimal: decimal, grouping: grouping)
  }

  /// `fundCountText`: e.g. "3 of 1,078 funds".
  static func fundCountText(shown: Int, total: Int, decimal: String, grouping: String) -> String {
    let noun = total == 1 ? "fund" : "funds"
    return "\(countText(shown, decimal: decimal, grouping: grouping)) of \(countText(total, decimal: decimal, grouping: grouping)) \(noun)"
  }

  /// JavaScript's `String(value)` for a finite number (only integers reach it here: a risk class).
  static func jsNumberText(_ value: Double) -> String {
    if value == 0 {
      return "0"
    }
    let (digits, exponent) = shortestDigits(abs(value))
    var out = value < 0 ? "-" : ""
    if exponent > 21 || exponent < -5 {
      out.append(Character(Unicode.Scalar(0x30 + digits[0])))
      if digits.count > 1 {
        out.append(".")
        out += String(decoding: digits.dropFirst().map { $0 + 0x30 }, as: UTF8.self)
      }
      let power = exponent - 1
      out += power < 0 ? "e-\(-power)" : "e+\(power)"
      return out
    }
    if exponent <= 0 {
      out += "0." + String(repeating: "0", count: -exponent) + String(decoding: digits.map { $0 + 0x30 }, as: UTF8.self)
      return out
    }
    for index in 0..<max(exponent, digits.count) {
      if index == exponent {
        out.append(".")
      }
      out.append(Character(Unicode.Scalar(0x30 + (index < digits.count ? digits[index] : 0))))
    }
    return out
  }

  /// `noMatchText`.
  static func noMatchText(query: String, filtersActive: Bool) -> String {
    let trimmedQuery = trimmed(query)
    if !filtersActive {
      return "No funds match \u{201C}\(trimmedQuery)\u{201D}."
    }
    if trimmedQuery.isEmpty {
      return "No funds match these filters."
    }
    return "No funds match \u{201C}\(trimmedQuery)\u{201D} with these filters."
  }

  // MARK: Text size (text-scale.ts)

  static let accessibilityFontScale = 1.6
  private static let wideCharEms = 0.68
  private static let narrowCharEms = 0.52
  private static let lineFill = 0.9

  /// `fontScaleOf`.
  static func fontScaleOf(_ fontScale: Double) -> Double {
    return fontScale.isFinite && fontScale > 0 ? fontScale : 1
  }

  /// The widest word of `text` in ems (`max(0, ...wordsOf(text).map(wordEms))`).
  static func widestWordEms(_ text: String) -> Double {
    var widest = 0.0
    var ems = 0.0
    var previous: UInt16?
    for unit in text.utf16 {
      if isJSWhitespace(UInt32(unit)) {
        widest = max(widest, ems)
        ems = 0
        previous = nil
        continue
      }
      defer { previous = unit }
      // The second half of a surrogate pair: its character was counted with the first half.
      if unit >= 0xDC00 && unit <= 0xDFFF, let previous, previous >= 0xD800 && previous <= 0xDBFF {
        continue
      }
      ems += (unit >= 48 && unit <= 57) || (unit >= 65 && unit <= 90) ? wideCharEms : narrowCharEms
    }
    return max(widest, ems)
  }

  /**
   `useTextScale().wholeWordCap(text, fontSize)`: the scale (a `maxFontSizeMultiplier`) at which the
   longest word of `text` still fits whole in a line `width` points wide, or `nil` when it fits at
   `fontScale`.
   */
  static func wholeWordCap(_ text: String, fontSize: Double, fontScale rawScale: Double, width: Double) -> Double? {
    let scale = fontScaleOf(rawScale)
    if scale <= 1 {
      return nil
    }
    let widest = widestWordEms(text)
    if widest == 0 || !(fontSize > 0) || !(width > 0) {
      return nil
    }
    let fitting = (width * lineFill) / (widest * fontSize)
    let capped = max(1, min(scale, fitting))
    return capped < scale ? capped : nil
  }
}

// MARK: - The binary archive

/// `funds_native.bin`'s layout. Every number is little-endian.
enum VadeFundsArchiveLayout {
  static let magic: UInt32 = 0x4644_4156  // "VADF"
  static let trailerMagic: UInt32 = 0x5641_4446  // "FDAV"
  static let version: UInt32 = 1
  static let headerSize = 128
  static let trailerSize = 8
  static let recordSize = 96
  static let horizonCount = 7
  /// Seven horizon orders, then the order by code.
  static let orderTableCount = 8
  static let maximumFunds = Int(UInt16.max)
  static let pageSize = 16_384
  static let none: UInt32 = 0xFFFF_FFFF

  // Header fields' offsets.
  static let flagsOffset = 12
  static let fundCountOffset = 16
  static let dateCountOffset = 20
  static let umbrellaCountOffset = 24
  static let skippedOffset = 28
  static let seriesCountOffset = 32
  static let recordSizeOffset = 36
  static let metaOffsetOffset = 40
  static let umbrellasOffsetOffset = 44
  static let datesOffsetOffset = 48
  static let recordsOffsetOffset = 52
  static let ordersOffsetOffset = 56
  static let poolOffsetOffset = 60
  static let poolSizeOffset = 64
  static let indexEndOffset = 68
  static let matrixOffsetOffset = 72
  static let matrixSizeOffset = 80
  static let fileSizeOffset = 88
  static let checksumOffset = 96

  static let flagDatesValid: UInt32 = 1

  // A fund record's fields' offsets.
  static let recordStrings = 0
  static let recordUmbrella = 4
  static let recordPriceRow = 8
  static let recordFlags = 12
  static let recordRisk = 16
  static let recordSize_ = 24
  static let recordLatestPrice = 32
  static let recordReturns = 40

  static let fundHasRisk: UInt32 = 1
  static let fundHasSize: UInt32 = 2
  static let fundHasLatestPrice: UInt32 = 4

  /// FNV-1a (64-bit) over the index, `[0, indexEnd)`, with the checksum field read as zeros.
  static func checksum(_ base: UnsafeRawPointer, indexEnd: Int) -> UInt64 {
    var hash: UInt64 = 0xCBF2_9CE4_8422_2325
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    for index in 0..<indexEnd {
      let byte = index >= checksumOffset && index < checksumOffset + 8 ? 0 : bytes[index]
      hash = (hash ^ UInt64(byte)) &* 0x0000_0100_0000_01B3
    }
    return hash
  }
}

/// A little-endian byte buffer being written.
private struct ArchiveWriter {
  var bytes: [UInt8] = []

  var count: Int {
    return bytes.count
  }

  mutating func u32(_ value: UInt32) {
    withUnsafeBytes(of: value.littleEndian) { bytes.append(contentsOf: $0) }
  }

  mutating func i32(_ value: Int32) {
    withUnsafeBytes(of: value.littleEndian) { bytes.append(contentsOf: $0) }
  }

  mutating func f64(_ value: Double) {
    withUnsafeBytes(of: value.bitPattern.littleEndian) { bytes.append(contentsOf: $0) }
  }

  mutating func u16(_ value: UInt16) {
    withUnsafeBytes(of: value.littleEndian) { bytes.append(contentsOf: $0) }
  }

  mutating func align(_ alignment: Int) {
    let remainder = bytes.count % alignment
    if remainder != 0 {
      bytes.append(contentsOf: [UInt8](repeating: 0, count: alignment - remainder))
    }
  }

  mutating func setU32(_ value: UInt32, at offset: Int) {
    withUnsafeBytes(of: value.littleEndian) { raw in
      for (index, byte) in raw.enumerated() {
        bytes[offset + index] = byte
      }
    }
  }

  mutating func setU64(_ value: UInt64, at offset: Int) {
    withUnsafeBytes(of: value.littleEndian) { raw in
      for (index, byte) in raw.enumerated() {
        bytes[offset + index] = byte
      }
    }
  }
}

/// One fund entry as read from the feed, before it is written.
private struct FundDraft {
  var code: [UInt8]?
  var name: [UInt8]?
  var umbrella: [UInt8]?
  var risk: Double?
  var returns = [Double](repeating: .nan, count: VadeFundsArchiveLayout.horizonCount)
  var size: Double?
  /// The fund's `prices`, when it is a list: where they start in the shared buffer and how many.
  var pricesStart = 0
  var pricesCount = -1
}

/// What a download of `funds.json` gives once read.
enum VadeFundsBuildResult {
  /// The archive's bytes, ready to be saved and read.
  case archive(NSData)
  /// Not JSON: the app reports exactly that.
  case invalidJSON
  /// JSON this reader does not index (not the expected top level, a time it doesn't read, too many
  /// funds): the app's own reader reports what is wrong.
  case unsupported
}

enum VadeFundsBuilder {
  /**
   Reads `funds.json` with exactly `parseFundsSnapshot`'s rules (entries without a string `code`
   and `name` skipped, malformed values as missing, the latest price and the daily series from
   `prices` and `priceDates`) and writes the archive.
   */
  static func build(body: Data, savedAt: String, etag: String?) -> VadeFundsBuildResult {
    return body.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> VadeFundsBuildResult in
      guard var reader = VadeJSONReader(raw.bindMemory(to: UInt8.self)) else {
        return .invalidJSON
      }
      var fetchedAt: String?
      var fundsIsList = false
      var entryCount = 0
      var drafts: [FundDraft] = []
      var prices: [Double] = []
      // `priceDates`: `nil` when it is not a list.
      var rawDateCount: Int?
      var dates: [String] = []
      var datesValid = false
      var lastDate: String?
      var isObject = false
      do {
        if try reader.peekKind() != .object {
          try reader.skipValue()
          try reader.finish()
          return .unsupported
        }
        isObject = true
        try reader.readObject { reader, key in
          if key.is("fetchedAt") {
            if try reader.peekKind() == .string {
              fetchedAt = try reader.readString()
            } else {
              fetchedAt = nil
              try reader.skipValue()
            }
          } else if key.is("funds") {
            drafts.removeAll(keepingCapacity: true)
            prices.removeAll(keepingCapacity: true)
            entryCount = 0
            guard try reader.peekKind() == .array else {
              fundsIsList = false
              try reader.skipValue()
              return
            }
            fundsIsList = true
            try reader.readArray { reader, _ in
              entryCount += 1
              guard try reader.peekKind() == .object else {
                try reader.skipValue()
                return
              }
              drafts.append(try readFund(&reader, prices: &prices))
            }
          } else if key.is("priceDates") {
            guard try reader.peekKind() == .array else {
              rawDateCount = nil
              dates = []
              datesValid = false
              lastDate = nil
              try reader.skipValue()
              return
            }
            var count = 0
            var valid = true
            var list: [String] = []
            var last: String?
            try reader.readArray { reader, _ in
              count += 1
              if try reader.peekKind() == .string {
                let date = try reader.readString()
                last = date.isEmpty ? nil : date
                if date.isEmpty {
                  valid = false
                } else if valid {
                  list.append(date)
                }
              } else {
                try reader.skipValue()
                last = nil
                valid = false
              }
            }
            rawDateCount = count
            dates = valid ? list : []
            datesValid = valid
            lastDate = last
          } else {
            try reader.skipValue()
          }
        }
        try reader.finish()
      } catch {
        return .invalidJSON
      }
      // A lone surrogate escape (`\ud800`) reads as U+FFFD here but stays as it is in JavaScript, so
      // a name or code holding one would differ from what the app's own reader shows: hand the file
      // to JavaScript.
      guard !reader.sawLoneSurrogate else {
        return .unsupported
      }
      guard isObject, let fetchedAt, VadeTime.epochMs(fetchedAt) != nil, fundsIsList else {
        return .unsupported
      }
      // An entry without a non-empty string `code` and `name` is skipped.
      let funds = drafts.filter { draft in
        guard let code = draft.code, let name = draft.name else {
          return false
        }
        return !code.isEmpty && !name.isEmpty
      }
      guard funds.count <= VadeFundsArchiveLayout.maximumFunds else {
        return .unsupported
      }
      return .archive(
        write(
          funds: funds,
          prices: prices,
          skipped: entryCount - funds.count,
          fetchedAt: fetchedAt,
          savedAt: savedAt,
          etag: etag,
          rawDateCount: rawDateCount,
          dates: datesValid ? dates : nil,
          lastDate: lastDate
        )
      )
    }
  }

  /// One entry of `funds` (an object); every field read as `readFund` reads it, the last of a
  /// repeated key winning as in `JSON.parse`.
  private static func readFund(_ reader: inout VadeJSONReader, prices: inout [Double]) throws -> FundDraft {
    var fund = FundDraft()
    try reader.readObject { reader, key in
      if key.is("code") {
        fund.code = try stringBytes(&reader)
      } else if key.is("name") {
        fund.name = try stringBytes(&reader)
      } else if key.is("umbrella") {
        var umbrella: [UInt8]?
        if try reader.peekKind() == .string {
          let bytes = try reader.readStringBytes()
          umbrella = bytes.isEmpty ? nil : bytes
        } else {
          try reader.skipValue()
        }
        fund.umbrella = umbrella
      } else if key.is("risk") {
        if try reader.peekKind() == .number {
          let risk = try reader.readNumber()
          fund.risk = VadeMarketParser.isInteger(risk) ? risk : nil
        } else {
          try reader.skipValue()
          fund.risk = nil
        }
      } else if key.is("size") {
        fund.size = try finiteNumber(&reader)
      } else if key.is("returns") {
        var returns = [Double](repeating: .nan, count: VadeFundsArchiveLayout.horizonCount)
        if try reader.peekKind() == .object {
          try reader.readObject { reader, key in
            let horizon: Int
            if key.is("1m") {
              horizon = 0
            } else if key.is("3m") {
              horizon = 1
            } else if key.is("6m") {
              horizon = 2
            } else if key.is("ytd") {
              horizon = 3
            } else if key.is("1y") {
              horizon = 4
            } else if key.is("3y") {
              horizon = 5
            } else if key.is("5y") {
              horizon = 6
            } else {
              try reader.skipValue()
              return
            }
            returns[horizon] = try finiteNumber(&reader) ?? .nan
          }
        } else {
          try reader.skipValue()
        }
        fund.returns = returns
      } else if key.is("prices") {
        guard try reader.peekKind() == .array else {
          try reader.skipValue()
          fund.pricesCount = -1
          return
        }
        let start = prices.count
        try reader.readArray { reader, _ in
          prices.append(try finiteNumber(&reader) ?? .nan)
        }
        fund.pricesStart = start
        fund.pricesCount = prices.count - start
      } else {
        try reader.skipValue()
      }
    }
    return fund
  }

  /// A string's bytes, or `nil` (the value skipped) for any other value.
  private static func stringBytes(_ reader: inout VadeJSONReader) throws -> [UInt8]? {
    guard try reader.peekKind() == .string else {
      try reader.skipValue()
      return nil
    }
    return try reader.readStringBytes()
  }

  /// `numberOrNull`: a finite number, else `nil` (the value skipped).
  private static func finiteNumber(_ reader: inout VadeJSONReader) throws -> Double? {
    guard try reader.peekKind() == .number else {
      try reader.skipValue()
      return nil
    }
    let value = try reader.readNumber()
    return value.isFinite ? value : nil
  }

  private static func write(
    funds: [FundDraft],
    prices: [Double],
    skipped: Int,
    fetchedAt: String,
    savedAt: String,
    etag: String?,
    rawDateCount: Int?,
    dates: [String]?,
    lastDate: String?
  ) -> NSData {
    typealias Layout = VadeFundsArchiveLayout
    let fundCount = funds.count
    let dateCount = dates?.count ?? 0

    // Each fund's latest price and its place in the price matrix.
    var latestPrices = [Double?](repeating: nil, count: fundCount)
    var priceRows = [Int32](repeating: -1, count: fundCount)
    var seriesCount = 0
    for (index, fund) in funds.enumerated() {
      let count = fund.pricesCount
      // `latestPriceOf`: the last price, if finite, dated by the last of `priceDates` (as served).
      if count > 0, let rawDateCount, count == rawDateCount, lastDate != nil {
        let last = prices[fund.pricesStart + count - 1]
        latestPrices[index] = last.isFinite ? last : nil
      }
      // `seriesOf`: a series only with valid dates and a list as long as them.
      if dateCount > 0 && count == dateCount {
        priceRows[index] = Int32(seriesCount)
        seriesCount += 1
      }
    }

    // Umbrellas, in order of first appearance, with their counts.
    var umbrellaIndex: [[UInt8]: Int] = [:]
    var umbrellas: [[UInt8]] = []
    var umbrellaCounts: [Int] = []
    var fundUmbrellas = [Int32](repeating: -1, count: fundCount)
    for (index, fund) in funds.enumerated() {
      guard let umbrella = fund.umbrella else {
        continue
      }
      if let at = umbrellaIndex[umbrella] {
        umbrellaCounts[at] += 1
        fundUmbrellas[index] = Int32(at)
      } else {
        umbrellaIndex[umbrella] = umbrellas.count
        fundUmbrellas[index] = Int32(umbrellas.count)
        umbrellas.append(umbrella)
        umbrellaCounts.append(1)
      }
    }

    // The string pool: umbrellas, dates, then each fund's code, name and their folded forms.
    var pool: [UInt8] = []
    var umbrellaSpans: [(UInt32, UInt32)] = []
    for umbrella in umbrellas {
      umbrellaSpans.append((UInt32(pool.count), UInt32(umbrella.count)))
      pool.append(contentsOf: umbrella)
    }
    var dateSpans: [(UInt32, UInt32)] = []
    for date in dates ?? [] {
      let bytes = Array(date.utf8)
      dateSpans.append((UInt32(pool.count), UInt32(bytes.count)))
      pool.append(contentsOf: bytes)
    }
    var fundStrings = [UInt32](repeating: 0, count: fundCount)
    for (index, fund) in funds.enumerated() {
      while pool.count % 4 != 0 {
        pool.append(0)
      }
      let code = fund.code ?? []
      let name = fund.name ?? []
      let foldedCode = VadeFundsText.foldedUTF8(String(decoding: code, as: UTF8.self))
      let foldedName = VadeFundsText.foldedUTF8(String(decoding: name, as: UTF8.self))
      fundStrings[index] = UInt32(pool.count)
      for length in [code.count, name.count, foldedCode.count, foldedName.count] {
        withUnsafeBytes(of: UInt32(length).littleEndian) { pool.append(contentsOf: $0) }
      }
      pool.append(contentsOf: code)
      pool.append(contentsOf: name)
      pool.append(contentsOf: foldedCode)
      pool.append(contentsOf: foldedName)
    }

    // The orders: each horizon's (that return descending, missing last, ties by code in UTF-16
    // order, then file order: exactly `sortFundsBy`), then by code's UTF-8 bytes for lookups.
    let codeUnits = funds.map { Array(String(decoding: $0.code ?? [], as: UTF8.self).utf16) }
    var orders: [[Int]] = []
    for horizon in 0..<Layout.horizonCount {
      let order = (0..<fundCount).sorted { a, b in
        let ra = funds[a].returns[horizon]
        let rb = funds[b].returns[horizon]
        if !(ra.isNaN && rb.isNaN) && ra != rb {
          if ra.isNaN {
            return false
          }
          if rb.isNaN {
            return true
          }
          return ra > rb
        }
        if codeUnits[a] != codeUnits[b] {
          return codeUnits[a].lexicographicallyPrecedes(codeUnits[b])
        }
        return a < b
      }
      orders.append(order)
    }
    // THROWAWAY FAULT (do not merge): the YTD and 1-year orders swapped.
    orders.swapAt(3, 4)
    orders.append(
      (0..<fundCount).sorted { a, b in
        let codeA = funds[a].code ?? []
        let codeB = funds[b].code ?? []
        if codeA != codeB {
          return codeA.lexicographicallyPrecedes(codeB)
        }
        return a < b
      })

    // Meta: fetchedAt, savedAt, etag, the latest date (a missing one as 0xFFFFFFFF).
    var writer = ArchiveWriter()
    writer.bytes.reserveCapacity(Layout.headerSize + pool.count + fundCount * 120 + seriesCount * dateCount * 8 + 32_768)
    writer.bytes.append(contentsOf: [UInt8](repeating: 0, count: Layout.headerSize))
    let metaOffset = writer.count
    for text in [fetchedAt, savedAt, etag, lastDate] as [String?] {
      if let text {
        let bytes = Array(text.utf8)
        writer.u32(UInt32(bytes.count))
        writer.bytes.append(contentsOf: bytes)
      } else {
        writer.u32(Layout.none)
      }
    }
    writer.align(8)
    let umbrellasOffset = writer.count
    for (index, span) in umbrellaSpans.enumerated() {
      writer.u32(span.0)
      writer.u32(span.1)
      writer.u32(UInt32(umbrellaCounts[index]))
    }
    writer.align(8)
    let datesOffset = writer.count
    for span in dateSpans {
      writer.u32(span.0)
      writer.u32(span.1)
    }
    writer.align(8)
    let recordsOffset = writer.count
    for (index, fund) in funds.enumerated() {
      var flags: UInt32 = 0
      if fund.risk != nil {
        flags |= Layout.fundHasRisk
      }
      if fund.size != nil {
        flags |= Layout.fundHasSize
      }
      if latestPrices[index] != nil {
        flags |= Layout.fundHasLatestPrice
      }
      writer.u32(fundStrings[index])
      writer.i32(fundUmbrellas[index])
      writer.i32(priceRows[index])
      writer.u32(flags)
      writer.f64(fund.risk ?? .nan)
      writer.f64(fund.size ?? .nan)
      writer.f64(latestPrices[index] ?? .nan)
      for value in fund.returns {
        writer.f64(value)
      }
    }
    let ordersOffset = writer.count
    for order in orders {
      for index in order {
        writer.u16(UInt16(index))
      }
    }
    writer.align(8)
    let poolOffset = writer.count
    writer.bytes.append(contentsOf: pool)
    writer.align(8)
    let indexEnd = writer.count

    // The price matrix, page-aligned: one row of `dateCount` prices per fund with a series.
    writer.align(Layout.pageSize)
    let matrixOffset = writer.count
    if seriesCount > 0 {
      for (index, fund) in funds.enumerated() where priceRows[index] >= 0 {
        for offset in 0..<dateCount {
          writer.f64(prices[fund.pricesStart + offset])
        }
      }
    }
    let matrixSize = writer.count - matrixOffset
    writer.u32(Layout.trailerMagic)
    writer.u32(Layout.version)
    let fileSize = writer.count

    writer.setU32(Layout.magic, at: 0)
    writer.setU32(Layout.version, at: 4)
    writer.setU32(UInt32(Layout.headerSize), at: 8)
    writer.setU32(dates != nil ? Layout.flagDatesValid : 0, at: Layout.flagsOffset)
    writer.setU32(UInt32(fundCount), at: Layout.fundCountOffset)
    writer.setU32(UInt32(dateCount), at: Layout.dateCountOffset)
    writer.setU32(UInt32(umbrellas.count), at: Layout.umbrellaCountOffset)
    writer.setU32(UInt32(max(0, skipped)), at: Layout.skippedOffset)
    writer.setU32(UInt32(seriesCount), at: Layout.seriesCountOffset)
    writer.setU32(UInt32(Layout.recordSize), at: Layout.recordSizeOffset)
    writer.setU32(UInt32(metaOffset), at: Layout.metaOffsetOffset)
    writer.setU32(UInt32(umbrellasOffset), at: Layout.umbrellasOffsetOffset)
    writer.setU32(UInt32(datesOffset), at: Layout.datesOffsetOffset)
    writer.setU32(UInt32(recordsOffset), at: Layout.recordsOffsetOffset)
    writer.setU32(UInt32(ordersOffset), at: Layout.ordersOffsetOffset)
    writer.setU32(UInt32(poolOffset), at: Layout.poolOffsetOffset)
    writer.setU32(UInt32(pool.count), at: Layout.poolSizeOffset)
    writer.setU32(UInt32(indexEnd), at: Layout.indexEndOffset)
    writer.setU64(UInt64(matrixOffset), at: Layout.matrixOffsetOffset)
    writer.setU64(UInt64(matrixSize), at: Layout.matrixSizeOffset)
    writer.setU64(UInt64(fileSize), at: Layout.fileSizeOffset)
    let checksum = writer.bytes.withUnsafeBytes { raw in
      Layout.checksum(raw.baseAddress!, indexEnd: indexEnd)
    }
    writer.setU64(checksum, at: Layout.checksumOffset)
    return writer.bytes.withUnsafeBytes { raw in
      NSData(bytes: raw.baseAddress, length: raw.count)
    }
  }
}

/**
 A saved funds archive, read in place (memory-mapped once saved). Immutable and safe to share
 between threads; checked once when opened, so every accessor reads within bounds.
 */
final class VadeFundsArchive: @unchecked Sendable {
  typealias Layout = VadeFundsArchiveLayout

  /// The bytes: mapped from disk, or held in memory until the saved copy replaces them.
  let storage: NSData
  private let base: UnsafeRawPointer

  let fundCount: Int
  let dateCount: Int
  let datesValid: Bool
  let skipped: Int
  let seriesCount: Int
  let fetchedAt: String
  /// `fetchedAt` in milliseconds since 1970 (`nil` if it can't be read, never for a written archive).
  let fetchedAtMs: Double?
  let savedAt: String?
  let etag: String?
  let latestDate: String?
  /// Each umbrella as published, in order of first appearance, with how many funds have it.
  let umbrellas: [(name: String, count: Int)]
  /// The umbrellas' bytes, for comparing a filter without decoding.
  let umbrellaBytes: [[UInt8]]

  private let datesOffset: Int
  private let recordsOffset: Int
  private let ordersOffset: Int
  private let poolOffset: Int
  private let matrixOffset: Int

  /// Opens `storage`, or `nil` if it is not a complete archive this version reads.
  init?(storage: NSData) {
    let size = storage.length
    guard size >= Layout.headerSize + Layout.trailerSize else {
      return nil
    }
    let base = storage.bytes
    func u32(_ offset: Int) -> UInt32 {
      return UInt32(littleEndian: base.loadUnaligned(fromByteOffset: offset, as: UInt32.self))
    }
    func u64(_ offset: Int) -> UInt64 {
      return UInt64(littleEndian: base.loadUnaligned(fromByteOffset: offset, as: UInt64.self))
    }
    guard u32(0) == Layout.magic, u32(4) == Layout.version, u32(8) == UInt32(Layout.headerSize),
      u32(size - 8) == Layout.trailerMagic, u32(size - 4) == Layout.version,
      u64(Layout.fileSizeOffset) == UInt64(size),
      u32(Layout.recordSizeOffset) == UInt32(Layout.recordSize)
    else {
      return nil
    }
    let fundCount = Int(u32(Layout.fundCountOffset))
    let dateCount = Int(u32(Layout.dateCountOffset))
    let umbrellaCount = Int(u32(Layout.umbrellaCountOffset))
    let seriesCount = Int(u32(Layout.seriesCountOffset))
    let metaOffset = Int(u32(Layout.metaOffsetOffset))
    let umbrellasOffset = Int(u32(Layout.umbrellasOffsetOffset))
    let datesOffset = Int(u32(Layout.datesOffsetOffset))
    let recordsOffset = Int(u32(Layout.recordsOffsetOffset))
    let ordersOffset = Int(u32(Layout.ordersOffsetOffset))
    let poolOffset = Int(u32(Layout.poolOffsetOffset))
    let poolSize = Int(u32(Layout.poolSizeOffset))
    let indexEnd = Int(u32(Layout.indexEndOffset))
    let matrixOffset64 = u64(Layout.matrixOffsetOffset)
    let matrixSize64 = u64(Layout.matrixSizeOffset)
    guard fundCount <= Layout.maximumFunds,
      metaOffset >= Layout.headerSize,
      umbrellasOffset >= metaOffset,
      umbrellasOffset + umbrellaCount * 12 <= datesOffset,
      datesOffset + dateCount * 8 <= recordsOffset,
      recordsOffset % 8 == 0,
      recordsOffset + fundCount * Layout.recordSize == ordersOffset,
      ordersOffset + fundCount * 2 * Layout.orderTableCount <= poolOffset,
      poolOffset + poolSize <= indexEnd,
      indexEnd <= size - Layout.trailerSize,
      matrixOffset64 >= UInt64(indexEnd),
      matrixSize64 == UInt64(seriesCount) * UInt64(dateCount) * 8,
      matrixOffset64 + matrixSize64 == UInt64(size - Layout.trailerSize),
      Layout.checksum(base, indexEnd: indexEnd) == u64(Layout.checksumOffset)
    else {
      return nil
    }
    let poolEnd = poolOffset + poolSize

    // Meta strings.
    var cursor = metaOffset
    var meta: [String?] = []
    for _ in 0..<4 {
      guard cursor + 4 <= umbrellasOffset else {
        return nil
      }
      let length = u32(cursor)
      cursor += 4
      if length == Layout.none {
        meta.append(nil)
        continue
      }
      guard cursor + Int(length) <= umbrellasOffset else {
        return nil
      }
      meta.append(String(decoding: UnsafeRawBufferPointer(start: base + cursor, count: Int(length)), as: UTF8.self))
      cursor += Int(length)
    }
    guard let fetchedAt = meta[0] else {
      return nil
    }

    // Spans into the pool, checked once.
    func spanIsValid(_ offset: UInt32, _ length: UInt32) -> Bool {
      return Int(offset) + Int(length) <= poolSize
    }
    var umbrellas: [(name: String, count: Int)] = []
    var umbrellaBytes: [[UInt8]] = []
    for index in 0..<umbrellaCount {
      let at = umbrellasOffset + index * 12
      guard spanIsValid(u32(at), u32(at + 4)) else {
        return nil
      }
      let bytes = Array(UnsafeRawBufferPointer(start: base + poolOffset + Int(u32(at)), count: Int(u32(at + 4))))
      umbrellaBytes.append(bytes)
      umbrellas.append((String(decoding: bytes, as: UTF8.self), Int(u32(at + 8))))
    }
    for index in 0..<dateCount {
      let at = datesOffset + index * 8
      guard spanIsValid(u32(at), u32(at + 4)) else {
        return nil
      }
    }
    for index in 0..<fundCount {
      let record = recordsOffset + index * Layout.recordSize
      let strings = Int(u32(record + Layout.recordStrings))
      guard strings % 4 == 0, poolOffset + strings + 16 <= poolEnd else {
        return nil
      }
      var total = 0
      for field in 0..<4 {
        total += Int(u32(poolOffset + strings + field * 4))
      }
      guard poolOffset + strings + 16 + total <= poolEnd else {
        return nil
      }
      let umbrella = Int32(bitPattern: u32(record + Layout.recordUmbrella))
      let row = Int32(bitPattern: u32(record + Layout.recordPriceRow))
      guard umbrella >= -1 && Int(umbrella) < umbrellaCount, row >= -1 && Int(row) < seriesCount else {
        return nil
      }
    }
    for index in 0..<(fundCount * Layout.orderTableCount) {
      let value = UInt16(littleEndian: base.loadUnaligned(fromByteOffset: ordersOffset + index * 2, as: UInt16.self))
      guard Int(value) < fundCount else {
        return nil
      }
    }

    self.storage = storage
    self.base = base
    self.fundCount = fundCount
    self.dateCount = dateCount
    self.datesValid = u32(Layout.flagsOffset) & Layout.flagDatesValid != 0
    self.skipped = Int(u32(Layout.skippedOffset))
    self.seriesCount = seriesCount
    self.fetchedAt = fetchedAt
    self.fetchedAtMs = VadeTime.epochMs(fetchedAt)
    self.savedAt = meta[1]
    self.etag = meta[2]
    self.latestDate = meta[3]
    self.umbrellas = umbrellas
    self.umbrellaBytes = umbrellaBytes
    self.datesOffset = datesOffset
    self.recordsOffset = recordsOffset
    self.ordersOffset = ordersOffset
    self.poolOffset = poolOffset
    self.matrixOffset = Int(matrixOffset64)
  }

  /// Opens the archive at `url`, memory-mapped.
  static func open(url: URL) -> VadeFundsArchive? {
    guard let data = try? NSData(contentsOf: url, options: .mappedIfSafe) else {
      return nil
    }
    return VadeFundsArchive(storage: data)
  }

  // MARK: Fields

  @inline(__always)
  private func u32(_ offset: Int) -> UInt32 {
    return UInt32(littleEndian: base.loadUnaligned(fromByteOffset: offset, as: UInt32.self))
  }

  @inline(__always)
  private func f64(_ offset: Int) -> Double {
    return Double(bitPattern: UInt64(littleEndian: base.loadUnaligned(fromByteOffset: offset, as: UInt64.self)))
  }

  @inline(__always)
  private func record(_ index: Int) -> Int {
    return recordsOffset + index * Layout.recordSize
  }

  /// The fund's strings: 0 code, 1 name, 2 folded code, 3 folded name.
  @inline(__always)
  func stringBytes(_ index: Int, _ field: Int) -> UnsafeBufferPointer<UInt8> {
    let block = poolOffset + Int(u32(record(index) + Layout.recordStrings))
    var start = block + 16
    for previous in 0..<field {
      start += Int(u32(block + previous * 4))
    }
    let length = Int(u32(block + field * 4))
    return UnsafeBufferPointer(start: (base + start).assumingMemoryBound(to: UInt8.self), count: length)
  }

  func code(_ index: Int) -> String {
    return String(decoding: stringBytes(index, 0), as: UTF8.self)
  }

  func name(_ index: Int) -> String {
    return String(decoding: stringBytes(index, 1), as: UTF8.self)
  }

  /// The fund's umbrella's index in `umbrellas`, or `nil` when it has none.
  func umbrellaIndex(_ index: Int) -> Int? {
    let value = Int32(bitPattern: u32(record(index) + Layout.recordUmbrella))
    return value < 0 ? nil : Int(value)
  }

  func umbrella(_ index: Int) -> String? {
    return umbrellaIndex(index).map { umbrellas[$0].name }
  }

  private func flags(_ index: Int) -> UInt32 {
    return u32(record(index) + Layout.recordFlags)
  }

  func risk(_ index: Int) -> Double? {
    return flags(index) & Layout.fundHasRisk != 0 ? f64(record(index) + Layout.recordRisk) : nil
  }

  func size(_ index: Int) -> Double? {
    return flags(index) & Layout.fundHasSize != 0 ? f64(record(index) + Layout.recordSize_) : nil
  }

  /// The latest price and its date, as `latestPriceOf` reads them.
  func latestPrice(_ index: Int) -> (price: Double, date: String)? {
    guard flags(index) & Layout.fundHasLatestPrice != 0, let latestDate else {
      return nil
    }
    return (f64(record(index) + Layout.recordLatestPrice), latestDate)
  }

  /// A return (`horizon` an index of `VadeFundsText.horizonKeys`), or `nil` when not published.
  @inline(__always)
  func returnValue(_ index: Int, horizon: Int) -> Double? {
    let value = f64(record(index) + Layout.recordReturns + horizon * 8)
    return value.isNaN ? nil : value
  }

  /// Every fund in `horizon`'s list order (a table of indexes), or by code for `orderTableCount - 1`.
  func order(_ table: Int) -> UnsafeBufferPointer<UInt16> {
    let start = base + ordersOffset + table * fundCount * 2
    return UnsafeBufferPointer(start: start.assumingMemoryBound(to: UInt16.self), count: fundCount)
  }

  /// `fundByCode`: the first fund in file order with exactly this code.
  func index(ofCode code: String) -> Int? {
    var key = code
    return key.withUTF8 { key -> Int? in
      let byCode = order(Layout.orderTableCount - 1)
      var low = 0
      var high = fundCount
      while low < high {
        let middle = (low + high) / 2
        if compare(stringBytes(Int(byCode[middle]), 0), key) < 0 {
          low = middle + 1
        } else {
          high = middle
        }
      }
      guard low < fundCount else {
        return nil
      }
      let found = Int(byCode[low])
      return compare(stringBytes(found, 0), key) == 0 ? found : nil
    }
  }

  private func compare(_ a: UnsafeBufferPointer<UInt8>, _ b: UnsafeBufferPointer<UInt8>) -> Int {
    let shared = min(a.count, b.count)
    if shared > 0, let left = a.baseAddress, let right = b.baseAddress {
      let result = memcmp(left, right, shared)
      if result != 0 {
        return Int(result)
      }
    }
    return a.count - b.count
  }

  /// `priceDates`, when every one is a date (else none).
  func priceDates() -> [String] {
    var dates: [String] = []
    dates.reserveCapacity(dateCount)
    for index in 0..<dateCount {
      let at = datesOffset + index * 8
      let start = poolOffset + Int(u32(at))
      dates.append(String(decoding: UnsafeRawBufferPointer(start: base + start, count: Int(u32(at + 4))), as: UTF8.self))
    }
    return dates
  }

  /// The fund's daily prices (`dateCount` of them, `NaN` for a gap) as raw bytes, or `nil` without a series.
  func priceBytes(_ index: Int) -> UnsafeRawBufferPointer? {
    let row = Int32(bitPattern: u32(record(index) + Layout.recordPriceRow))
    guard row >= 0, dateCount > 0 else {
      return nil
    }
    return UnsafeRawBufferPointer(start: base + matrixOffset + Int(row) * dateCount * 8, count: dateCount * 8)
  }

  /// `getFundPricesSync`: the fund's prices, a gap as `nil`.
  func prices(_ index: Int) -> [Double?]? {
    guard let bytes = priceBytes(index) else {
      return nil
    }
    return (0..<dateCount).map { offset -> Double? in
      let value = Double(bitPattern: UInt64(littleEndian: bytes.loadUnaligned(fromByteOffset: offset * 8, as: UInt64.self)))
      return value.isNaN ? nil : value
    }
  }

  // MARK: The legacy index text

  /**
   The compact index an earlier version saved (`getCachedFundsIndexSync`), rebuilt from the
   archive: what `parseFundsIndexSnapshot` reads as the same snapshot, with skipped entries as
   `null`s so its skipped count is the same.
   */
  func legacyIndexJSON() -> String {
    var out = "{\"fetchedAt\":" + Self.jsonString(fetchedAt)
    if datesValid {
      out += ",\"priceDates\":[" + priceDates().map(Self.jsonString).joined(separator: ",") + "]"
    }
    out += ",\"funds\":["
    for index in 0..<fundCount {
      if index > 0 {
        out += ","
      }
      out += "{\"code\":" + Self.jsonString(code(index))
      out += ",\"name\":" + Self.jsonString(name(index))
      out += ",\"umbrella\":" + (umbrella(index).map(Self.jsonString) ?? "null")
      out += ",\"risk\":" + Self.jsonNumber(risk(index))
      out += ",\"returns\":{"
      for horizon in 0..<Layout.horizonCount {
        if horizon > 0 {
          out += ","
        }
        out += "\"" + VadeFundsText.horizonKeys[horizon] + "\":" + Self.jsonNumber(returnValue(index, horizon: horizon))
      }
      out += "},\"size\":" + Self.jsonNumber(size(index))
      if let latest = latestPrice(index) {
        out += ",\"latestPrice\":{\"price\":" + Self.jsonNumber(latest.price) + ",\"date\":" + Self.jsonString(latest.date) + "}"
      } else {
        out += ",\"latestPrice\":null"
      }
      out += "}"
    }
    for index in 0..<skipped {
      out += fundCount > 0 || index > 0 ? ",null" : "null"
    }
    out += "]}"
    return out
  }

  private static func jsonNumber(_ value: Double?) -> String {
    guard let value, value.isFinite else {
      return "null"
    }
    return value.description
  }

  static func jsonString(_ text: String) -> String {
    var out = "\""
    out.reserveCapacity(text.utf8.count + 2)
    for scalar in text.unicodeScalars {
      switch scalar {
      case "\"": out += "\\\""
      case "\\": out += "\\\\"
      case "\n": out += "\\n"
      case "\r": out += "\\r"
      case "\t": out += "\\t"
      default:
        if scalar.value < 0x20 {
          let hex = String(scalar.value, radix: 16)
          out += "\\u" + String(repeating: "0", count: 4 - hex.count) + hex
        } else {
          out.unicodeScalars.append(scalar)
        }
      }
    }
    return out + "\""
  }
}

// MARK: - The list's rows (funds.ts, pins.ts)

/// `FundRow`: one fund's row text at a horizon.
struct VadeFundRowText {
  let code: String
  let name: String
  /// The umbrella, or `—`.
  let umbrella: String
  /// "Risk 3", or `—`.
  let risk: String
  let returnText: String
  let returnValue: Double?
  let horizonLabel: String
  let accessibilityLabel: String
}

extension VadeFundsArchive {
  /// `fundRowOf(fund, horizon)`.
  func rowText(_ index: Int, horizon: Int, decimal: String, grouping: String) -> VadeFundRowText {
    let code = self.code(index)
    let name = self.name(index)
    let value = returnValue(index, horizon: horizon)
    let returnText = VadeFundsText.percentText(value, decimal: decimal, grouping: grouping)
    let riskValue = risk(index)
    let risk = riskValue.map { "Risk \(VadeFundsText.jsNumberText($0))" } ?? VadeFundsText.missing
    let spokenRisk = riskValue == nil ? "Risk not published" : risk
    let spokenReturn = value == nil ? "not published" : returnText
    let spoken = VadeFundsText.horizonSpoken[horizon]
    return VadeFundRowText(
      code: code,
      name: name,
      umbrella: umbrella(index) ?? VadeFundsText.missing,
      risk: risk,
      returnText: returnText,
      returnValue: value,
      horizonLabel: VadeFundsText.horizonLabels[horizon],
      accessibilityLabel: "\(code), \(name). \(spokenRisk). \(spoken) return \(spokenReturn)."
    )
  }
}

/// What narrows and orders the list.
struct VadeFundsFilter: Equatable {
  var query = ""
  /// An index of `VadeFundsText.horizonKeys`.
  var horizon = VadeFundsText.defaultHorizon
  var umbrella: String?
  var risks: [Double] = []
  var pinnedCodes: [String] = []

  /// `hasActiveFilters`.
  var hasActiveFilters: Bool {
    return umbrella != nil || !risks.isEmpty
  }
}

/// One item above the fund rows.
enum VadeFundsHeadItem: Equatable {
  /// A section heading: "Pinned", "All funds" (spaced) or "Funds".
  case header(title: String, testID: String, spaced: Bool)
  /// "3 of 1,078 funds".
  case count(String)
  /// A pinned fund's row (a fund index).
  case pinnedFund(Int)
  /// A pinned code no longer in the list.
  case unlisted(code: String)
}

/// Everything the list shows for one filter, in order.
struct VadeFundsListContent {
  var head: [VadeFundsHeadItem] = []
  /// The fund rows: indexes into the archive, in the horizon's order.
  var rows: [UInt16] = []
  /// The no-match text, when filtering leaves no fund.
  var emptyText: String?
  /// Whether the no-match text offers "Clear filters".
  var showsClearFilters = false
  var total = 0
}

enum VadeFundsListModel {
  static let pinnedHeader = "Pinned"
  static let allFundsHeader = "All funds"
  static let fundsHeader = "Funds"
  static let pinNotListed = "No longer listed"

  /// `fundRowsOf`, `pinnedRowsOf`, `fundsListHeadOf` and the empty state, for one filter.
  static func content(
    archive: VadeFundsArchive,
    filter: VadeFundsFilter,
    decimal: String,
    grouping: String
  ) -> VadeFundsListContent {
    var content = VadeFundsListContent()
    content.total = archive.fundCount
    let horizon = min(max(filter.horizon, 0), VadeFundsArchiveLayout.horizonCount - 1)
    let order = archive.order(horizon)
    let words = VadeFundsText.queryWords(filter.query)
    let filtersActive = filter.hasActiveFilters
    let filtering = !words.isEmpty || filtersActive

    if !filtering {
      content.rows = Array(order)
    } else {
      // The umbrella filter as an index (none matches a type the archive doesn't have).
      var umbrellaIndex: Int?
      var umbrellaMissing = false
      if let umbrella = filter.umbrella {
        umbrellaIndex = archive.umbrellaBytes.firstIndex(of: Array(umbrella.utf8))
        umbrellaMissing = umbrellaIndex == nil
      }
      if !umbrellaMissing {
        var rows: [UInt16] = []
        rows.reserveCapacity(order.count)
        for at in order {
          let index = Int(at)
          if let umbrellaIndex, archive.umbrellaIndex(index) != umbrellaIndex {
            continue
          }
          if !filter.risks.isEmpty {
            guard let risk = archive.risk(index), filter.risks.contains(risk) else {
              continue
            }
          }
          if !words.isEmpty && !matches(archive, index, words) {
            continue
          }
          rows.append(at)
        }
        content.rows = rows
      }
    }

    if filtering {
      if content.rows.isEmpty {
        content.emptyText = VadeFundsText.noMatchText(query: filter.query, filtersActive: filtersActive)
        content.showsClearFilters = filtersActive
      } else {
        content.head = [.count(VadeFundsText.fundCountText(shown: content.rows.count, total: archive.fundCount, decimal: decimal, grouping: grouping))]
      }
      return content
    }

    let pinned = pinnedItems(archive: archive, order: order, pinnedCodes: filter.pinnedCodes)
    if pinned.isEmpty {
      content.head = [.header(title: fundsHeader, testID: "funds-header", spaced: false)]
    } else {
      content.head = [.header(title: pinnedHeader, testID: "pinned-header", spaced: false)]
      content.head += pinned
      content.head.append(.header(title: allFundsHeader, testID: "all-funds-header", spaced: true))
    }
    return content
  }

  /// `pinnedRowsOf`: every listed fund with a pinned code in list order, then each pinned code no
  /// longer listed, in pin order.
  static func pinnedItems(archive: VadeFundsArchive, order: UnsafeBufferPointer<UInt16>, pinnedCodes: [String]) -> [VadeFundsHeadItem] {
    if pinnedCodes.isEmpty {
      return []
    }
    var items: [VadeFundsHeadItem] = []
    let pinnedBytes = Set(pinnedCodes.map { Array($0.utf8) })
    for at in order {
      let code = archive.stringBytes(Int(at), 0)
      if pinnedBytes.contains(Array(code)) {
        items.append(.pinnedFund(Int(at)))
      }
    }
    var seen = Set<[UInt8]>()
    for code in pinnedCodes {
      let bytes = Array(code.utf8)
      guard seen.insert(bytes).inserted else {
        continue
      }
      if archive.index(ofCode: code) == nil {
        items.append(.unlisted(code: code))
      }
    }
    return items
  }

  /// `matchesFolded`: every word in the folded code or the folded name.
  static func matches(_ archive: VadeFundsArchive, _ index: Int, _ words: [[UInt8]]) -> Bool {
    let code = archive.stringBytes(index, 2)
    let name = archive.stringBytes(index, 3)
    for word in words {
      let found = word.withUnsafeBytes { needle -> Bool in
        return contains(code, needle) || contains(name, needle)
      }
      if !found {
        return false
      }
    }
    return true
  }

  @inline(__always)
  private static func contains(_ haystack: UnsafeBufferPointer<UInt8>, _ needle: UnsafeRawBufferPointer) -> Bool {
    guard needle.count <= haystack.count, let base = haystack.baseAddress, let word = needle.baseAddress else {
      return false
    }
    return memmem(base, haystack.count, word, needle.count) != nil
  }

  /// `${code}, no longer listed.`
  static func unlistedAccessibilityLabel(_ code: String) -> String {
    return "\(code), \(pinNotListed.lowercased())."
  }
}

// MARK: - What JavaScript reads

/// `CachedFundsSummary`: what the Funds tab needs to show the list (the rows come from the archive).
struct FundsSummaryValue {
  var fetchedAt: String
  var savedAt: String?
  var etag: String?
  var totalCount: Int
  var skipped: Int
  var revision: Int
  var umbrellas: [(name: String, count: Int)]

  init(archive: VadeFundsArchive, revision: Int) {
    fetchedAt = archive.fetchedAt
    savedAt = archive.savedAt
    etag = archive.etag
    totalCount = archive.fundCount
    skipped = archive.skipped
    self.revision = revision
    umbrellas = archive.umbrellas
  }
}

/// `NativeFundDetail`: one fund, with its prices as `Float64` bytes (`NaN` for a gap).
struct FundDetailValue {
  var code: String
  var name: String
  var umbrella: String?
  var risk: Double?
  var returns: [Double?]
  var size: Double?
  var latestPrice: (price: Double, date: String)?
  var priceDates: [String]
  var prices: Data?
  var fetchedAt: String
  var savedAt: String?

  init(archive: VadeFundsArchive, index: Int) {
    code = archive.code(index)
    name = archive.name(index)
    umbrella = archive.umbrella(index)
    risk = archive.risk(index)
    returns = (0..<VadeFundsArchiveLayout.horizonCount).map { archive.returnValue(index, horizon: $0) }
    size = archive.size(index)
    latestPrice = archive.latestPrice(index)
    priceDates = archive.priceDates()
    prices = archive.priceBytes(index).map { Data($0) }
    fetchedAt = archive.fetchedAt
    savedAt = archive.savedAt
  }
}

/// A funds download's outcome, as handed to JavaScript (`NativeFundsIndexResult`).
enum FundsIndexOutcome {
  case indexed(FundsSummaryValue, saved: Bool)
  case unindexed(rawBody: String, etag: String?)
  case notModified(etag: String?)
  case invalidJSON
  case httpError(Int)
  case timeout
  case networkError(String)
}

#if canImport(ExpoModulesCore)

/// `CachedFundsSummary` as a JavaScript object.
struct CachedFundsSummaryRecord: Record {
  var summary: FundsSummaryValue?

  init() {}

  init(_ summary: FundsSummaryValue) {
    self.summary = summary
  }

  @JavaScriptActor
  func toObject(appContext: AppContext) throws -> JavaScriptObject {
    let runtime = try appContext.runtime
    guard let summary else {
      return runtime.createObject()
    }
    return Self.object(summary, in: runtime)
  }

  @JavaScriptActor
  static func object(_ summary: FundsSummaryValue, in runtime: JavaScriptRuntime) -> JavaScriptObject {
    let object = runtime.createObject()
    object.setProperty("fetchedAt", value: summary.fetchedAt)
    object.setProperty("savedAt", value: summary.savedAt)
    object.setProperty("etag", value: summary.etag)
    object.setProperty("totalCount", value: summary.totalCount)
    object.setProperty("skipped", value: summary.skipped)
    object.setProperty("revision", value: summary.revision)
    let umbrellas = runtime.createArray(length: summary.umbrellas.count)
    for (index, umbrella) in summary.umbrellas.enumerated() {
      let entry = runtime.createObject()
      entry.setProperty("umbrella", value: umbrella.name)
      entry.setProperty("count", value: umbrella.count)
      umbrellas[index] = entry.takeValue()
    }
    object.setProperty("umbrellas", value: umbrellas.takeValue())
    return object
  }

  static func dictionary(_ summary: FundsSummaryValue) -> [String: Any] {
    return [
      "fetchedAt": summary.fetchedAt,
      "savedAt": summary.savedAt as Any? ?? NSNull(),
      "etag": summary.etag as Any? ?? NSNull(),
      "totalCount": summary.totalCount,
      "skipped": summary.skipped,
      "revision": summary.revision,
      "umbrellas": summary.umbrellas.map { ["umbrella": $0.name, "count": $0.count] as [String: Any] },
    ]
  }

  func toDictionary(appContext: AppContext? = nil) -> Dict {
    return summary.map(Self.dictionary) ?? [:]
  }
}

/// `NativeFundDetail` as a JavaScript object, its prices in an `ArrayBuffer`.
struct NativeFundDetailRecord: Record {
  var detail: FundDetailValue?

  init() {}

  init(_ detail: FundDetailValue) {
    self.detail = detail
  }

  @JavaScriptActor
  func toObject(appContext: AppContext) throws -> JavaScriptObject {
    let runtime = try appContext.runtime
    let object = runtime.createObject()
    guard let detail else {
      return object
    }
    object.setProperty("code", value: detail.code)
    object.setProperty("name", value: detail.name)
    object.setProperty("umbrella", value: detail.umbrella)
    object.setProperty("risk", value: detail.risk)
    let returns = runtime.createObject()
    for (horizon, key) in VadeFundsText.horizonKeys.enumerated() {
      returns.setProperty(key, value: detail.returns[horizon])
    }
    object.setProperty("returns", returns)
    object.setProperty("size", value: detail.size)
    if let latestPrice = detail.latestPrice {
      let latest = runtime.createObject()
      latest.setProperty("price", value: latestPrice.price)
      latest.setProperty("date", value: latestPrice.date)
      object.setProperty("latestPrice", latest)
    } else {
      object.setProperty("latestPrice", value: JavaScriptValue.null())
    }
    object.setProperty("priceDates", value: detail.priceDates)
    if let prices = detail.prices, !prices.isEmpty {
      let buffer = prices.withUnsafeBytes { raw in
        ArrayBuffer.copy(of: raw.baseAddress!, count: raw.count)
      }
      try object.setProperty("pricesBuffer", encoding: buffer)
    } else {
      object.setProperty("pricesBuffer", value: JavaScriptValue.null())
    }
    object.setProperty("fetchedAt", value: detail.fetchedAt)
    object.setProperty("savedAt", value: detail.savedAt)
    return object
  }

  func toDictionary(appContext: AppContext? = nil) -> Dict {
    guard let detail else {
      return [:]
    }
    var returns: [String: Any] = [:]
    for (horizon, key) in VadeFundsText.horizonKeys.enumerated() {
      returns[key] = detail.returns[horizon] as Any? ?? NSNull()
    }
    let latest: Any = detail.latestPrice.map { ["price": $0.price, "date": $0.date] as [String: Any] } ?? NSNull()
    return [
      "code": detail.code,
      "name": detail.name,
      "umbrella": detail.umbrella as Any? ?? NSNull(),
      "risk": detail.risk as Any? ?? NSNull(),
      "returns": returns,
      "size": detail.size as Any? ?? NSNull(),
      "latestPrice": latest,
      "priceDates": detail.priceDates,
      // The dictionary path can't make an `ArrayBuffer`; Expo takes the object path above.
      "pricesBuffer": NSNull(),
      "fetchedAt": detail.fetchedAt,
      "savedAt": detail.savedAt as Any? ?? NSNull(),
    ]
  }
}

/// `NativeFundsIndexResult` as a JavaScript object: only the keys of its kind are set.
struct FundsIndexResultRecord: Record {
  var outcome: FundsIndexOutcome = .timeout

  init() {}

  init(_ outcome: FundsIndexOutcome) {
    self.outcome = outcome
  }

  @JavaScriptActor
  func toObject(appContext: AppContext) throws -> JavaScriptObject {
    let runtime = try appContext.runtime
    let object = runtime.createObject()
    switch outcome {
    case .indexed(let summary, let saved):
      object.setProperty("kind", value: "ok")
      object.setProperty("indexed", value: true)
      object.setProperty("summary", CachedFundsSummaryRecord.object(summary, in: runtime))
      object.setProperty("saved", value: saved)
    case .unindexed(let rawBody, let etag):
      object.setProperty("kind", value: "ok")
      object.setProperty("indexed", value: false)
      object.setProperty("rawBody", value: rawBody)
      object.setProperty("etag", value: etag)
    case .notModified(let etag):
      object.setProperty("kind", value: "not-modified")
      object.setProperty("etag", value: etag)
    case .invalidJSON:
      object.setProperty("kind", value: "invalid-json")
    case .httpError(let status):
      object.setProperty("kind", value: "http-error")
      object.setProperty("status", value: status)
    case .timeout:
      object.setProperty("kind", value: "timeout")
    case .networkError(let message):
      object.setProperty("kind", value: "network-error")
      object.setProperty("message", value: message)
    }
    return object
  }

  func toDictionary(appContext: AppContext? = nil) -> Dict {
    switch outcome {
    case .indexed(let summary, let saved):
      return ["kind": "ok", "indexed": true, "summary": CachedFundsSummaryRecord.dictionary(summary), "saved": saved]
    case .unindexed(let rawBody, let etag):
      return ["kind": "ok", "indexed": false, "rawBody": rawBody, "etag": etag as Any? ?? NSNull()]
    case .notModified(let etag):
      return ["kind": "not-modified", "etag": etag as Any? ?? NSNull()]
    case .invalidJSON:
      return ["kind": "invalid-json"]
    case .httpError(let status):
      return ["kind": "http-error", "status": status]
    case .timeout:
      return ["kind": "timeout"]
    case .networkError(let message):
      return ["kind": "network-error", "message": message]
    }
  }
}

#endif
