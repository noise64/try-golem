import { Context, Effect, Layer, Schema } from "effect"
import { createKernel, decodeSnapshot } from "unkernel"
import type { Pty } from "unkernel"
import type { Progress } from "./Progress.ts"

export class VmError extends Schema.TaggedError<VmError>()("VmError", { cause: Schema.Defect() }) {}

const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new VmError({ cause }) })

const appDirectory = "/opt/try-golem/app"

/** Written by vm/bake/bake.mjs. */
interface Files {
  readonly disk: { readonly path: string; readonly sha256: string }
  readonly snapshot: { readonly path: string }
}

const load = async (path: string) => {
  const response = await fetch(`./vm/${path}`)
  if (!response.ok || !response.body) throw new Error(`${path} did not load (${response.status})`)
  return response as Response & { body: NonNullable<Response["body"]> }
}

/** Reports the bytes that pass through, at most every 100 ms. */
const counting = (report: (loaded: number) => void) => {
  let loaded = 0, reported = 0
  return new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
      loaded += chunk.byteLength
      if (performance.now() - reported > 100) {
        reported = performance.now()
        report(loaded)
      }
      controller.enqueue(chunk)
    }
  })
}

/** Lets the browser draw the step that was just reported before work that blocks the page. */
const painted = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)))

const shellSetup = `
PS1='\\[\\e]133;A\\a\\]\\[\\e[38;2;252;175;129m\\]golem\\[\\e[0m\\] \\[\\e[90m\\]\\W\\[\\e[0m\\] \\[\\e[38;2;255;100;40m\\]❯\\[\\e[0m\\] '
PS0='\\e]133;C\\a'
HISTCONTROL=ignoreboth
eval "$(dircolors 2>/dev/null)"
alias ls='ls --color=auto' ll='ls -lA --color=auto' grep='grep --color=auto'
`

/** The saved VM: Golem is running, the app is deployed and the REPL is open. */
export class Vm extends Context.Service<Vm, {
  /** Runs a command to its end, without a terminal. */
  run(command: string, input?: string): Effect.Effect<{ stdout: string; stderr: string; exitCode: number | null }, VmError>
  /** Starts a program on a terminal of its own. */
  spawn(file: string, args: ReadonlyArray<string>, env?: Record<string, string>): Effect.Effect<Pty, VmError>
  /** Requests a URL whose host is resolved inside the VM. */
  request(url: string, init?: RequestInit): Effect.Effect<Response, VmError>
  readonly repl: Pty
  /** The visitor's bash. It marks its prompt and each command's start with OSC 133, which Terminals.ts reads. */
  readonly shell: Pty
}>()("try-golem/Vm") {
  static readonly layer = (report: (progress: Progress) => void) => Layer.effect(
    Vm,
    Effect.gen(function*() {
      const { disk, snapshot } = yield* attempt(async () => {
        report({ step: "download", loaded: 0, total: 0 })
        const files = await (await load("vm.json")).json() as Files
        const saved = await load(files.snapshot.path)
        const total = Number(saved.headers.get("content-length"))
        const bytes = await new Response(
          saved.body.pipeThrough(counting((loaded) => report({ step: "download", loaded, total }))).pipeThrough(new DecompressionStream("gzip"))
        ).arrayBuffer()
        report({ step: "unpack", loaded: 0, total: 0 })
        await painted()
        return { disk: files.disk, snapshot: decodeSnapshot(new Uint8Array(bytes)) }
      })
      const [session] = snapshot.ttys ?? []
      if (!session) return yield* Effect.die(new Error("The saved VM has no REPL session"))
      report({ step: "start", loaded: 0, total: 0 })
      const kernel = yield* Effect.acquireRelease(
        attempt(() =>
          createKernel({
            worker: true,
            // The snapshot records the image's hash, so it restores from any URL that serves the same image.
            distro: { kind: "http", url: new URL(`./vm/${disk.path}`, location.href).href, sha256: disk.sha256 },
            restore: snapshot,
            transferRestore: true
          })
        ),
        (kernel) => Effect.sync(() => kernel.stop())
      )
      report({ step: "connect", loaded: 0, total: 0 })
      const spawn = (file: string, args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
        attempt(() => kernel.spawn(file, [...args], { user: "root", cwd: appDirectory, env: { LANG: "C.UTF-8", COLORTERM: "truecolor", ...env } }))
      const [repl, shell] = yield* Effect.all([
        attempt(() => kernel.attach(session)),
        spawn("bash", ["-c", `exec bash --rcfile <(printf %s "$SHELL_SETUP")`], { SHELL_SETUP: shellSetup })
      ], { concurrency: "unbounded" })
      return Vm.of({
        repl,
        shell,
        spawn,
        run: (command, input) =>
          attempt(() => kernel.exec("bash", ["-c", command], { user: "root", cwd: appDirectory, ...(input === undefined ? {} : { input }) })),
        request: (url, init) => attempt(() => kernel.fetch(url, init))
      })
    })
  )
}
