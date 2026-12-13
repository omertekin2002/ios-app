// The Funds list half of the parity harness: what the iOS Funds tab shows for a filter, built the way
// `VadeFundsListView` builds it, and the text rules it is written with.
//
// `vade-parity funds-list <cases.json>` reads `src/data/funds/fixtures/list/cases.json`. For each
// entry of its `cases`, it builds the archive from the case's funds file with
// `VadeFundsBuilder.build`, opens it with `VadeFundsArchive`, runs `VadeFundsListModel.content`
// with the case's query, horizon, umbrella, risks and pinned codes and its separators, and prints:
//
//   head: the items above the rows, in order: a header (`title`, `testID`, `spaced`), the count
//     line (`text`), a pinned fund (`fund`, as `<code>@<position>`) or a pinned code the file
//     doesn't list (`code`, `status`, `accessibilityLabel`);
//   rows: the shown rows, as `<code>@<position>`, in order;
//   emptyText and showsClearFilters: the no-match text (or null) and whether it offers "Clear filters";
//   total: the archive's fund count;
//   rowText: every shown and pinned row's `VadeFundRowText`, keyed by `<code>@<position>`.
//
// Then, for each separator set in its `text.separators`, one line with the text rules on their own:
// `foldedUTF8` (fold), `percentText` (percent), `fundCountText` (count), `jsNumberText`
// (number) and `noMatchText` (noMatch).
//
// `src/lib/funds-list-parity.ts` builds the same shapes from `fundRowsOf`, `pinnedRowsOf`,
// `fundsListHeadOf`, `fundCountText`, `noMatchText`, `fundRowOf`, `foldForSearch`, `formatPercent`
// and `String(number)`. A case whose funds file the builder doesn't write an archive from prints
// `ERROR <reason>`: list cases use only files Swift reads (`"swift": "same"`).

import Foundation

struct ListSeparators: Decodable {
  let decimal: String
  let grouping: String
  static let enUS = ListSeparators(decimal: ".", grouping: ",")
}

/// One list case. Every field but `name`, `about` and `funds` is optional, with the defaults below.
struct ListCase: Decodable {
  let name: String
  let funds: String
  let query: String?
  let horizon: String?
  let umbrella: String?
  let risks: [Double]?
  let pinned: [String]?
  let separators: ListSeparators?
}

struct NoMatchCase: Decodable {
  let query: String
  let filters: Bool
}

struct TextTable: Decodable {
  let separators: [ListSeparators]
  let fold: [String]
  /// Numbers as JavaScript writes them (`"-0"`, `"1e21"`), so no JSON reader can change them.
  let percent: [String]
  /// `[shown, total]` pairs.
  let count: [[Int]]
  let number: [String]
  let noMatch: [NoMatchCase]
}

struct ListCasesFile: Decodable {
  let cases: [ListCase]
  let text: TextTable
}

/// `true` or `false` in the harness's JSON output (`writeJSON`).
struct JSONBool {
  let value: Bool
}

func fundsListLines(casesPath: String) -> [String] {
  guard let data = FileManager.default.contents(atPath: casesPath) else {
    return ["ERROR cannot read \(casesPath)"]
  }
  let file: ListCasesFile
  do {
    file = try JSONDecoder().decode(ListCasesFile.self, from: data)
  } catch {
    return ["ERROR cannot read the list cases in \(casesPath): \(error)"]
  }
  let folder = URL(fileURLWithPath: casesPath).deletingLastPathComponent()
  var lines = file.cases.map { listCaseLine($0, folder: folder) }
  lines += file.text.separators.map { textLine(file.text, separators: $0) }
  return lines
}

