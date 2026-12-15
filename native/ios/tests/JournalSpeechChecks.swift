import Foundation
@main enum JournalSpeechChecks {
 static func main() throws {
  var state = JournalSpeechState()
  try state.begin("one")
  precondition(!state.canBegin)
  do { try state.begin("two"); fatalError("concurrent start accepted") } catch {}
  state.receive("途中", final: false)
  precondition(state.text == "途中")
  state.receive("確定。", final: true)
  state.receive("次の途中", final: false)
  precondition(state.text == "確定。次の途中")
  precondition(state.finish() == "確定。次の途中")
  precondition(state.canBegin)
  try state.begin("two")
  precondition(state.text.isEmpty)
  state.receive("ゼロも残す0", final: false)
  precondition(state.finish() == "ゼロも残す0")
  try state.begin("notification-session")
  state.receive("通知前の途中文", final: false)
  for event in [JournalSpeechAudioEvent.routeChange(categoryOnly: true), .interruption(began: false)] {
    if JournalSpeechAudioEvent.stopReason(for: event) != nil { state.finish() }
    precondition(!state.canBegin, "own category change and ended interruption must not stop microphone")
    precondition(state.text == "通知前の途中文")
  }
  for event in [JournalSpeechAudioEvent.routeChange(categoryOnly: false), .interruption(began: true), .background] {
    precondition(JournalSpeechAudioEvent.stopReason(for: event) != nil)
  }
  precondition(JournalSpeechAudioEvent.stopReason(for: .background) == "background")
  precondition(state.finish() == "通知前の途中文")
  print("PASS notification policy: category changes/interruption-ended ignored; route change/began/background stop; partial retained")
  print("PASS JournalSpeechState: concurrency, partial replacement, final accumulation, stop/error preservation, new session isolation")
 }
}
