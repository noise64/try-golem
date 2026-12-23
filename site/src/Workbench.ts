import { Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Mount, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { ListAgents, RefreshAgents, type Agent } from "./Agents.ts"
import { ReuseCompiledCode } from "./CompiledCode.ts"
import { dividers, ResizeParts } from "./Dividers.ts"
import { EditFile, fileMessages, ListFiles, ReadFile, RefreshFiles, SaveFile } from "./Files.ts"
import { AdaptViewer, OpenOplog, oplogMessages } from "./Oplog.ts"
import { agentPrompt, Arrow, Brand, Links } from "./Shared.ts"
import { AttachRepl, AttachShell, Console, TypeLine } from "./Terminals.ts"

/** What a narrow screen shows. A wide one shows everything at once. */
const Pane = Schema.Literals(["agents", "app", "code", "oplog", "console"])
type Pane = typeof Pane.Type
const panes: ReadonlyArray<[Pane, string]> = [["agents", "Explore"], ["app", "Web page"], ["code", "Code"], ["oplog", "Oplog"], ["console", "Console"]]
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
  ClickedFile: { path: Schema.String },
  EditedFile: { path: Schema.String, text: Schema.String },
  ClickedSave: {},
  ClickedDeploy: {},
  PassedSecond: {},
  ...oplogMessages,
  ...fileMessages
})

const firstFile = "src/counter-agent.ts"
const deployLine = { console: "shell", line: "golem deploy --yes" } as const
const firstAgent = `CounterAgent("web")`
const pagePath = "./http/counter.localhost/app/"

