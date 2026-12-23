import { Effect, Layer, Schema } from "effect"
import { Command, Component, Mount, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { FitAddon } from "@xterm/addon-fit"
import { Terminal } from "@xterm/xterm"
import guardian from "./guardian.webp"
import logo from "./golem.svg"
import { isolating } from "./Isolation.ts"
import { VmSession } from "./VmSession.ts"

const Status = UiSchema.TaggedEnum({ Idle: {}, Starting: {}, Ready: { seconds: Schema.Number }, Failed: { reason: Schema.String } })

const AppMessage = UiSchema.TaggedEnum({
  ClickedStart: {},
  SucceededStartVm: { seconds: Schema.Number },
  FailedStartVm: { reason: Schema.String },
  ClickedCommand: { command: Schema.String },
  CompletedRunCommand: { output: Schema.String }
})

class StartVm extends Command.Service<StartVm>()("try-golem/StartVm", { success: AppMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const session = yield* VmSession
    return () =>
      Effect.suspend(() => {
        const started = performance.now()
        return session.vm.pipe(Effect.match({
          onSuccess: () => AppMessage.SucceededStartVm({ seconds: (performance.now() - started) / 1000 }),
          onFailure: ({ cause }) => AppMessage.FailedStartVm({ reason: String(cause) })
        }))
      })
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
      Effect.sync(() => new Terminal({
        convertEol: false,
        fontSize: 13,
        cursorBlink: true,
        theme: { background: "#201f1c", foreground: "#faf9f3", cursor: "#ff6428", selectionBackground: "#6b675d" }
      })),
      (terminal) => Effect.sync(() => terminal.dispose())
    )
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(node)
    fit.fit()
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const observer = new ResizeObserver(() => fit.fit())
        observer.observe(node)
        return observer
      }),
      (observer) => Effect.sync(() => observer.disconnect())
    )
    terminal.onResize(({ cols, rows }) => repl.resize(cols, rows))
    terminal.onData((data) => void repl.write(data))
    repl.resize(terminal.cols, terminal.rows)
    yield* Effect.forkScoped(Effect.promise(() => repl.output.pipeTo(new WritableStream({ write: (bytes) => terminal.write(bytes) }))))
    yield* Effect.promise(() => repl.write("\r"))
    return Component.noop
  })
)

const golem = "https://golem.cloud/"
const links = [
  ["golem.cloud", golem],
  ["Docs", "https://learn.golem.cloud"],
  ["GitHub", "https://github.com/golemcloud/golem"]
] as const

const commands = [
  ["Call the agent", `golem agent invoke 'CounterAgent("web")' increment`],
  ["List agents", "golem agent list"],
  ["Read the oplog", `golem agent oplog 'CounterAgent("web")'`]
] as const

/** A phone waits for a tap: starting downloads the saved VM, which may use mobile data and more memory than the phone has. */
const waitsForTap = matchMedia("(pointer: coarse)").matches && !isolating()

const agentPrompt = `Open ${new URL(".", location.href)} in a browser tab and keep it open. In that tab, run "await tryGolem.ready" ` +
  `(a first visit reloads the page once, so try again after a few seconds if that fails), ` +
  `read "tryGolem.help", and use it to show me what Golem does with the counter agent.`

// oxlint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "")

