// Shared scheduling metadata only. Authored data stays in the existing stores.
const STATE_KEY = '__sthWorkspaceDataSafetyV1';
function owningScope() {
  const own = globalThis.window || globalThis;
  let current = own;
  try {
    while (current.parent && current.parent !== current) {
      const parent = current.parent;
      // A containing app on the same origin is not automatically our workspace.
      if (parent.location.origin !== own.location.origin) break;
      if (parent.document.documentElement.dataset.workspaceHost === 'true') return parent;
      current = parent;
    }
  } catch (_) { /* Cross-origin embedding keeps an isolated local coordinator. */ }
  return own;
}
function stateFor(scope) {
  if (!scope[STATE_KEY]) {
    Object.defineProperty(scope, STATE_KEY, { value: {
      revisions: new Map(), staging: new Map(), taskDurable: new Map(), failedTaskStages: new Map(), running: null, again: false,
    }, configurable: true });
  }
  return scope[STATE_KEY];
}
export function createSharedDataSafety({ scope = owningScope(), locks } = {}) {
  const state = stateFor(scope);
  const revision = key => state.revisions.get(key) || 0;
  const invalidate = keys => { for (const key of keys) state.revisions.set(key, revision(key) + 1); };
  const stage = (key, delta) => {
    const count = Math.max(0, (state.staging.get(key) || 0) + delta);
    if (count) state.staging.set(key, count); else state.staging.delete(key);
  };
  // Task operations contain a complete record (or a complete delete). A newer
  // durable one supersedes an earlier failed enqueue; partial day patches do not.
  function taskPersisted(key, stamp) {
    stage(key, -1);
    state.taskDurable.set(key, Math.max(stamp, state.taskDurable.get(key) || 0));
    const failed = state.failedTaskStages.get(key);
    if (!failed) return;
    for (const old of [...failed]) if (old < stamp) { failed.delete(old); stage(key, -1); }
    if (!failed.size) state.failedTaskStages.delete(key);
  }
  function taskEnqueueFailed(key, stamp) {
    if ((state.taskDurable.get(key) || 0) > stamp) { stage(key, -1); return; }
    const failed = state.failedTaskStages.get(key) || new Set();
    failed.add(stamp); state.failedTaskStages.set(key, failed);
  }
  function flush(runOnce) {
    if (state.running) { state.again = true; return state.running; }
    const drain = async () => {
      let failed;
      do { state.again = false; failed = await runOnce(); } while (state.again);
      return failed;
    };
    // Web Locks additionally coordinates separate tabs/windows of this origin.
    // Without it, same-app iframe panes still share the in-flight promise.
    const availableLocks = locks === undefined ? globalThis.navigator?.locks : locks;
    const running = availableLocks?.request
      ? availableLocks.request('sth-v3-outbox-flush', drain)
      : drain();
    state.running = Promise.resolve(running).finally(() => { state.running = null; });
    return state.running;
  }
  return { revision, invalidate, stage, taskPersisted, taskEnqueueFailed, stagedKeys: () => [...state.staging.keys()], flush };
}
export const sharedDataSafety = createSharedDataSafety();
