import { Effect } from "effect"

const reloaded = "try-golem:isolating", wanted = "try-golem:start"

/** Whether the visitor started Golem before the reload that `isolate` asked for. */
export const continues = sessionStorage.getItem(wanted) !== null

/** Makes a start that the reload interrupts go on after it. */
export const remember = () => {
  if (!crossOriginIsolated) sessionStorage.setItem(wanted, "1")
}

/**
 * Registers the service worker and makes sure it serves this page with the isolation headers. The first visit loads
 * without them, so the page reloads once.
 */
export const isolate = Effect.gen(function*() {
  if (!("serviceWorker" in navigator)) return yield* Effect.fail(new Error("This browser has no service workers, which the page needs. A private window may disable them."))
  yield* Effect.tryPromise({
    try: () => navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).then(() => navigator.serviceWorker.ready),
    catch: (cause) => cause as Error
  })
  const again = sessionStorage.getItem(reloaded) !== null
  if (crossOriginIsolated && navigator.serviceWorker.controller) {
    sessionStorage.removeItem(reloaded)
    sessionStorage.removeItem(wanted)
    return
  }
  if (again) {
    sessionStorage.removeItem(reloaded)
    sessionStorage.removeItem(wanted)
    return yield* Effect.fail(new Error("This browser did not enable shared memory. Try a current desktop Chrome or Edge."))
  }
  sessionStorage.setItem(reloaded, "1")
  location.reload()
  return yield* Effect.never
})
