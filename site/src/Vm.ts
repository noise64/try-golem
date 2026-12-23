import { Context, Effect, Layer, Schema } from "effect"
import { createKernel, decodeSnapshot } from "unkernel"
import type { Pty } from "unkernel"

export class VmError extends Schema.TaggedError<VmError>()("VmError", { cause: Schema.Defect() }) {}

const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new VmError({ cause }) })

/** The port of the Golem server's HTTP deployments. The deployment is chosen by the request's Host header. */
const deploymentPort = 9006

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

/** The saved VM: Golem is running, the app is deployed and the REPL is open. */
export class Vm extends Context.Service<Vm, {
  run(command: string, input?: string): Effect.Effect<{ stdout: string; stderr: string; exitCode: number | null }, VmError>
  request(host: string, path: string, init: RequestInit): Effect.Effect<Response, VmError>
  readonly repl: Pty
}>()("try-golem/Vm") {
  static readonly layer = Layer.effect(
    Vm,
    Effect.gen(function*() {
      const { disk, snapshot } = yield* attempt(async () => {
        const files = await (await load("vm.json")).json() as Files
        const saved = (await load(files.snapshot.path)).body.pipeThrough(new DecompressionStream("gzip"))
        return { disk: files.disk, snapshot: decodeSnapshot(new Uint8Array(await new Response(saved).arrayBuffer())) }
      })
      const [session] = snapshot.ttys ?? []
      if (!session) return yield* Effect.die(new Error("The saved VM has no REPL session"))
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
      const repl = yield* attempt(() => kernel.attach(session))
      return Vm.of({
        repl,
        run: (command, input) =>
          attempt(() => kernel.exec("bash", ["-c", command], { user: "root", cwd: "/opt/try-golem/app", ...(input === undefined ? {} : { input }) })),
        request: (host, path, init) => attempt(() => kernel.fetch(`http://${host}:${deploymentPort}${path}`, init))
      })
    })
  )
}
