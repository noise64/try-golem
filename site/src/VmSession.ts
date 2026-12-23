import { Context, Deferred, Effect, Layer, SubscriptionRef } from "effect"
import { AgentApiLive } from "./AgentApi.ts"
import { continues, isolate, remember } from "./Isolation.ts"
import { Status } from "./Progress.ts"
import { RelayLive } from "./Relay.ts"
import { Vm, type VmError } from "./Vm.ts"

/** The page's one VM. `start` starts it once, and it runs for as long as the page. */
export class VmSession extends Context.Service<VmSession, {
  readonly status: SubscriptionRef.SubscriptionRef<Status>
  readonly start: Effect.Effect<void>
  /** Waits for the running VM, without starting it. */
  readonly vm: Effect.Effect<Vm["Service"], VmError>
}>()("try-golem/VmSession") {
  static readonly layer = Layer.effect(
    VmSession,
    Effect.gen(function*() {
      const scope = yield* Effect.scope
      const services = yield* Effect.context<never>()
      const status = yield* SubscriptionRef.make<Status>(Status.Idle())
      const vm = yield* Deferred.make<Vm["Service"], VmError>()
      const set = (next: Status) => SubscriptionRef.set(status, next)
      const failed = (cause: unknown) => set(Status.Failed({ reason: cause instanceof Error ? cause.message : String(cause) }))
      // At once, not at the start: it may reload the page.
      const isolated = yield* Effect.cached(isolate)
      yield* isolated.pipe(Effect.catch(failed), Effect.forkScoped)

      const start = yield* Effect.cached(Effect.gen(function*() {
        yield* set(Status.Starting({ progress: { step: "download", loaded: 0, total: 0, kept: false } }))
        remember()
        yield* isolated
        const started = performance.now()
        const report = (progress: Parameters<Parameters<typeof Vm.layer>[0]>[0]) =>
          Effect.runForkWith(services)(set(Status.Starting({ progress })))
        const running = yield* Layer.buildWithScope(RelayLive.pipe(Layer.provideMerge(Vm.layer(report))), scope)
        yield* Deferred.succeed(vm, Context.get(running, Vm))
        yield* set(Status.Ready({ seconds: (performance.now() - started) / 1000 }))
      }).pipe(
        Effect.catch((error) => failed("cause" in error ? error.cause : error)),
        Effect.catchDefect(failed)
      ))
      const session = VmSession.of({ status, start, vm: Deferred.await(vm) })
      yield* Layer.buildWithScope(AgentApiLive.pipe(Layer.provide(Layer.succeed(VmSession, session))), scope)
      if (continues) yield* Effect.forkScoped(start)
      return session
    })
  )
}
