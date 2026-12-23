import { Effect, Layer, Schema } from "effect"
import { Command, Component, Mount, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { FitAddon } from "@xterm/addon-fit"
import { Terminal } from "@xterm/xterm"
import { VmSession } from "./VmSession.ts"

const Status = UiSchema.TaggedEnum({ Starting: {}, Ready: { seconds: Schema.Number }, Failed: { reason: Schema.String } })

const AppMessage = UiSchema.TaggedEnum({
  SucceededStartVm: { seconds: Schema.Number },
  FailedStartVm: { reason: Schema.String },
  ClickedCommand: { command: Schema.String },
  CompletedRunCommand: { output: Schema.String }
})

class StartVm extends Command.Service<StartVm>()("try-golem/StartVm", { success: AppMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const session = yield* VmSession
    return () =>
      session.vm.pipe(Effect.match({
        onSuccess: () => AppMessage.SucceededStartVm({ seconds: performance.now() / 1000 }),
        onFailure: ({ cause }) => AppMessage.FailedStartVm({ reason: String(cause) })
      }))
  }))
}

class RunCommand extends Command.Service<RunCommand>()("try-golem/RunCommand", {
  args: { command: Schema.String },
  success: AppMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const session = yield* VmSession
    return ({ command }) =>
      session.vm.pipe(
        Effect.flatMap((vm) => vm.run(command)),
        Effect.match({
          onSuccess: ({ stdout, stderr }) => AppMessage.CompletedRunCommand({ output: stdout + stderr }),
          onFailure: ({ cause }) => AppMessage.CompletedRunCommand({ output: String(cause) })
        })
      )
  }))
}

/** Shows the VM's open REPL. */
const AttachRepl = Mount.make("AttachRepl", {}, (node: HTMLElement) =>
  Effect.gen(function*() {
    const { repl } = yield* Effect.flatMap(VmSession, (session) => Effect.orDie(session.vm))
    const terminal = yield* Effect.acquireRelease(
      Effect.sync(() => new Terminal({ convertEol: false, fontSize: 13, cursorBlink: true })),
      (terminal) => Effect.sync(() => terminal.dispose())
    )
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(node)
    fit.fit()
    terminal.onResize(({ cols, rows }) => repl.resize(cols, rows))
    terminal.onData((data) => void repl.write(data))
    repl.resize(terminal.cols, terminal.rows)
    yield* Effect.forkScoped(Effect.promise(() => repl.output.pipeTo(new WritableStream({ write: (bytes) => terminal.write(bytes) }))))
    yield* Effect.promise(() => repl.write("\r"))
    return Component.noop
  })
)

const commands = [
  ["Call the agent", `golem agent invoke 'CounterAgent("web")' increment`],
  ["List agents", "golem agent list"],
  ["Read the oplog", `golem agent oplog 'CounterAgent("web")'`]
] as const

// oxlint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "")

const AppNoDeps = Html.component({
  name: "App",
  model: Schema.Struct({ status: Status, output: Schema.String }),
  message: AppMessage
}).make({
  init: ($) => $.set({ status: Status.Starting(), output: "" }).run(StartVm.make()),
  update: {
    SucceededStartVm: ($, { seconds }) => $.evolve({ status: Status.Ready({ seconds }) }),
    FailedStartVm: ($, { reason }) => $.evolve({ status: Status.Failed({ reason }) }),
    ClickedCommand: ($, { command }) => $.evolve({ output: `$ ${command}\n` }).run(RunCommand.make({ command })),
    CompletedRunCommand: ($, { output }) => $.evolve({ output: (shown) => shown + plain(output) })
  },
  view: (h, model) =>
    h.main(
      h.header(
        h.h1("Try Golem"),
        h.p.attr("role", "status").children(Status.match(model.status, {
          Starting: () => "Starting Golem in your browser…",
          Ready: ({ seconds }) => `Golem is running in this tab. It was ready ${seconds.toFixed(1)} s after the page opened.`,
          Failed: ({ reason }) => `Golem did not start. ${reason}`
        }))
      ),
      model.status._tag === "Ready"
        ? h.div.class("panels").children(
          h.section(h.h2("A web page served by Golem"), h.iframe.attr("title", "Deployed web page").attr("src", "./http/counter.localhost/app/")),
          h.section(
            h.h2("Commands"),
            h.p(commands.map(([label, command]) =>
              h.button.key(label).disabled(h.isRunning(RunCommand)).on("click", AppMessage.ClickedCommand({ command })).children(label)
            )),
            h.pre(model.output)
          ),
          h.section.class("wide").children(h.h2("REPL"), h.div.class("terminal").onMount(AttachRepl())),
          h.section.class("wide").attr("id", "for-agents").children(
            h.h2("For agents"),
            h.p("You can ask your own coding agent to try Golem in this page. It needs a browser tool that can run JavaScript in a tab."),
            h.p("The page has a JavaScript API for this. ", h.code("tryGolem.help"), " describes it, and ", h.a.attr("href", "./llms.txt").children("llms.txt"), " has the same text.")
          )
        )
        : null
    )
})

export const App = AppNoDeps.pipe(Component.provide(Layer.mergeAll(StartVm.layer, RunCommand.layer).pipe(Layer.provideMerge(VmSession.layer))))
