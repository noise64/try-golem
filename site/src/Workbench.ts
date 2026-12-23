import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { UiSchema, Mount } from "effect/ui"
import { Html } from "effect/ui/html"
import { ListAgents, RefreshAgents, type Agent } from "./Agents.ts"
import { dividers, ResizeParts } from "./Dividers.ts"
import { AdaptViewer, OpenOplog, oplogMessages } from "./Oplog.ts"
import { agentPrompt, Arrow, Brand, Links } from "./Shared.ts"
import { AttachRepl, AttachShell, Console, TypeLine } from "./Terminals.ts"

/** What a narrow screen shows. A wide one shows everything at once. */
const Pane = Schema.Literals(["agents", "app", "oplog", "console"])
type Pane = typeof Pane.Type
const panes: ReadonlyArray<[Pane, string]> = [["agents", "Agents"], ["app", "Web page"], ["oplog", "Oplog"], ["console", "Console"]]
const consoles: ReadonlyArray<[Console, string]> = [["shell", "Shell"], ["repl", "TypeScript REPL"]]

const Oplog = UiSchema.TaggedEnum({
  Closed: {},
  Opening: { agent: Schema.String },
  Open: { agent: Schema.String, src: Schema.String },
  Failed: { agent: Schema.String, reason: Schema.String }
})

const WorkbenchMessage = UiSchema.TaggedEnum({
  ClickedPane: { pane: Pane },
  ClickedConsole: { console: Console },
  ClickedAgent: { id: Schema.String },
  ClickedLine: { console: Console, line: Schema.String },
  ClickedRefresh: {},
  ClickedReloadPage: {},
  ChangedShell: { busy: Schema.Boolean },
  ...oplogMessages
})

const firstAgent = `CounterAgent("web")`
const pagePath = "./http/counter.localhost/app/"

const guide: ReadonlyArray<{ title: string; text: string; line?: string; console?: Console }> = [
  { title: "Press Increment on the page", text: "Golem serves the page and runs its counter agent. Its oplog grows with each press." },
  { title: "Call the same agent", text: "From the command line:", console: "shell", line: `golem agent invoke 'CounterAgent("web")' increment` },
  { title: "Call it from TypeScript", text: "With a typed client:", console: "repl", line: `await (await CounterAgent.get("web")).add(5)` },
  { title: "Crash it", text: "Then read its value. It is still there.", console: "shell", line: `golem agent simulate-crash 'CounterAgent("web")' && golem agent invoke 'CounterAgent("web")' value` },
  { title: "Make another agent", text: "The first call creates it.", console: "shell", line: `golem agent invoke 'CounterAgent("mine")' increment` },
  { title: "Read the code", text: "The whole counter is one file.", console: "shell", line: `cat src/counter-agent.ts` }
]