private func listCaseLine(_ listCase: ListCase, folder: URL) -> String {
  let path = folder.appendingPathComponent(listCase.funds).standardized.path
  guard let data = FileManager.default.contents(atPath: path) else {
    return "ERROR cannot read \(path)"
  }
  let archive: VadeFundsArchive
  switch VadeFundsBuilder.build(body: data, savedAt: "parity", etag: nil) {
  case .invalidJSON:
    return "ERROR VadeFundsBuilder reports \(listCase.funds) as not JSON"
  case .unsupported:
    return "ERROR VadeFundsBuilder declines \(listCase.funds)"
  case .archive(let bytes):
    guard let opened = VadeFundsArchive(storage: bytes) else {
      return "ERROR the archive VadeFundsBuilder wrote does not open"
    }
    archive = opened
  }

  let separators = listCase.separators ?? .enUS
  var filter = VadeFundsFilter()
  filter.query = listCase.query ?? ""
  filter.horizon = VadeFundsText.horizonIndex(listCase.horizon ?? VadeFundsText.horizonKeys[VadeFundsText.defaultHorizon])
  filter.umbrella = listCase.umbrella
  filter.risks = listCase.risks ?? []
  filter.pinnedCodes = listCase.pinned ?? []
  let content = VadeFundsListModel.content(
    archive: archive, filter: filter, decimal: separators.decimal, grouping: separators.grouping)

  let entry = { (index: Int) -> String in "\(archive.code(index))@\(index)" }
  var rowText: [String: Any] = [:]
  let addRowText = { (index: Int) in
    let row = archive.rowText(index, horizon: filter.horizon, decimal: separators.decimal, grouping: separators.grouping)
    rowText[entry(index)] = [
      "code": row.code,
      "name": row.name,
      "umbrella": row.umbrella,
      "risk": row.risk,
      "returnText": row.returnText,
      "returnValue": orNull(row.returnValue),
      "horizonLabel": row.horizonLabel,
      "accessibilityLabel": row.accessibilityLabel,
    ] as [String: Any]
  }

  var head: [Any] = []
  for item in content.head {
    switch item {
    case .header(let title, let testID, let spaced):
      head.append(["kind": "header", "title": title, "testID": testID, "spaced": JSONBool(value: spaced)] as [String: Any])
    case .count(let text):
      head.append(["kind": "count", "text": text] as [String: Any])
    case .pinnedFund(let index):
      head.append(["kind": "pinned", "fund": entry(index)] as [String: Any])
      addRowText(index)
    case .unlisted(let code):
      head.append(
        [
          "kind": "unlisted",
          "code": code,
          "status": VadeFundsListModel.pinNotListed,
          "accessibilityLabel": VadeFundsListModel.unlistedAccessibilityLabel(code),
        ] as [String: Any])
    }
  }
  var rows: [Any] = []
  for at in content.rows {
    rows.append(entry(Int(at)))
    addRowText(Int(at))
  }

  let output: [String: Any] = [
    "head": head,
    "rows": rows,
    "emptyText": orNull(content.emptyText),
    "showsClearFilters": JSONBool(value: content.showsClearFilters),
    "total": Double(content.total),
    "rowText": rowText,
  ]
  var line = ""
  writeJSON(output, to: &line)
  return line
}

private func textLine(_ table: TextTable, separators: ListSeparators) -> String {
  let decimal = separators.decimal
  let grouping = separators.grouping
  var fold: [String: Any] = [:]
  for input in table.fold {
    fold[input] = String(decoding: VadeFundsText.foldedUTF8(input), as: UTF8.self)
  }
  var percent: [String: Any] = [:]
  for input in table.percent {
    guard let value = Double(input) else {
      return "ERROR \(input) is not a number"
    }
    percent[input] = VadeFundsText.percentText(value, decimal: decimal, grouping: grouping)
  }
  var count: [String: Any] = [:]
  for pair in table.count {
    guard pair.count == 2 else {
      return "ERROR a count entry is not [shown, total]: \(pair)"
    }
    count["\(pair[0]) of \(pair[1])"] = VadeFundsText.fundCountText(shown: pair[0], total: pair[1], decimal: decimal, grouping: grouping)
  }
  var number: [String: Any] = [:]
  for input in table.number {
    guard let value = Double(input) else {
      return "ERROR \(input) is not a number"
    }
    number[input] = VadeFundsText.jsNumberText(value)
  }
  let noMatch = table.noMatch.map { entry -> Any in
    [
      "query": entry.query,
      "filters": JSONBool(value: entry.filters),
      "text": VadeFundsText.noMatchText(query: entry.query, filtersActive: entry.filters),
    ] as [String: Any]
  }
  let output: [String: Any] = [
    "separators": ["decimal": decimal, "grouping": grouping] as [String: Any],
    "fold": fold,
    "percent": percent,
    "count": count,
    "number": number,
    "noMatch": noMatch,
  ]
  var line = ""
  writeJSON(output, to: &line)
  return line
}