const AppNoDeps = Html.component({
  name: "App",
  model: Schema.Struct({ status: Status, output: Schema.String }),
  message: AppMessage
}).make({
  init: ($) =>
    waitsForTap
      ? $.set({ status: Status.Idle(), output: "" })
      : $.set({ status: Status.Starting(), output: "" }).run(StartVm.make()),
  update: {
    ClickedStart: ($) => $.evolve({ status: Status.Starting() }).run(StartVm.make()),
    SucceededStartVm: ($, { seconds }) => $.evolve({ status: Status.Ready({ seconds }) }),
    FailedStartVm: ($, { reason }) => $.evolve({ status: Status.Failed({ reason }) }),
    ClickedCommand: ($, { command }) => $.evolve({ output: `$ ${command}\n` }).run(RunCommand.make({ command })),
    CompletedRunCommand: ($, { output }) => $.evolve({ output: (shown) => shown + plain(output) })
  },
  view: (h, model) => {
    const kicker = (label: string) => h.p.class("kicker").children(label)
    const arrow = (sign: string) => h.span.attr("aria-hidden", "true").children(sign)
    return h.div(
      h.header(
        h.div.class("frame bar").children(
          h.a.class("brand").attr("href", golem).children(h.img.attr("src", logo).attr("alt", "Golem").attr("width", "140")),
          h.nav.attr("aria-label", "Main").children(links.map(([label, href]) => h.a.key(label).attr("href", href).children(label, arrow(" ↗")))),
          h.a.class("button small").attr("href", `${golem}#start`).children("Start building", arrow("→"))
        )
      ),
      h.main(
        h.section.class("frame hero").children(
          h.div(
            kicker("Golem in your browser"),
            h.h1("Try Golem ", h.em("in this tab.")),
            h.p.class("lead").children("A real Golem server runs in a small Linux machine inside this page. Call an agent, read its history, and reload to start over."),
            h.p.class(`status ${model.status._tag.toLowerCase()}`).attr("role", "status").children(Status.match(model.status, {
              Idle: () => "Starting downloads over 200 MB and needs about 3 GB of memory, so some phones cannot run it.",
              Starting: () => "Starting Golem. The first visit downloads over 200 MB.",
              Ready: ({ seconds }) => `Golem 1.6.5 is running. It started in ${seconds.toFixed(1)} s.`,
              Failed: ({ reason }) => `Golem did not start. ${reason}`
            })),
            model.status._tag === "Idle"
              ? h.button.class("button orange").on("click", AppMessage.ClickedStart()).children("Start Golem", arrow("→"))
              : null
          ),
          h.img.class("guardian").attr("src", guardian).attr("alt", "The Golem mascot holds a floating orange cube above the mountains.")
        ),
        model.status._tag === "Ready"
          ? h.div.class("frame split").children(
            h.section(
              kicker("HTTP deployment"),
              h.h2("A page served by Golem"),
              h.p("Golem hosts this page and the API behind its buttons."),
              h.iframe.attr("title", "Deployed web page").attr("src", "./http/counter.localhost/app/")
            ),
            h.section(
              kicker("Command line"),
              h.h2("The same agent, from the CLI"),
              h.p("Each button runs the golem command it prints."),
              h.div.children(
                h.div.class("buttons").children(commands.map(([label, command]) =>
                  h.button.key(label).class("button outline small").disabled(h.isRunning(RunCommand)).on("click", AppMessage.ClickedCommand({ command })).children(label)
                )),
                h.pre.attr("tabindex", "0").attr("aria-label", "Command output").children(model.output)
              )
            )
          )
          : null,
        model.status._tag === "Ready"
          ? h.section.class("frame pad").children(
            kicker("REPL"),
            h.h2("Call it from TypeScript"),
            h.p("Type ", h.code(`await (await CounterAgent.get("web")).add(5)`), " and press Enter."),
            h.div.class("repl").onMount(AttachRepl())
          )
          : null,
        h.section.class("frame pad").attr("id", "for-agents").children(
          kicker("For coding agents"),
          h.h2("Let your agent try it"),
          h.p("Give this prompt to an agent whose browser tool can run JavaScript in a tab:"),
          h.blockquote(agentPrompt),
          h.p("Agents: this page has a JavaScript API. Run ", h.code("await tryGolem.ready"), ", then read ", h.code("tryGolem.help"), ". The same text is in ", h.a.attr("href", "./llms.txt").children("llms.txt"), ".")
        )
      ),
      h.footer(
        h.div.class("frame bar").children(
          h.a.class("brand").attr("href", golem).children(h.img.attr("src", logo).attr("alt", "Golem").attr("width", "104")),
          links.map(([label, href]) => h.a.key(label).attr("href", href).children(label, arrow(" ↗")))
        ),
        h.p.class("frame notice").children(
          "The machine in this page is ", h.a.attr("href", "https://github.com/pithings/unkernel").children("unkernel"), ", which includes the Linux kernel. ",
          h.a.attr("href", "./licenses/unkernel.txt").children("Licenses and sources")
        )
      )
    )
  }
})

export const App = AppNoDeps.pipe(Component.provide(Layer.mergeAll(StartVm.layer, RunCommand.layer).pipe(Layer.provideMerge(VmSession.layer))))
