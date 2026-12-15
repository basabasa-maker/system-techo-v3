import AVFoundation

/// Confined to the single input-tap queue. Each output owns its PCM memory;
/// AVAudioEngine's recycled input buffer is never handed to the async analyzer.
final class JournalSpeechAudioConverter {
    enum Failure: Error { case invalidFormat, conversion }
    private let converter: AVAudioConverter
    private let source: AVAudioFormat
    private let target: AVAudioFormat
    init(from source: AVAudioFormat, to target: AVAudioFormat) throws {
        guard source.sampleRate > 0, source.channelCount > 0,
              let converter = AVAudioConverter(from: source, to: target) else { throw Failure.invalidFormat }
        self.converter = converter; self.source = source; self.target = target
    }
    func convert(_ buffer: AVAudioPCMBuffer) throws -> AVAudioPCMBuffer {
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * target.sampleRate / source.sampleRate + 256)
        guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { throw Failure.conversion }
        var supplied = false; var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, status in
            if supplied { status.pointee = .noDataNow; return nil }
            supplied = true; status.pointee = .haveData; return buffer
        }
        guard error == nil, status != .error else { throw Failure.conversion }
        return output
    }
}