export const Workbench = Html.component({
  name: "Workbench",
  props: Schema.Struct({ seconds: Schema.Number }),
  model: Schema.Struct({
    pane: Pane,
    // The last of these two that was shown: a medium screen has room for one beside the agents and the console.
    main: Schema.Literals(["app", "oplog"]),
    console: Console,
    shellBusy: Schema.Boolean,
    oplog: Oplog,
    pageLoads: Schema.Number
  }),
  message: WorkbenchMessage,
  queries: { agents: { query: ListAgents, args: () => ({}) } }
}).make({
  init: ($) => {
    const model = { pane: "app", main: "app", console: "shell", shellBusy: false, pageLoads: 0 } as const
    // Only a wide screen shows the oplog from the start.
    return matchMedia("(min-width: 1240px)").matches
      ? $.set({ ...model, oplog: Oplog.Opening({ agent: firstAgent }) }).run(OpenOplog.make({ agent: firstAgent }))
      : $.set({ ...model, oplog: Oplog.Closed() })
  },
  update: {
    ClickedPane: ($, { pane }) => {
      const shown = $.evolve({ pane, main: (main) => pane === "app" || pane === "oplog" ? pane : main })
      return pane === "oplog" && $.model.oplog._tag === "Closed"
        ? shown.evolve({ oplog: Oplog.Opening({ agent: firstAgent }) }).run(OpenOplog.make({ agent: firstAgent }))
        : shown
    },
    ClickedConsole: ($, { console }) => $.evolve({ console }),
    ClickedAgent: ($, { id }) => {
      const shown = $.evolve({ pane: "oplog", main: "oplog" })
      const { oplog } = $.model
      return (oplog._tag === "Open" || oplog._tag === "Opening") && oplog.agent === id
        ? shown
        : shown.evolve({ oplog: Oplog.Opening({ agent: id }) }).run(OpenOplog.make({ agent: id }))
    },
    ClickedLine: ($, { console, line }) => $.evolve({ pane: "console", console }).run(TypeLine.make({ console, line })),
    ClickedRefresh: ($) => $.set($.model).run(RefreshAgents.make()),
    ClickedReloadPage: ($) => $.evolve({ pageLoads: (n) => n + 1 }),
    // A command may have changed the agents.
    ChangedShell: ($, { busy }) => busy ? $.evolve({ shellBusy: true }) : $.evolve({ shellBusy: false }).run(RefreshAgents.make()),
    // A result for an agent that is no longer the chosen one is late.
    OpenedOplog: ($, { agent, src }) =>
      $.model.oplog._tag === "Opening" && $.model.oplog.agent === agent ? $.evolve({ oplog: Oplog.Open({ agent, src }) }) : $.model,
    FailedOpenOplog: ($, { agent, reason }) =>
      $.model.oplog._tag === "Opening" && $.model.oplog.agent === agent ? $.evolve({ oplog: Oplog.Failed({ agent, reason }) }) : $.model
  },
  view: (h, model) => {
    const Working = (label: string) => h.p.class("working").attr("role", "status").children(h.span.class("dots").attr("aria-hidden", "true").children(h.i(), h.i(), h.i()), label)
    const PaneTabs = (label: string, shown: ReadonlyArray<[Pane, string]>, current: Pane) =>
      h.nav.attr("aria-label", label).children(shown.map(([pane, name]) =>
        h.button.key(pane).attr("aria-current", pane === current ? "true" : undefined).on("click", WorkbenchMessage.ClickedPane({ pane })).children(name)
      ))
    const opened = model.oplog._tag === "Closed" ? undefined : model.oplog.agent
    const agentRow = (agent: Agent) =>
      h.li.key(agent.id).children(
        h.button.class("agent").attr("aria-current", agent.id === opened ? "true" : undefined).attr("title", "Open its oplog").on("click", WorkbenchMessage.ClickedAgent({ id: agent.id })).children(
          h.span.class("name").children(agent.id),
          h.span.class(`state ${agent.status.toLowerCase()}`).children(agent.pending > 0 ? `${agent.status}, ${agent.pending} waiting` : agent.status),
          h.span.class("count").children(`${agent.oplogEntries} oplog entries`)
        )
      )
    return h.div.class("workbench").attrs({ "data-pane": model.pane, "data-main": model.main }).children(
      h.header.class("topbar").children(
        Brand(h, 104),
        h.p.class("live").attr("role", "status").children(`Golem 1.6.5 is running. It started in ${h.props.seconds.toFixed(1)} s.`),
        h.nav.attr("aria-label", "Main").children(Links(h))
      ),
      h.aside.class("side").attr("aria-label", "Agents and guide").children(
        h.section(
          h.header.class("title").children(
            h.h2("Agents"),
            h.button.class("quiet").attr("title", "The list also updates by itself every 3 seconds").on("click", WorkbenchMessage.ClickedRefresh()).children("Refresh")
          ),
          AsyncResult.match(h.queries.agents, {
            onInitial: () => Working("Asking Golem for its agents"),
            onFailure: () => h.p.class("failure").children("Golem did not answer. The list tries again by itself."),
            onSuccess: ({ value }) => value.length === 0 ? h.p("There are no agents yet.") : h.ul.class("agents").children(value.map(agentRow))
          })
        ),
        h.section(
          h.header.class("title").children(h.h2("Try this")),
          h.ol.class("guide").children(guide.map(({ title, text, line, console }) =>
            h.li.key(title).children(
              h.h3(title),
              h.p(text),
              line && console
                ? h.button.class("line").disabled(console === "shell" && model.shellBusy).on("click", WorkbenchMessage.ClickedLine({ console, line })).children(h.code(line), h.span.class("go").children("Run"))
                : null
            )
          ))
        ),
        h.details(
          h.summary("Let your coding agent drive"),
          h.p("Give it this prompt:"),
          h.blockquote(agentPrompt)
        )
      ),
      h.div.class("maintabs").children(PaneTabs("Views", panes.slice(1, 3), model.main)),
      h.section.class("view app").attr("aria-label", "Web page").children(
        h.header.class("title").children(
          h.h2("Web page"),
          h.span.class("where").children("counter.localhost/app/"),
          h.button.class("quiet").on("click", WorkbenchMessage.ClickedReloadPage()).children("Reload"),
          h.a.class("quiet").attrs({ href: pagePath, target: "_blank", rel: "opener" }).children("Open", Arrow(h, " ↗"))
        ),
        h.iframe.key(String(model.pageLoads)).attrs({ title: "The page that Golem serves", src: pagePath })
      ),
      h.section.class("view oplog").attr("aria-label", "Oplog").children(
        h.header.class("title").children(
          h.h2("Oplog"),
          h.span.class("where").children(opened ?? ""),
          model.oplog._tag === "Open" ? h.a.class("quiet").attrs({ href: model.oplog.src, target: "_blank", rel: "opener" }).children("Open", Arrow(h, " ↗")) : null
        ),
        Oplog.match(model.oplog, {
          Closed: () => h.p.class("empty").children("Choose an agent to read its oplog."),
          Opening: ({ agent }) => h.div.class("empty").children(Working(`Opening the oplog of ${agent}`)),
          Failed: ({ reason }) => h.pre.class("empty failure").attr("role", "alert").children(reason),
          Open: ({ agent, src }) => h.iframe.key(src).attrs({ title: `Oplog of ${agent}`, src }).onMount(AdaptViewer())
        })
      ),
      h.section.class("console").attr("aria-label", "Console").children(
        h.nav.attr("aria-label", "Consoles").children(
          consoles.map(([console, name]) =>
            h.button.key(console).attr("aria-current", console === model.console ? "true" : undefined).on("click", WorkbenchMessage.ClickedConsole({ console })).children(name)
          ),
          model.shellBusy ? h.span.class("busy").attr("role", "status").children(h.span.class("dots").attr("aria-hidden", "true").children(h.i(), h.i(), h.i()), "Running") : null
        ),
        // Both stay in the page, so a terminal keeps its text while the other one is shown.
        h.div.class("terminal").attr("data-console", "shell").attr("hidden", model.console === "shell" ? undefined : "").onMount(
          AttachShell().pipe(Mount.map((busy) => WorkbenchMessage.ChangedShell({ busy })))
        ),
        h.div.class("terminal").attr("data-console", "repl").attr("hidden", model.console === "repl" ? undefined : "").onMount(AttachRepl())
      ),
      dividers.map(({ name, label, vertical }) =>
        h.div.key(name).class(`divider of-${name}`)
          .attrs({ role: "separator", tabindex: "0", title: "Drag to resize, double-click to reset", "aria-label": label, "aria-orientation": vertical ? "vertical" : "horizontal" })
          .onMount(ResizeParts({ name }))
      ),
      h.div.class("panetabs").children(PaneTabs("Parts of the workbench", panes, model.pane))
    )
  }
})
