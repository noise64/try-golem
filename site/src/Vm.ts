import { Context, Effect, Layer, Schema } from "effect"
import { createKernel, decodeSnapshot } from "unkernel"
import type { Pty } from "unkernel"
import type { Progress } from "./Progress.ts"

export class VmError extends Schema.TaggedError<VmError>()("VmError", { cause: Schema.Defect() }) {}

const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new VmError({ cause }) })

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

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

/**
 * Loads a large file, and keeps it in this browser for the next visit. The file's name changes with its content, so a kept
 * copy is never out of date, and any other kept file is from an older build.
 */
const loadKept = async (path: string): Promise<{ response: Awaited<ReturnType<typeof load>>; kept: boolean }> => {
  const url = new URL(`./vm/${path}`, location.href).href
  // The page also works without storage, such as when the browser has no room.
  const cache = await caches.open("try-golem-vm").catch(() => undefined)
  const kept = await cache?.match(url).catch(() => undefined)
  if (kept?.body) return { response: kept as Awaited<ReturnType<typeof load>>, kept: true }
  const response = await load(path)
  if (cache) {
    const copy = response.clone()
    const keep = async () => {
      for (const old of await cache.keys()) await cache.delete(old)
      await cache.put(url, copy)
    }
    keep().catch((error) => console.warn("The saved machine was not kept for the next visit.", error))
  }
  return { response, kept: false }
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
  /** Runs a command and gives what it printed. It fails if the command does. */
  output(command: string, input?: string): Effect.Effect<string, VmError>
  /** Relative paths start at the app's directory. */
  readFile(path: string): Effect.Effect<string, VmError>
  writeFile(path: string, text: string): Effect.Effect<void, VmError>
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
      const { disk, snapshot, kept } = yield* attempt(async () => {
        report({ step: "download", loaded: 0, total: 0, kept: false })
        const files = await (await load("vm.json")).json() as Files
        const { response: saved, kept } = await loadKept(files.snapshot.path)
        const total = Number(saved.headers.get("content-length"))
        const bytes = await new Response(
          saved.body.pipeThrough(counting((loaded) => report({ step: "download", loaded, total, kept }))).pipeThrough(new DecompressionStream("gzip"))
        ).arrayBuffer()
        report({ step: "unpack", loaded: 0, total: 0, kept })
        await painted()
        return { kept, disk: files.disk, snapshot: decodeSnapshot(new Uint8Array(bytes)) }
      })
      const [session] = snapshot.ttys ?? []
      if (!session) return yield* Effect.die(new Error("The saved VM has no REPL session"))
      report({ step: "start", loaded: 0, total: 0, kept })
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
      report({ step: "connect", loaded: 0, total: 0, kept })
      const spawn = (file: string, args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
        attempt(() => kernel.spawn(file, [...args], { user: "root", cwd: appDirectory, env: { LANG: "C.UTF-8", COLORTERM: "truecolor", ...env } }))
      const [repl, shell] = yield* Effect.all([
        attempt(() => kernel.attach(session)),
        spawn("bash", ["-c", `exec bash --rcfile <(printf %s "$SHELL_SETUP")`], { SHELL_SETUP: shellSetup })
      ], { concurrency: "unbounded" })
      const run: Vm["Service"]["run"] = (command, input) =>
        attempt(() => kernel.exec("bash", ["-c", command], { user: "root", cwd: appDirectory, ...(input === undefined ? {} : { input }) }))
      const output: Vm["Service"]["output"] = (command, input) =>
        run(command, input).pipe(Effect.flatMap(({ exitCode, stdout, stderr }) =>
          exitCode === 0 ? Effect.succeed(stdout) : Effect.fail(new VmError({ cause: new Error(stderr.trim() || `exit code ${exitCode}`) }))
        ))
      return Vm.of({
        run,
        output,
        readFile: (path) => output(`cat -- ${quote(path)}`),
        writeFile: (path, text) => Effect.asVoid(output(`cat > ${quote(path)}`, text)),
        repl,
        shell,
        spawn,
        request: (url, init) => attempt(() => kernel.fetch(url, init))
      })
    })
  )
}
