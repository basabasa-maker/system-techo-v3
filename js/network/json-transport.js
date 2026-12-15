// JSON transport only: no retries, caching, scheduling or default deadlines.
// Resolve fetch at request time so callers can replace the current environment.
export function createJsonTransport({beforeWrite = () => {}} = {}) {
  // Read-only activity signal for safe in-app updates. Count the full response,
  // including its decoding; callers retain the same API and error behavior.
  let pendingWrites = 0;
  function hasPendingWrites() { return pendingWrites > 0; }

  async function fetchJson(url, options) {
    const writing = options?.method?.toUpperCase() === "POST";
    if (writing) beforeWrite();
    if (writing) pendingWrites++;
    try {
      const res = await fetch(url, {
        mode: "cors",
        redirect: "follow",
        ...options,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch (e) {
        throw new Error("Invalid JSON response (GAS access denied?)");
      }
    } finally {
      if (writing) pendingWrites--;
    }
  }

  return {fetchJson, hasPendingWrites};
}
