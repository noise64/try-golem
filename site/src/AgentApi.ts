import { Effect, Layer } from "effect"
import help from "../public/llms.txt?raw"
import { VmSession } from "./VmSession.ts"

type Result = { done: true; exitCode: number | null; stdout: string; stderr: string } | { done: false; job: number }

/** Below the evaluation timeouts that browser tools apply to one script. */
const waitMs = 20_000

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
// oxlint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "")

/** Exposes the VM as `window.tryGolem`, for a visitor's own agent. public/llms.txt documents it. */
export const AgentApiLive = Layer.effectDiscard(Effect.gen(function*() {
  const session = yield* VmSession
  const promise = Effect.runPromiseWith(yield* Effect.context<never>())
  const jobs: Array<Promise<Result>> = []
  const within = <A>(work: Promise<A>, late: () => A) => Promise.race([work, new Promise<A>((resolve) => setTimeout(() => resolve(late()), waitMs))])

  const run = (command: string, input?: string) => promise(Effect.flatMap(session.vm, (vm) => vm.run(command, input)))
  const wait = (job: number): Promise<Result> => {
    const running = jobs[job]
    return running ? within(running, () => ({ done: false, job })) : Promise.reject(new Error(`There is no job ${job}`))
  }
  const finished = async (command: string, input?: string) => {
    const { exitCode, stdout, stderr } = await run(command, input)
    if (exitCode !== 0) throw new Error(stderr || `exit code ${exitCode}`)
    return stdout
  }
  Object.assign(globalThis, {
    tryGolem: {
      help,
      start: () => {
        void promise(session.start)
        const ready = promise(session.vm).then(() => ({ done: true }))
        return within(ready, () => ({ done: false }))
      },
      run: (command: string) =>
        wait(jobs.push(run(command).then(({ exitCode, stdout, stderr }) => ({ done: true, exitCode, stdout: plain(stdout), stderr: plain(stderr) }))) - 1),
      wait,
      readFile: (path: string) => finished(`cat -- ${quote(path)}`),
      writeFile: async (path: string, text: string) => void await finished(`cat > ${quote(path)}`, text),
      request: async (path: string, init: RequestInit = {}) => {
        const response = await promise(Effect.flatMap(session.vm, (vm) => vm.request(`http://counter.localhost:9006${path}`, init)))
        return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() }
      }
    }
  })
}))
