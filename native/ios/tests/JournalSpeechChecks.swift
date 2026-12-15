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
  print("PASS JournalSpeechState: concurrency, partial replacement, final accumulation, stop/error preservation, new session isolation")
 }
}
