// JSON text for the parity harness's output (`main.swift`).

import Foundation

/// JSON text for the values the harness builds: strings, `Double`s, `JSONBool`s, `NSNull`, arrays
/// and string-keyed dictionaries. Anything else is a bug in the harness and stops the program.
func writeJSON(_ value: Any, to out: inout String) {
  switch value {
  case is NSNull:
    out += "null"
  case let string as String:
    writeString(string, to: &out)
  case let flag as JSONBool:
    out += flag.value ? "true" : "false"
  case let number as Double:
    precondition(number.isFinite, "a non-finite number in the output")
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
    fatalError("unexpected value in the output: \(type(of: value))")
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

/// `value` as a JSON value, or `NSNull` when it is `nil`.
func orNull<Value>(_ value: Value?) -> Any {
  return value.map { $0 as Any } ?? NSNull()
}
