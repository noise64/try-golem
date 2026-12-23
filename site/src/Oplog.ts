import { Effect, Schema } from "effect"
import { Command, Component, Mount, UiSchema } from "effect/ui"
import type { Pty } from "unkernel"
import { VmSession } from "./VmSession.ts"

/** The messages that a component which runs OpenOplog adds to its own. */
export const oplogMessages = {
  OpenedOplog: { agent: Schema.String, src: Schema.String },
  FailedOpenOplog: { agent: Schema.String, reason: Schema.String }
}
const OplogMessage = UiSchema.TaggedEnum(oplogMessages)

/** Starts Golem's own oplog viewer for one agent inside the VM. It stops the one before, so only one uses memory. */
export class OpenOplog extends Command.Service<OpenOplog>()("try-golem/OpenOplog", {
  args: { agent: Schema.String },
  success: OplogMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const session = yield* VmSession
    let viewer: Pty | undefined
    // The port is part of the viewer's URL, so each agent gets a new one.
    let port = 7100
    return ({ agent }) =>
      Effect.gen(function*() {
        const vm = yield* session.vm
        viewer?.kill("SIGTERM")
        const url = `http://localhost:${++port}/`
        const src = `./port/${port}/`
        const started = viewer = yield* vm.spawn("golem", ["agent", "oplog", agent, "--serve", "--no-open", "--port", String(port)], { NO_COLOR: "1" })
        let output = ""
        const decoder = new TextDecoder()
        void started.output.pipeTo(new WritableStream({ write: (bytes) => void (output += decoder.decode(bytes, { stream: true })) })).catch(() => {})
        while (started.exitCode === null) {
          if (yield* vm.request(url).pipe(Effect.match({ onSuccess: ({ ok }) => ok, onFailure: () => false }))) {
            return OplogMessage.OpenedOplog({ agent, src })
          }
          yield* Effect.sleep("150 millis")
        }
        return OplogMessage.FailedOpenOplog({ agent, reason: output.trim() || `The viewer ended with exit code ${started.exitCode}.` })
      }).pipe(Effect.catch(({ cause }) => Effect.succeed(OplogMessage.FailedOpenOplog({ agent, reason: String(cause) }))))
  }))
}

/** golem.cloud's colors for the viewer's own light and dark themes. A narrow viewer leaves out what the pane shows, and its filters. */
const colors = `
[data-theme] { --mono: ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace; --sans: "Helvetica Neue", Helvetica, Arial, sans-serif; }
[data-theme="light"] { --bg: #faf9f4; --bg2: #fffefa; --bg3: #f1efe7; --bg4: #eceae1; --fg: #211f19; --fg2: #595851; --fg3: #69675f; --line: #dcdad1; --accent: #ba3e0d; --accent2: #ba3e0d; --sel: rgba(255,100,40,.12); }
[data-theme="dark"] { --bg: #201f1c; --bg2: #2a2925; --bg3: #393832; --bg4: #46443f; --fg: #faf9f3; --fg2: #c2c1b9; --fg3: #918e84; --line: #46443f; --accent: #fcaf81; --accent2: #fcaf81; --sel: rgba(255,100,40,.2); }
@media (max-width: 899px) { header h1, header .tools, #toolbar { display: none; } }
@media (max-width: 599px) { .row { grid-template-columns: 44px max-content 1fr; } .row .time, .row .right { display: none; } }
`

/** Before the viewer loads: its light theme matches the page. The visitor can switch it in the viewer. */
if (localStorage.getItem("golem-oplog-theme") === null) localStorage.setItem("golem-oplog-theme", "light")

/** Makes the viewer match the page, follow new entries, and leave out its sidebar where that would not fit. */
export const AdaptViewer = Mount.make("AdaptViewer", {}, (frame: HTMLIFrameElement) =>
  Effect.promise((signal) =>
    new Promise<typeof Component.noop>((resolve) => {
      frame.addEventListener("load", () => {
        const page = frame.contentDocument
        if (!page?.getElementById("livebar")) return
        const style = page.createElement("style")
        style.textContent = colors
        page.head.append(style)
        if (frame.clientWidth < 900) page.getElementById("btn-sidebar")?.click()
        const waiting = setInterval(() => {
          // The viewer turns "more" on or off when its first entries are there.
          const follow = page.querySelector<HTMLInputElement>("#livebar input[type=checkbox]")
          if (!follow || page.querySelector("#livebar .busy") || !page.querySelector("#rows .node")) return
          clearInterval(waiting)
          if (!follow.checked) follow.click()
          resolve(Component.noop)
        }, 100)
        signal.addEventListener("abort", () => clearInterval(waiting))
      }, { signal })
    })
  ))
