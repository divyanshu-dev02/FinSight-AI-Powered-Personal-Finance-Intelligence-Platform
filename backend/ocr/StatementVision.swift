// Offline macOS helper. Input is a four-byte password length, UTF-8 password, then the PDF.
// Send observations only after all pages have been processed. No files or credentials in argv.
import Foundation
import PDFKit
import Vision

struct Observation: Encodable {
    let x, y: Double
    let text: String
}

struct Scan: Encodable {
    let layout: [Observation]
    let alternatives: [Observation]
}

enum ScanError: Error { case unreadable }

func recognize(_ image: CGImage, _ mode: VNRequestTextRecognitionLevel,
               left: Double = 0, right: Double = 595) throws -> [Observation] {
    let width = Double(image.width)
    let area = CGRect(x: left * width / 595, y: 0, width: (right-left) * width / 595, height: Double(image.height))
    guard let crop = image.cropping(to: area) else { throw ScanError.unreadable }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = mode
    request.usesLanguageCorrection = false
    if mode == .fast || left > 0 { request.recognitionLanguages = ["en-US"] }
    try VNImageRequestHandler(cgImage: crop).perform([request])
    guard let results = request.results, results.count <= 1500 else { throw ScanError.unreadable }
    return results.compactMap { item in
        guard let text = item.topCandidates(1).first?.string else { return nil }
        return Observation(x: left + item.boundingBox.midX * (right-left),
                           y: (1 - item.boundingBox.midY) * 842, text: text)
    }
}

func scan() throws {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    let offset = 4 + data.prefix(4).reduce(0) { $0 * 256 + Int($1) }
    guard offset < data.count, let password = String(data: data[4..<offset], encoding: .utf8),
          let doc = PDFDocument(data: data.dropFirst(offset)), doc.pageCount > 0, doc.pageCount <= 12,
          !doc.isLocked || doc.unlock(withPassword: password) else { throw ScanError.unreadable }
    var pages = [Scan]()
    for i in 0..<doc.pageCount {
        let scan = try autoreleasepool { () throws -> Scan in
            guard let page = doc.page(at: i) else { throw ScanError.unreadable }
            let preview = page.thumbnail(of: NSSize(width: 2481, height: 3508), for: .mediaBox)
            guard let image = preview.cgImage(forProposedRect: nil, context: nil, hints: nil) else { throw ScanError.unreadable }
            let layout = try recognize(image, .accurate)
            var alternatives = try recognize(image, .fast)
            for (left, right) in [(459.0, 511.0), (513.0, 568.0)] {
                for mode in [VNRequestTextRecognitionLevel.accurate, .fast] {
                    alternatives += try recognize(image, mode, left: left, right: right)
                }
            }
            return Scan(layout: layout, alternatives: alternatives)
        }
        pages.append(scan)
    }
    let output = try JSONEncoder().encode(pages)
    guard output.count <= 4_000_000 else { throw ScanError.unreadable }
    FileHandle.standardOutput.write(output)
}

do { try scan() } catch { exit(1) }
