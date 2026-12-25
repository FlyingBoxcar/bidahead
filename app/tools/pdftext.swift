// Prints the text of each PDF given, using the Mac's built-in PDF reader. Built by watch.js the first time it's needed.
import Foundation
import PDFKit
for path in CommandLine.arguments.dropFirst() {
  guard let doc = PDFDocument(url: URL(fileURLWithPath: path)) else {
    FileHandle.standardError.write("Can't read \(path)\n".data(using: .utf8)!)
    exit(1)
  }
  for i in 0..<doc.pageCount { print("[[page \(i + 1)]]"); print(doc.page(at: i)?.string ?? "") }
}
