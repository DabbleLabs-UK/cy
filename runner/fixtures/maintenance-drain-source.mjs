// Reverse only the exact maintenance-drain delta for older byte-pinning tests.
// Any edit inside these blocks stops them matching and reaches those tests.
const reversals = [
  ["      // A maintenance drain waits for this admitted cycle, and the rest can\n      // outlast the drain itself. Stop resting and let the work finish.\n      if (maintenance.refresh().state !== 'running') break;\n      await sleep(Math.min(1000, remaining));\n      remaining = inferenceTempoPacer.remaining(Date.now(), client.tempo.speed, idleFor);\n    }\n    return Date.now() - startedAtMs;\n",
    "      await sleep(Math.min(1000, remaining));\n      remaining = inferenceTempoPacer.remaining(Date.now(), client.tempo.speed, idleFor);\n    }\n    return Date.now() - startedAtMs;\n"],
  ["// Absolute ceiling for one memory API request. The fetch abort signal (15s by\n// default) is the normal limit; this separate timer settles the request even if\n// that signal never rejects it. An unsettled request stalls the memory tick and\n// holds a maintenance admission for the rest of the runner's life.\nconst MEMORY_REQUEST_DEADLINE_MS = 30_000;\n",
    ""],
  ["  async _memoryRequest(action, payload = {}, signal = null) {\n    this._memoryRequestsActive++;\n    const deadline = new AbortController();\n    const deadlineMs = this.memoryDeadlineMs ?? MEMORY_REQUEST_DEADLINE_MS;\n    let timer;\n    const expired = new Promise((_, reject) => {\n      timer = setTimeout(() => {\n        const error = new Error(`memory ${action} exceeded ${deadlineMs}ms deadline`);\n        error.name = 'TimeoutError';\n        deadline.abort(error);\n        reject(error);\n      }, deadlineMs);\n    });\n    const limited = AbortSignal.any([signal || AbortSignal.timeout(15000), deadline.signal]);\n    try {\n      return await Promise.race([this._trackedMemoryRequest(action, payload, limited), expired]);\n    } finally {\n      clearTimeout(timer);\n      this._memoryRequestsActive--;\n    }\n  }\n\n",
    "  async _memoryRequest(action, payload = {}, signal = null) {\n    this._memoryRequestsActive++;\n    try { return await this._trackedMemoryRequest(action, payload, signal); }\n    finally { this._memoryRequestsActive--; }\n  }\n\n"],
];
export function beforeMaintenanceDrain(source) {
  return reversals.reduce((text, [added, previous]) => text.replace(added, () => previous), source);
}
