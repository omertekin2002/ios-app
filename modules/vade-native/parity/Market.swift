// The market half of the parity harness: what `VadeMarketParser.parse` reads from a file's bytes,
// mapped by `MarketObjects.snapshotDictionary` (the fields JavaScript receives), or `DECLINED` when
// the parser hands the file to JavaScript.

import Foundation

func marketLine(_ data: Data) -> String {
  guard let snapshot = VadeMarketParser.parse(data) else {
    return "DECLINED"
  }
  var line = ""
  writeJSON(MarketObjects.snapshotDictionary(snapshot), to: &line)
  return line
}
