import { Context, Effect, Layer } from "effect"
import { VmError } from "./Vm.ts"
import { VmSession } from "./VmSession.ts"

/** The token that every local Golem server accepts: LOCAL_WELL_KNOWN_TOKEN in golemcloud/golem. */
const authorization = "Bearer 5c832d93-ff85-4a8f-9803-513950fdfdb1"

export interface Component {
  readonly id: string
  readonly environmentId: string
  readonly revision: number
  /** Identifies the revision's code. */
  readonly wasmHash: string
}

/** The REST API of the Golem server in the VM. */
export class GolemApi extends Context.Service<GolemApi, {
  get<A>(path: string): Effect.Effect<A, VmError>
  /** The current revision of each component of the demo app. */
  readonly components: Effect.Effect<ReadonlyArray<Component>, VmError>
}>()("try-golem/GolemApi") {
  static readonly layer = Layer.effect(GolemApi, Effect.gen(function*() {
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
      get<{ values: ReadonlyArray<{ application: { name: string }; environment: { id: string } }> }>("me/visible-environments").pipe(
        Effect.map(({ values }) => values.find(({ application }) => application.name === "counter")!.environment.id)
      )
    )
    const components = environment.pipe(
      Effect.flatMap((id) => get<{ values: ReadonlyArray<Component> }>(`envs/${id}/components`)),
      Effect.map(({ values }) => values)
    )
    return GolemApi.of({ get, components })
  }))
}
