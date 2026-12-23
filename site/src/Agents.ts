import { Effect, Schema } from "effect"
import { Command, Component, Query } from "effect/ui"
import { VmError } from "./Vm.ts"
import { VmSession } from "./VmSession.ts"

export const Agent = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  pending: Schema.Number,
  oplogEntries: Schema.Number
})
export type Agent = typeof Agent.Type

/** The token that every local Golem server accepts: LOCAL_WELL_KNOWN_TOKEN in golemcloud/golem. */
const authorization = "Bearer 5c832d93-ff85-4a8f-9803-513950fdfdb1"

interface Page<A> { readonly values: ReadonlyArray<A> }
interface Workers {
  readonly workers: ReadonlyArray<{
    readonly agentId: { readonly agentId: string }
    readonly status: string
    readonly pendingInvocationCount: number
    readonly lastOplogIndex: number
  }>
}

/** The agents of the deployed app, from the Golem server's REST API, which is much faster than a CLI call. */
export class ListAgents extends Query.Service<ListAgents>()("try-golem/ListAgents", {
  success: Schema.Array(Agent),
  error: VmError,
  staleTime: "1 second",
  refetchInterval: "3 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const session = yield* VmSession
    const get = <A>(path: string) =>
      session.vm.pipe(
        Effect.flatMap((vm) => vm.request(`http://localhost:9881/v1/${path}`, { headers: { authorization } })),
        Effect.flatMap((response) => Effect.tryPromise({
          try: async () => {
            if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
            return await response.json() as A
          },
          catch: (cause) => new VmError({ cause })
        }))
      )
    const environment = yield* Effect.cached(
      get<Page<{ application: { name: string }; environment: { id: string } }>>("me/visible-environments").pipe(
        Effect.map(({ values }) => values.find(({ application }) => application.name === "counter")!.environment.id)
      )
    )
    // A deploy can add a component, so the list is not kept for long.
    const components = yield* Effect.cachedWithTTL(
      environment.pipe(Effect.flatMap((id) => get<Page<{ id: string }>>(`envs/${id}/components`))),
      "30 seconds"
    )
    return () =>
      components.pipe(
        Effect.flatMap(({ values }) => Effect.forEach(values, ({ id }) => get<Workers>(`components/${id}/workers?count=100&precise=true`))),
        Effect.map((pages) =>
          pages.flatMap(({ workers }) => workers)
            .map(({ agentId, status, pendingInvocationCount, lastOplogIndex }) => ({ id: agentId.agentId, status, pending: pendingInvocationCount, oplogEntries: lastOplogIndex }))
            .sort((a, b) => a.id.localeCompare(b.id))
        )
      )
  }))
}

export const RefreshAgents = Command.make("RefreshAgents", {}, () => ListAgents.invalidate().pipe(Effect.as(Component.noop)))
