// The funds half of the parity harness. For a file's bytes it runs `VadeFundsBuilder.build`, opens
// the archive it writes with `VadeFundsArchive` (as the app does), and reads everything the Funds
// list and the fund screen read back through the archive's own accessors:
//
//   fetchedAt, skipped, priceDates (null when the archive has no valid dates), and per fund, in file
//   order: code, name, umbrella, risk, size, the seven returns, latestPrice, priceHistory (the fund's
//   prices dated by priceDates, as the fund screen pairs them; null without a series) and lookup
//   (the position `index(ofCode:)` finds for its code); then the eight order tables (the seven
//   horizons, then by code), each fund written as `<code>@<position>`.
//
// `src/data/funds/parity.ts` builds the same shape from `parseFundsSnapshot` and `sortFundsBy`.
// `.unsupported` prints `DECLINED` (the app hands the file to JavaScript) and `.invalidJSON` prints
// `INVALID` (the app reports the file as not JSON).

import Foundation

func fundsLine(_ data: Data) -> String {
  let archive: VadeFundsArchive
  switch VadeFundsBuilder.build(body: data, savedAt: "parity", etag: nil) {
  case .invalidJSON:
    return "INVALID"
  case .unsupported:
    return "DECLINED"
  case .archive(let bytes):
    guard let opened = VadeFundsArchive(storage: bytes) else {
      return "ERROR the archive VadeFundsBuilder wrote does not open"
    }
    archive = opened
  }

  let dates = archive.priceDates()
  var funds: [Any] = []
  for index in 0..<archive.fundCount {
    var returns: [String: Any] = [:]
    for (horizon, key) in VadeFundsText.horizonKeys.enumerated() {
      returns[key] = orNull(archive.returnValue(index, horizon: horizon))
    }
    let latestPrice = archive.latestPrice(index).map { latest -> Any in
      ["price": latest.price, "date": latest.date] as [String: Any]
    }
    let priceHistory = archive.prices(index).map { prices -> Any in
      precondition(prices.count == dates.count, "a price series as long as priceDates")
      return zip(dates, prices).map { date, price -> Any in
        ["date": date, "price": orNull(price)] as [String: Any]
      } as [Any]
    }
    let code = archive.code(index)
    funds.append(
      [
        "code": code,
        "name": archive.name(index),
        "umbrella": orNull(archive.umbrella(index)),
        "risk": orNull(archive.risk(index)),
        "size": orNull(archive.size(index)),
        "returns": returns,
        "latestPrice": orNull(latestPrice),
        "priceHistory": orNull(priceHistory),
        "lookup": orNull(archive.index(ofCode: code).map { Double($0) }),
      ] as [String: Any])
  }

  var orders: [String: Any] = [:]
  for table in 0..<VadeFundsArchiveLayout.orderTableCount {
    let key = table < VadeFundsArchiveLayout.horizonCount ? VadeFundsText.horizonKeys[table] : "code"
    orders[key] = archive.order(table).map { position -> Any in
      "\(archive.code(Int(position)))@\(position)"
    } as [Any]
  }

  let output: [String: Any] = [
    "fetchedAt": archive.fetchedAt,
    "skipped": Double(archive.skipped),
    "priceDates": orNull(archive.datesValid ? dates : nil),
    "funds": funds,
    "orders": orders,
  ]
  var line = ""
  writeJSON(output, to: &line)
  return line
}
