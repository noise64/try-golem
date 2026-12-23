import { Effect } from "effect"
import { Command, Component } from "effect/ui"
import { GolemApi } from "./GolemApi.ts"
import { VmSession } from "./VmSession.ts"

/** The names that Golem's local file storage gives to the directories of its compiled code. */
const directory = (name: string | number) => `d-${[...String(name)].map((c) => c.charCodeAt(0).toString(16)).join("")}`

/**
 * Golem 1.6.5 compiles a component again for each revision, which takes minutes in a browser, even when only the app's web
 * files changed. This gives a new revision the compiled code of an earlier one whose code has the same hash.
 */
export const reuseCompiledCode = Effect.gen(function*() {
  const session = yield* VmSession
  const api = yield* GolemApi
  const vm = yield* session.vm
  for (const { id, environmentId, revision, wasmHash } of yield* api.components) {
    for (let earlier = revision - 1; earlier >= 0; earlier--) {
      const { wasmHash: hash } = yield* api.get<{ wasmHash: string }>(`components/${id}/revisions/${earlier}`)
      if (hash !== wasmHash) continue
      const [from, to] = [directory(earlier), directory(revision)]
      yield* vm.run(`cd /opt/try-golem/data/blobs/compilation_cache/${environmentId}/${directory(id)} && [ -d ${from} ] && [ ! -e ${to} ] && cp -r ${from} new && mv new ${to}`)
      break
    }
  }
}).pipe(
  // Without it, Golem compiles the code itself.
  Effect.catch(({ cause }) => Effect.sync(() => console.warn("The compiled code was not reused.", cause)))
)

export class ReuseCompiledCode extends Command.Service<ReuseCompiledCode>()("try-golem/ReuseCompiledCode", {}) {
  static readonly layer = this.toLayer(Effect.map(Effect.context<VmSession | GolemApi>(), (context) => () =>
    reuseCompiledCode.pipe(Effect.provideContext(context), Effect.as(Component.noop))))
}
