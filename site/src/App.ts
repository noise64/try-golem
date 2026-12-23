import { Effect, Layer, Schema, Stream, SubscriptionRef } from "effect"
import { Command, Component, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { AgentApiLive } from "./AgentApi.ts"
import { ListAgents } from "./Agents.ts"
import { bootView } from "./Boot.ts"
import { ReuseCompiledCode } from "./CompiledCode.ts"
import { ListFiles, ReadFile, SaveFile } from "./Files.ts"
import { GolemApi } from "./GolemApi.ts"
import { landingView } from "./Landing.ts"
import { OpenOplog } from "./Oplog.ts"
import { Status } from "./Progress.ts"
import { TypeLine } from "./Terminals.ts"
import { VmSession } from "./VmSession.ts"
import { Workbench } from "./Workbench.ts"

const AppMessage = UiSchema.TaggedEnum({
  ClickedStart: {},
  ChangedStatus: { status: Status }
})

class StartVm extends Command.Service<StartVm>()("try-golem/StartVm", {}) {
  static readonly layer = this.toLayer(Effect.map(VmSession, (session) => () => Effect.as(session.start, Component.noop)))
}

/** Follows the VM from the landing page through its start to the workbench. `tryGolem.start()` moves the page along too. */
const AppNoDeps = Html.component({
  name: "App",
  model: Schema.Struct({ status: Status }),
  message: AppMessage
}).make({
  init: () => ({ status: Status.Idle() }),
  update: {
    ClickedStart: ($) => $.set($.model).run(StartVm.make()),
    ChangedStatus: ($, { status }) => {
      const next = $.evolve({ status })
      return status._tag === $.model.status._tag ? next : next.viewTransition([status._tag.toLowerCase()])
    }
  },
  subscriptions: () => [
    Subscription.make("status", Stream.unwrap(Effect.map(VmSession, (session) => SubscriptionRef.changes(session.status))).pipe(
      Stream.map((status) => AppMessage.ChangedStatus({ status }))
    ))
  ],
  view: (h, { status }) =>
    Status.match(status, {
      Idle: () => landingView(h, { start: AppMessage.ClickedStart() }),
      Failed: ({ reason }) => landingView(h, { start: AppMessage.ClickedStart(), failure: reason }),
      Starting: ({ progress }) => bootView(h, progress),
      Ready: ({ seconds }) => Workbench(h, { props: { seconds } })
    })
})

export const App = AppNoDeps.pipe(
  Component.provide(Layer.mergeAll(StartVm.layer, TypeLine.layer, ListAgents.layer, OpenOplog.layer, ListFiles.layer, ReadFile.layer, SaveFile.layer, ReuseCompiledCode.layer, AgentApiLive).pipe(
    Layer.provide(GolemApi.layer),
    Layer.provideMerge(VmSession.layer)
  ))
)
