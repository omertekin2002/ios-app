// The Swift side of the market parser parity check (`scripts/check-native-parity.ts`).
//
// Built together with `../ios/VadeMarketParser.swift`, the app's own source and never a copy:
//
//   swiftc -swift-version 5 -O ../ios/VadeMarketParser.swift main.swift -o vade-market-parity
//
// For each file named on the command line it prints one line: the snapshot `VadeMarketParser.parse`
// reads from the file's bytes, mapped by `MarketObjects.snapshotDictionary` (the fields JavaScript
// receives) and written as JSON with sorted keys, or `DECLINED` when the parser hands the file to
// JavaScript. Numbers are written as Swift's shortest round-trip form, which the Node side parses
// back to the same `Double` before comparing. A file it can't read prints `ERROR <reason>`.
//
// This folder is outside `ios/`, so neither CocoaPods (`VadeNative.podspec`) nor the app build sees it.

import Foundation

/// JSON text for the values `snapshotDictionary` builds: strings, `Double`s, `NSNull`, arrays and
/// string-keyed dictionaries. Anything else is a bug in the mapping and stops the program.
func writeJSON(_ value: Any, to out: inout String) {
  switch value {
  case is NSNull:
    out += "null"
  case let string as String:
    writeString(string, to: &out)
  case let number as Double:
    precondition(number.isFinite, "a non-finite number in the snapshot")
    out += number.description
  case let array as [Any]:
    out += "["
    for (index, element) in array.enumerated() {
      if index > 0 {
        out += ","
      }
      writeJSON(element, to: &out)
    }
    out += "]"
  case let object as [String: Any]:
    out += "{"
    // Sorted by UTF-16 code units, as JavaScript's default sort orders strings.
    let keys = object.keys.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }
    for (index, key) in keys.enumerated() {
      if index > 0 {
        out += ","
      }
      writeString(key, to: &out)
      out += ":"
      writeJSON(object[key]!, to: &out)
    }
    out += "}"
  default:
    fatalError("unexpected value in the snapshot: \(type(of: value))")
  }
}

func writeString(_ string: String, to out: inout String) {
  out += "\""
  for scalar in string.unicodeScalars {
    switch scalar {
    case "\"":
      out += "\\\""
    case "\\":
      out += "\\\\"
    case "\n":
      out += "\\n"
    case "\r":
      out += "\\r"
    case "\t":
      out += "\\t"
    default:
      if scalar.value < 0x20 {
        let hex = String(scalar.value, radix: 16)
        out += "\\u" + String(repeating: "0", count: 4 - hex.count) + hex
      } else {
        out.unicodeScalars.append(scalar)
      }
    }
  }
  out += "\""
}

let paths = CommandLine.arguments.dropFirst()
if paths.isEmpty {
  FileHandle.standardError.write(Data("usage: vade-market-parity <market.json>...\n".utf8))
  exit(2)
}
for path in paths {
  guard let data = FileManager.default.contents(atPath: path) else {
    print("ERROR cannot read \(path)")
    continue
  }
  guard let snapshot = VadeMarketParser.parse(data) else {
    print("DECLINED")
    continue
  }
  var line = ""
  writeJSON(MarketObjects.snapshotDictionary(snapshot), to: &line)
  print(line)
}
