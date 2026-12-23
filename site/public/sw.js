// The site's service worker. It does two things:
//
// 1. Adds the cross-origin isolation headers, which the VM's shared memory needs and a static host cannot send.
// 2. Answers <base>/http/<host>/<path> with the HTTP deployment <host> of the Golem server inside the VM. The page that
//    runs the VM makes the request (src/Relay.ts) and streams the response back over a MessagePort, one chunk per "pull".
const base = new URL(self.registration.scope).pathname
const deployment = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}http/([a-z0-9.-]+)(/.*)?$`)
const isolation = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
  "cross-origin-resource-policy": "same-origin"
}

self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url)
  if (url.origin === location.origin) event.respondWith(answer(event, url))
})

async function answer(event, url) {
  const target = deployment.exec(url.pathname)
  if (target) {
    if (!target[2]) return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 308)
    return relay(event, target[1], target[2] + url.search)
  }
  // A deployed page's root-relative request, such as fetch("/counters/web/value"), belongs to its deployment.
  const client = event.request.mode === "navigate" ? undefined : await self.clients.get(event.clientId)
  const owner = client && deployment.exec(new URL(client.url).pathname)
  if (owner) return relay(event, owner[1], url.pathname + url.search)
  // Partial responses pass through untouched: the page reads the disk image with range requests.
  return isolated(await fetch(event.request))
}

function isolated(response) {
  if (response.type === "opaque" || response.type === "opaqueredirect" || response.status === 0) return response
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(isolation)) headers.set(name, value)
  const empty = [101, 204, 205, 304].includes(response.status)
  return new Response(empty ? null : response.body, { status: response.status, statusText: response.statusText, headers })
}

const failure = (status, message) => isolated(new Response(message + "\n", { status, headers: { "content-type": "text/plain" } }))

async function relay(event, host, path) {
  const { method, headers } = event.request
  const body = method === "GET" || method === "HEAD" ? undefined : await event.request.arrayBuffer()
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
  const pages = windows.filter((w) => w.url.startsWith(self.registration.scope) && !deployment.test(new URL(w.url).pathname))
  return new Promise((resolve) => {
    let owner, controller, pulled
    const timer = setTimeout(() => resolve(failure(502, "No open Try Golem page is running the VM.")), 5000)
    for (const page of pages) {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = ({ data }) => {
        if (owner && owner !== port1) return
        if (data.type === "accept") {
          owner = port1
          clearTimeout(timer)
        } else if (data.type === "head") {
          const stream = data.empty ? null : new ReadableStream({
            start: (c) => { controller = c },
            pull: () => new Promise((done) => { pulled = done; port1.postMessage("pull") }),
            cancel: () => port1.postMessage("cancel")
          }, { highWaterMark: 0 })
          resolve(isolated(new Response(stream, { status: data.status, headers: relocate(data.headers, host) })))
        } else if (data.type === "chunk") {
          controller.enqueue(data.chunk)
          pulled()
        } else if (data.type === "end") {
          controller.close()
          pulled()
        } else if (data.type === "error") {
          if (controller) controller.error(new Error(data.message))
          else resolve(failure(502, data.message))
        }
      }
      page.postMessage({ type: "golem-http", host, path, method, headers: [...headers], body }, [port2])
    }
  })
}

// A redirect to the deployment's own origin or root stays below its prefix.
function relocate(headers, host) {
  return headers.map(([name, value]) => {
    if (name.toLowerCase() !== "location") return [name, value]
    const path = value.replace(new RegExp(`^https?://${host.replaceAll(".", "\\.")}(:\\d+)?(?=/|$)`), "")
    return [name, path.startsWith("/") && !path.startsWith("//") ? `${base}http/${host}${path}` : value]
  })
}
