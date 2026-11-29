// Joins clips end to end into one longer video, for the Live stream starter's streams (ADR 112).
// The clips are the Video platform starter's, which are cut from NASA's public-domain footage with
// their sound replaced (see scripts/starter-videos-cut.swift and that starter's CREDITS.md).
// Nothing is re-encoded: the pictures and sound are copied as they are. macOS only.
//
//   swiftc -O scripts/starter-stream-join.swift -o /tmp/join
//   /tmp/join <out.mp4> <first.mp4> <second.mp4> ...
import AVFoundation
import Foundation

let arguments = CommandLine.arguments
let out = URL(fileURLWithPath: arguments[1])
try? FileManager.default.removeItem(at: out)

let joined = AVMutableComposition()
let picture = joined.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
let sound = joined.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
var at = CMTime.zero
for path in arguments.dropFirst(2) {
  let clip = AVURLAsset(url: URL(fileURLWithPath: path))
  let whole = CMTimeRange(start: .zero, duration: clip.duration)
  try picture.insertTimeRange(whole, of: clip.tracks(withMediaType: .video)[0], at: at)
  if let track = clip.tracks(withMediaType: .audio).first {
    try sound.insertTimeRange(whole, of: track, at: at)
  }
  at = CMTimeAdd(at, clip.duration)
}

let export = AVAssetExportSession(asset: joined, presetName: AVAssetExportPresetPassthrough)!
export.outputURL = out
export.outputFileType = .mp4
// The part that describes the file goes first, so a browser can start playing before it has it all.
export.shouldOptimizeForNetworkUse = true
let done = DispatchSemaphore(value: 0)
export.exportAsynchronously { done.signal() }
done.wait()
if export.status != .completed {
  FileHandle.standardError.write("\(String(describing: export.error))\n".data(using: .utf8)!)
  exit(1)
}
print("\(out.lastPathComponent): \(CMTimeGetSeconds(at)) seconds")
