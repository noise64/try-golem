import { Context, Effect, Layer, Schema } from "effect"
import { createKernel, decodeSnapshot } from "unkernel"
import type { Pty } from "unkernel"

export class VmError extends Schema.TaggedError<VmError>()("VmError", { cause: Schema.Defect() }) {}

const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new VmError({ cause }) })

/** The port of the Golem server's HTTP deployments. The deployment is chosen by the request's Host header. */
const deploymentPort = 9006

/** The saved VM: Golem is running, the app is deployed and the REPL is open. */
export class Vm extends Context.Service<Vm, {
  run(command: string, input?: string): Effect.Effect<{ stdout: string; stderr: string; exitCode: number | null }, VmError>
  request(host: string, path: string, init: RequestInit): Effect.Effect<Response, VmError>
  readonly repl: Pty
}>()("try-golem/Vm") {
  static readonly layer = Layer.effect(
    Vm,
    Effect.gen(function*() {
      const snapshot = yield* attempt(async () => {
        const response = await fetch("./vm/snapshot.gz")
        if (!response.ok || !response.body) throw new Error(`The saved VM did not load (${response.status})`)
        return decodeSnapshot(new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()))
      })
      const [session] = snapshot.ttys ?? []
      if (!session) return yield* Effect.die(new Error("The saved VM has no REPL session"))
      const kernel = yield* Effect.acquireRelease(
        attempt(() =>
          createKernel({ worker: true, distro: new URL("./vm/disk.erofs", location.href).href, restore: snapshot, transferRestore: true })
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
