import { Context, Effect, Layer } from "effect"
import { isolate } from "./Isolation.ts"
import { AgentApiLive } from "./AgentApi.ts"
import { RelayLive } from "./Relay.ts"
import { Vm, type VmError } from "./Vm.ts"

/** The page's one VM. The first use starts it, and it runs for as long as the page. */
export class VmSession extends Context.Service<VmSession, {
  readonly vm: Effect.Effect<Vm["Service"], VmError>
}>()("try-golem/VmSession") {
  static readonly layer = Layer.effect(
    VmSession,
    Effect.gen(function*() {
      const scope = yield* Effect.scope
      const start = isolate.pipe(
        Effect.andThen(Layer.buildWithScope(Layer.mergeAll(RelayLive, AgentApiLive).pipe(Layer.provideMerge(Vm.layer)), scope)),
        Effect.map(Context.get(Vm))
      )
      return VmSession.of({ vm: yield* Effect.cached(start) })
    })
  )
}
