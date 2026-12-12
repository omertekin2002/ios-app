// The Swift side of the native parity check (`scripts/check-native-parity.ts`).
//
// Built together with the app's own readers, from where they are and never copies:
//
//   swiftc -swift-version 5 -O ../ios/VadeMarketParser.swift ../ios/VadeFundsArchive.swift \
//     main.swift JSONText.swift Market.swift Funds.swift -o vade-parity
//
// `vade-parity market <file>...` reads each file with `VadeMarketParser` (see `Market.swift`) and
// `vade-parity funds <file>...` with `VadeFundsBuilder` and `VadeFundsArchive` (see `Funds.swift`).
// Either prints one line per file: JSON with sorted keys, `DECLINED` when the reader hands the file
// to JavaScript, `INVALID` (funds only) when it reports the file as not JSON, or `ERROR <reason>`.
// Numbers are written as Swift's shortest round-trip form, which the Node side parses back to the
// same `Double` before comparing.
//
// This folder is outside `ios/`, so neither CocoaPods (`VadeNative.podspec`) nor the app build sees it.

import Foundation

let arguments = Array(CommandLine.arguments.dropFirst())
guard let feed = arguments.first, feed == "market" || feed == "funds", arguments.count > 1 else {
  FileHandle.standardError.write(Data("usage: vade-parity market|funds <file>...\n".utf8))
  exit(2)
}
for path in arguments.dropFirst() {
  guard let data = FileManager.default.contents(atPath: path) else {
    print("ERROR cannot read \(path)")
    continue
  }
  print(feed == "market" ? marketLine(data) : fundsLine(data))
}
