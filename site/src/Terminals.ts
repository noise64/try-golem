import { FitAddon } from "@xterm/addon-fit"
import { Terminal, type ITheme } from "@xterm/xterm"
import { type Cause, Effect, Queue, Schema, Stream } from "effect"
import { Command, Component, Mount } from "effect/ui"
import type { Pty } from "unkernel"
import { VmSession } from "./VmSession.ts"

/** golem.cloud's dark section. The ANSI colors keep their meaning, warmed and lightened to sit on its background. */
const theme: ITheme = {
  background: "#201f1c", foreground: "#e6e4dc", cursor: "#ff6428", cursorAccent: "#201f1c", selectionBackground: "#55554d",
  black: "#46443f", brightBlack: "#918e84",
  red: "#f2766b", brightRed: "#ff9a8c",
  green: "#9ccca1", brightGreen: "#bce2c0",
  yellow: "#f2b25d", brightYellow: "#ffd08f",
  blue: "#8fb4d9", brightBlue: "#b3d0ee",
  magenta: "#d9a0c4", brightMagenta: "#efc1de",
  cyan: "#86c5bd", brightCyan: "#b0e2db",
  white: "#c2c1b9", brightWhite: "#faf9f3"
}

/** Shows a VM terminal in an element, for as long as the element exists. */
const show = Effect.fnUntraced(function*(node: HTMLElement, pty: Pty) {
  const terminal = yield* Effect.acquireRelease(
    Effect.sync(() => new Terminal({ fontFamily: getComputedStyle(node).fontFamily, fontSize: 13, lineHeight: 1.25, cursorBlink: true, minimumContrastRatio: 4.5, scrollback: 5000, theme })),
    (terminal) => Effect.sync(() => terminal.dispose())
  )
  const fit = new FitAddon()
  terminal.loadAddon(fit)
  terminal.open(node)
  // A hidden tab has no size, and keeps the one it had.
  const resize = () => {
    if (node.offsetParent) fit.fit()
  }
  resize()
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const observer = new ResizeObserver(resize)
      observer.observe(node)
      return observer
    }),
    (observer) => Effect.sync(() => observer.disconnect())
  )
  // Once a drag of a divider pauses: programs in the VM redraw for every size they are told.
  let resized: ReturnType<typeof setTimeout> | undefined
  terminal.onResize(({ cols, rows }) => {
    clearTimeout(resized)
    resized = setTimeout(() => pty.resize(cols, rows), 120)
  })
  terminal.onData((data) => void pty.write(data))
  pty.resize(terminal.cols, terminal.rows)
  yield* Effect.forkScoped(Effect.promise(() => pty.output.pipeTo(new WritableStream({ write: (bytes) => terminal.write(bytes) }))))
  return terminal
})

const running = Effect.flatMap(VmSession, (session) => Effect.orDie(session.vm))

export const AttachRepl = Mount.make("AttachRepl", {}, (node: HTMLElement) =>
  Effect.gen(function*() {
    const { repl } = yield* running
    yield* show(node, repl)
    yield* Effect.promise(() => repl.write("\r"))
    return Component.noop
  }))

/** Reports whether a command runs in the shell, from the marks that Vm.ts puts around each command. */
export const AttachShell = Mount.makeStream("AttachShell", {}, (node: HTMLElement) =>
  Stream.callback(Effect.fnUntraced(function*(queue: Queue.Queue<boolean, Cause.Done>) {
    const { shell } = yield* running
    const terminal = yield* show(node, shell)
    terminal.parser.registerOscHandler(133, (mark) => {
      Queue.offerUnsafe(queue, mark.startsWith("C"))
      return true
    })
  })))

export const Console = Schema.Literals(["shell", "repl"])
export type Console = typeof Console.Type

/** Types a line into a terminal and presses Enter. */
export class TypeLine extends Command.Service<TypeLine>()("try-golem/TypeLine", {
  args: { console: Console, line: Schema.String }
}) {
  static readonly layer = this.toLayer(Effect.map(VmSession, (session) => ({ console, line }) =>
    session.vm.pipe(
      Effect.orDie,
      // Ctrl-U first, so what the visitor had typed does not become part of the line.
      Effect.flatMap((vm) => Effect.promise(() => (console === "shell" ? vm.shell : vm.repl).write(`\x15${line}\r`))),
      Effect.as(Component.noop)
    )))
}