const duration = (seconds: number) => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`

type OpenFiles = Readonly<Record<string, typeof OpenFile.Type>>
const unsaved = (files: OpenFiles) => Object.entries(files).filter(([, { text, saved }]) => text !== saved)

/** `saved` is the text in the VM and `text` the one in the editor. An unsaved file keeps its text while another one is shown. */
const OpenFile = Schema.Struct({ saved: Schema.String, text: Schema.String, loads: Schema.Number })

const guide: ReadonlyArray<{ title: string; text: string; line?: string; console?: Console; file?: string }> = [
  { title: "Press Increment on the page", text: "Golem serves the page and runs its counter agent. Its oplog grows with each press." },
  { title: "Call the same agent", text: "From the command line:", console: "shell", line: `golem agent invoke 'CounterAgent("web")' increment` },
  { title: "Call it from TypeScript", text: "With a typed client:", console: "repl", line: `await (await CounterAgent.get("web")).add(5)` },
  { title: "Crash it", text: "Then read its value. It is still there.", console: "shell", line: `golem agent simulate-crash 'CounterAgent("web")' && golem agent invoke 'CounterAgent("web")' value` },
  { title: "Make another agent", text: "The first call creates it.", console: "shell", line: `golem agent invoke 'CounterAgent("mine")' increment` },
  { title: "Change the page", text: "Edit its style, then press Deploy. It takes about 10 seconds.", file: "web/style.css" },
  { title: "Change the code", text: "The whole counter is one file. A deploy compiles it here in the tab, which takes about 10 minutes.", file: "src/counter-agent.ts" }
]

export const Workbench = Html.component({
  name: "Workbench",
  props: Schema.Struct({ seconds: Schema.Number }),
  model: Schema.Struct({
    pane: Pane,
    // The last of these that was shown: a medium screen has room for one beside the agents and the console.
    main: Schema.Literals(["app", "code", "oplog"]),
    // A wide screen also has the oplog beside one of these two.
    left: Schema.Literals(["app", "code"]),
    file: Schema.NullOr(Schema.String),
    files: Schema.Record(Schema.String, OpenFile),
    fileError: Schema.NullOr(Schema.String),
    // A deploy first saves every file, and then runs in the shell.
    deploy: Schema.Literals(["none", "saving", "running"]),
    // How long the shell's command has run.
    seconds: Schema.Number,
    console: Console,
    shellBusy: Schema.Boolean,
    oplog: Oplog,
    pageLoads: Schema.Number
  }),
  message: WorkbenchMessage,
  queries: { agents: { query: ListAgents, args: () => ({}) }, files: { query: ListFiles, args: () => ({}) } }
}).make({
  init: ($) => {
    const model = { pane: "app", main: "app", left: "app", file: null, files: {}, fileError: null, deploy: "none", seconds: 0, console: "shell", shellBusy: false, pageLoads: 0 } as const
    // Only a wide screen shows the oplog from the start.
    return matchMedia("(min-width: 1240px)").matches
      ? $.set({ ...model, oplog: Oplog.Opening({ agent: firstAgent }) }).run(OpenOplog.make({ agent: firstAgent }))
      : $.set({ ...model, oplog: Oplog.Closed() })
  },
  update: {
    ClickedPane: ($, { pane }) => {
      const shown = $.evolve({
        pane,
        main: (main) => pane === "app" || pane === "code" || pane === "oplog" ? pane : main,
        left: (left) => pane === "app" || pane === "code" ? pane : left
      })
      if (pane === "code" && $.model.file === null) return shown.evolve({ file: firstFile, fileError: null }).run(ReadFile.make({ path: firstFile }))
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
    // A command may have changed the agents and the files.
    ChangedShell: ($, { busy }) => {
      if (busy) return $.evolve({ shellBusy: true, seconds: 0 })
      const ended = $.evolve({
        shellBusy: false,
        deploy: (deploy) => deploy === "running" ? "none" : deploy,
        pageLoads: (n) => $.model.deploy === "running" ? n + 1 : n
      }).run(RefreshAgents.make(), RefreshFiles.make(), ReuseCompiledCode.make())
      const { file } = $.model
      return file === null ? ended : ended.run(ReadFile.make({ path: file }))
    },
    PassedSecond: ($) => $.evolve({ seconds: (n) => n + 1 }),
    ClickedFile: ($, { path }) =>
      $.evolve({ pane: "code", main: "code", left: "code", file: path, fileError: null }).run(ReadFile.make({ path })),
    LoadedFile: ($, { path, text }) => {
      const open = $.model.files[path]
      // What the visitor has not saved stays.
      return open && (open.text !== open.saved || open.saved === text)
        ? $.model
        : $.evolve({ files: (files) => ({ ...files, [path]: { saved: text, text, loads: (open?.loads ?? 0) + 1 } }) })
    },
    EditedFile: ($, { path, text }) =>
      $.evolve({ files: (files) => files[path] ? { ...files, [path]: { ...files[path], text } } : files }),
    ClickedSave: ($) => {
      const { file, files } = $.model, open = file === null ? undefined : files[file]
      return file === null || !open || open.text === open.saved ? $.model : $.evolve({ fileError: null }).run(SaveFile.make({ path: file, text: open.text }))
    },
    ClickedDeploy: ($) => {
      const changed = unsaved($.model.files)
      const deploying = $.evolve({ fileError: null, deploy: changed.length > 0 ? "saving" : "running" })
      return changed.length === 0
        ? deploying.evolve({ pane: "console", console: "shell" }).run(TypeLine.make(deployLine))
        : deploying.run(...changed.map(([path, { text }]) => SaveFile.make({ path, text })))
    },
    SavedFile: ($, { path, text }) => {
      const files = { ...$.model.files, [path]: { ...$.model.files[path]!, saved: text } }
      const saved = $.evolve({ files })
      return $.model.deploy === "saving" && unsaved(files).length === 0
        ? saved.evolve({ deploy: "running", pane: "console", console: "shell" }).run(TypeLine.make(deployLine))
        : saved
    },
    FailedFile: ($, { path, reason }) => $.evolve({ deploy: "none", fileError: (error) => path === $.model.file ? reason : $.model.deploy === "saving" ? `${path}: ${reason}` : error }),
    // A result for an agent that is no longer the chosen one is late.
    OpenedOplog: ($, { agent, src }) =>
      $.model.oplog._tag === "Opening" && $.model.oplog.agent === agent ? $.evolve({ oplog: Oplog.Open({ agent, src }) }) : $.model,
    FailedOpenOplog: ($, { agent, reason }) =>
      $.model.oplog._tag === "Opening" && $.model.oplog.agent === agent ? $.evolve({ oplog: Oplog.Failed({ agent, reason }) }) : $.model
  },
  subscriptions: ({ model }) => [
    model.shellBusy && Subscription.make("seconds", Stream.tick("1 second").pipe(Stream.drop(1), Stream.map(() => WorkbenchMessage.PassedSecond())))
  ],
  view: (h, model) => {
    const Working = (label: string) => h.p.class("working").attr("role", "status").children(h.span.class("dots").attr("aria-hidden", "true").children(h.i(), h.i(), h.i()), label)
    const PaneTabs = (label: string, shown: ReadonlyArray<[Pane, string]>, current: Pane) =>
      h.nav.attr("aria-label", label).children(shown.map(([pane, name]) =>
        h.button.key(pane).attr("aria-current", pane === current ? "true" : undefined).on("click", WorkbenchMessage.ClickedPane({ pane })).children(name)
      ))
    const LeftTabs = () => h.div.class("lefttabs").children(PaneTabs("Left view", panes.slice(1, 3), model.left))
    const open = model.file === null ? undefined : model.files[model.file]
    const changed = open !== undefined && open.text !== open.saved
    const waiting = new Set(unsaved(model.files).map(([path]) => path))
    // One row for each file, below a row for each new directory on the way to it. The paths are sorted.
    const fileRows = (paths: ReadonlyArray<string>) => {
      const seen = new Set<string>()
      const inDirectories = paths.filter((path) => path.includes("/")), atTop = paths.filter((path) => !path.includes("/"))
      return [...inDirectories, ...atTop].flatMap((path) => {
        const names = path.split("/"), indent = (depth: number) => ({ paddingLeft: `${8 + depth * 14}px` })
        const directories = names.slice(0, -1).flatMap((name, depth) => {
          const directory = names.slice(0, depth + 1).join("/")
          if (seen.has(directory)) return []
          seen.add(directory)
          return [h.li.key(`${directory}/`).class("directory").style(indent(depth)).children(`${name}/`)]
        })
        return [...directories, h.li.key(path).children(
          h.button.style(indent(names.length - 1)).attr("aria-current", path === model.file && model.left === "code" ? "true" : undefined).on("click", WorkbenchMessage.ClickedFile({ path })).children(
            names.at(-1)!, waiting.has(path) ? h.span.class("unsaved").attr("title", "Not saved").children(" •") : null
          )
        )]
      })
    }
    const opened = model.oplog._tag === "Closed" ? undefined : model.oplog.agent
    const agentRow = (agent: Agent) =>
      h.li.key(agent.id).children(
        h.button.class("agent").attr("aria-current", agent.id === opened ? "true" : undefined).attr("title", "Open its oplog").on("click", WorkbenchMessage.ClickedAgent({ id: agent.id })).children(
          h.span.class("name").children(agent.id),
          h.span.class(`state ${agent.status.toLowerCase()}`).children(agent.pending > 0 ? `${agent.status}, ${agent.pending} waiting` : agent.status),
          h.span.class("count").children(`${agent.oplogEntries} oplog entries`)
        )
      )
    return h.div.class("workbench").attrs({ "data-pane": model.pane, "data-main": model.main, "data-left": model.left }).children(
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
          h.header.class("title").children(h.h2("Files")),
          AsyncResult.match(h.queries.files, {
            onInitial: () => Working("Reading the app's files"),
            onFailure: () => h.p.class("failure").children("The files could not be listed."),
            onSuccess: ({ value }) => h.ul.class("files").children(fileRows(value))
          })
        ),
        h.section(
          h.header.class("title").children(h.h2("Try this")),
          h.ol.class("guide").children(guide.map(({ title, text, line, console, file }) =>
            h.li.key(title).children(
              h.h3(title),
              h.p(text),
              line && console
                ? h.button.class("line").disabled(console === "shell" && model.shellBusy).on("click", WorkbenchMessage.ClickedLine({ console, line })).children(h.code(line), h.span.class("go").children("Run"))
                : null,
              file
                ? h.button.class("line").on("click", WorkbenchMessage.ClickedFile({ path: file })).children(h.code(file), h.span.class("go").children("Edit"))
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
      h.div.class("maintabs").children(PaneTabs("Views", panes.slice(1, 4), model.main)),
      h.section.class("view app").attr("aria-label", "Web page").children(
        h.header.class("title").children(
          LeftTabs(),
          h.span.class("where").children("counter.localhost/app/"),
          h.button.class("quiet").on("click", WorkbenchMessage.ClickedReloadPage()).children("Reload"),
          h.a.class("quiet").attrs({ href: pagePath, target: "_blank", rel: "opener" }).children("Open", Arrow(h, " ↗"))
        ),
        h.iframe.key(String(model.pageLoads)).attrs({ title: "The page that Golem serves", src: pagePath })
      ),
      h.section.class("view code").attr("aria-label", "Code").children(
        h.header.class("title").children(
          LeftTabs(),
          h.span.class("where").children(model.file ?? "", changed ? h.span.class("unsaved").children(" unsaved") : null),
          h.button.class("quiet").attr("title", "Ctrl+S or Cmd+S").disabled(!changed || h.isRunning(SaveFile)).on("click", WorkbenchMessage.ClickedSave()).children("Save"),
          h.button.class("quiet").attr("title", "Saves every file, then runs golem deploy in the shell. That takes about 10 seconds for the web page, and about 10 minutes for a change to the code.")
            .disabled(model.shellBusy || model.deploy !== "none").on("click", WorkbenchMessage.ClickedDeploy()).children("Deploy")
        ),
        h.div.class("editing").children(
          model.fileError === null ? null : h.p.class("failure").attr("role", "alert").children(model.fileError),
          open && model.file !== null
            ? h.div.key(model.file).class("editor").onMount(EditFile({ path: model.file, text: open.text, loads: open.loads }).pipe(
              Mount.map((edit) => edit === "save" ? WorkbenchMessage.ClickedSave() : WorkbenchMessage.EditedFile({ path: model.file!, text: edit.text }))
            ))
            : model.fileError === null ? h.div.class("empty").children(Working("Opening the file")) : null
        )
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
          model.shellBusy ? h.span.class("busy").attr("role", "status").children(h.span.class("dots").attr("aria-hidden", "true").children(h.i(), h.i(), h.i()), model.seconds < 3 ? "Running" : `Running for ${duration(model.seconds)}`) : null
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
