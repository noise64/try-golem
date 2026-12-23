import { Effect, Layer } from "effect"
import { Vm } from "./Vm.ts"

interface DeploymentRequest {
  readonly type: "golem-http"
  readonly host: string
  readonly path: string
  readonly method: string
  readonly headers: Array<[string, string]>
  readonly body: ArrayBuffer | undefined
}

/** Answers the requests that sw.js receives for the VM's HTTP deployments. */
export const RelayLive = Layer.effectDiscard(Effect.gen(function*() {
  const vm = yield* Vm
  const services = yield* Effect.context<never>()

  const answer = Effect.fnUntraced(function*(request: DeploymentRequest, port: MessagePort) {
    port.postMessage({ type: "accept" })
    const aborted = new AbortController()
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    port.onmessage = async ({ data }) => {
      if (data === "cancel") {
        aborted.abort()
        await reader?.cancel().catch(() => {})
        return
      }
      try {
        const next = await reader!.read()
        port.postMessage(next.done ? { type: "end" } : { type: "chunk", chunk: next.value })
      } catch (error) {
        port.postMessage({ type: "error", message: String(error) })
      }
    }
    const { host, path, method, headers, body } = request
    const response = yield* vm.request(host, path, { method, headers, signal: aborted.signal, ...(body ? { body } : {}) })
    reader = response.body?.getReader()
    port.postMessage({ type: "head", status: response.status, headers: [...response.headers], empty: !reader })
  })

  const onMessage = ({ data, ports }: MessageEvent<DeploymentRequest>) => {
    const port = ports[0]
    if (data?.type !== "golem-http" || !port) return
    Effect.runForkWith(services)(answer(data, port).pipe(
      Effect.catch((error) => Effect.sync(() => port.postMessage({ type: "error", message: String(error.cause) })))
    ))
  }
  yield* Effect.acquireRelease(
    Effect.sync(() => navigator.serviceWorker.addEventListener("message", onMessage)),
    () => Effect.sync(() => navigator.serviceWorker.removeEventListener("message", onMessage))
  )
  navigator.serviceWorker.startMessages()
}))
