import AVFoundation
@main enum JournalSpeechAudioChecks {
 static func main() throws {
  let source = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 44100, channels: 1, interleaved: false)!
  let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false)!
  let converter = try JournalSpeechAudioConverter(from: source, to: target)
  let buffer = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: 4096)!
  buffer.frameLength = 4096
  for i in 0..<4096 { buffer.floatChannelData![0][i] = Float(sin(Double(i) / 20)) * 0.1 }
  let output = try converter.convert(buffer)
  precondition(output.frameLength > 1000 && output.frameLength < 1700)
  precondition(output.format.sampleRate == 16000)
  precondition(output.floatChannelData![0][200].isFinite)
  let again = try converter.convert(buffer)
  precondition(again.frameLength > 0)
  precondition(output !== again, "stream retains unique output buffers")
  print("PASS synthetic PCM: 44.1k to 16k resampling, successive buffers, finite output, no audio files or microphone")
 }
}
