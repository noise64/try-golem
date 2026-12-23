import { Effect, Layer } from "effect"
import help from "../public/llms.txt?raw"
import { Vm } from "./Vm.ts"

type Result = { done: true; exitCode: number | null; stdout: string; stderr: string } | { done: false; job: number }

/** Below the evaluation timeouts that browser tools apply to one script. */
const waitMs = 20_000

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
// oxlint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "")

/** Exposes the VM as `window.tryGolem`, for a visitor's own agent. public/llms.txt documents it. */
export const AgentApiLive = Layer.effectDiscard(Effect.gen(function*() {
  const vm = yield* Vm
  const run = Effect.runPromiseWith(yield* Effect.context<never>())
  const jobs: Array<Promise<Result>> = []

  const wait = (job: number): Promise<Result> => {
    const running = jobs[job]
    if (!running) return Promise.reject(new Error(`There is no job ${job}`))
    return Promise.race([running, new Promise<Result>((resolve) => setTimeout(resolve, waitMs, { done: false, job }))])
  }
  const finished = async (command: string, input?: string) => {
    const { exitCode, stdout, stderr } = await run(vm.run(command, input))
    if (exitCode !== 0) throw new Error(stderr || `exit code ${exitCode}`)
    return stdout
  }
  ready({
    help,
    run: (command: string) =>
      wait(jobs.push(run(vm.run(command)).then(({ exitCode, stdout, stderr }) => ({ done: true, exitCode, stdout: plain(stdout), stderr: plain(stderr) }))) - 1),
    wait,
    readFile: (path: string) => finished(`cat -- ${quote(path)}`),
    writeFile: async (path: string, text: string) => void await finished(`cat > ${quote(path)}`, text),
    request: async (path: string, init: RequestInit = {}) => {
      const response = await run(vm.request("counter.localhost", path, init))
      return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() }
    }
  })
}))

// `tryGolem.ready` and `tryGolem.help` exist from the start, so an agent that arrives early knows what to wait for.
const { promise, resolve } = Promise.withResolvers<true>()
const api: Record<string, unknown> = { ready: promise, help }
Object.assign(globalThis, { tryGolem: api })

function ready(methods: Record<string, unknown>) {
  Object.assign(api, methods)
  resolve(true)
}
