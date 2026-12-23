import { Effect, Schema } from "effect"
import { Command, Component, Query } from "effect/ui"
import { GolemApi } from "./GolemApi.ts"
import { VmError } from "./Vm.ts"

export const Agent = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  pending: Schema.Number,
  oplogEntries: Schema.Number
})
export type Agent = typeof Agent.Type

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
    const api = yield* GolemApi
    // A deploy can add a component, so the list is not kept for long.
    const components = yield* Effect.cachedWithTTL(
      api.components,
      "30 seconds"
    )
    return () =>
      components.pipe(
        Effect.flatMap((components) => Effect.forEach(components, ({ id }) => api.get<Workers>(`components/${id}/workers?count=100&precise=true`))),
        Effect.map((pages) =>
          pages.flatMap(({ workers }) => workers)
            .map(({ agentId, status, pendingInvocationCount, lastOplogIndex }) => ({ id: agentId.agentId, status, pending: pendingInvocationCount, oplogEntries: lastOplogIndex }))
            .sort((a, b) => a.id.localeCompare(b.id))
        )
      )
  }))
}

export const RefreshAgents = Command.make("RefreshAgents", {}, () => ListAgents.invalidate().pipe(Effect.as(Component.noop)))
