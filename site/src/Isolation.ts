import { Effect } from "effect"

/** Whether this load is the reload that `isolate` asked for. */
export const isolating = () => sessionStorage.getItem("isolating") !== null

/**
 * Registers the service worker and makes sure it serves this page with the isolation headers. The first visit loads
 * without them, so the page reloads once.
 */
export const isolate = Effect.gen(function*() {
  yield* Effect.promise(() => navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }))
  yield* Effect.promise(() => navigator.serviceWorker.ready)
  if (crossOriginIsolated && navigator.serviceWorker.controller) return
  if (isolating()) {
    return yield* Effect.die(new Error("This browser did not enable shared memory. Try a current desktop Chrome or Edge."))
  }
  sessionStorage.setItem("isolating", "1")
  location.reload()
  return yield* Effect.never
}).pipe(Effect.tap(() => Effect.sync(() => sessionStorage.removeItem("isolating"))))
