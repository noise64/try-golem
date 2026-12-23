// The site's service worker. It does two things:
//
// 1. Adds the cross-origin isolation headers, which the VM's shared memory needs and a static host cannot send.
// 2. Answers requests with servers inside the VM: <base>/http/<host>/<path> is the HTTP deployment <host> of the Golem
//    server, and <base>/port/<port>/<path> is any other server on that port. The page that runs the VM makes the request
//    (src/Relay.ts) and streams the response back over a MessagePort, one chunk per "pull".
const base = new URL(self.registration.scope).pathname
const guest = new RegExp(`^(${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:http/([a-z0-9.-]+)|port/([0-9]+)))(/.*)?$`)
const disk = /\/vm\/disk-[0-9a-f]+\.erofs$/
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
  const target = guest.exec(url.pathname)
  if (target) {
    if (!target[4]) return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 308)
    return relay(event, target, target[4] + url.search)
  }
  // A deployed page's root-relative request, such as fetch("/counters/web/value"), belongs to its own server.
  const client = event.request.mode === "navigate" ? undefined : await self.clients.get(event.clientId)
  const owner = client && guest.exec(new URL(client.url).pathname)
  if (owner) return relay(event, owner, url.pathname + url.search)
  // The page reads the VM's disk with range requests, whose partial responses pass through untouched. The disk's name
  // changes with its content, so what the browser has of it is used without asking the host again.
  return isolated(await (disk.test(url.pathname) ? fetch(event.request, { cache: "force-cache" }) : fetch(event.request)))
}

function isolated(response) {
  if (response.type === "opaque" || response.type === "opaqueredirect" || response.status === 0) return response
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(isolation)) headers.set(name, value)
  const empty = [101, 204, 205, 304].includes(response.status)
  return new Response(empty ? null : response.body, { status: response.status, statusText: response.statusText, headers })
}

const failure = (status, message) => isolated(new Response(message + "\n", { status, headers: { "content-type": "text/plain" } }))

// The Golem server chooses the HTTP deployment by the request's host.
const authority = ([, , host, port]) => host ? `${host}:9006` : `localhost:${port}`

async function relay(event, server, path) {
  const { method, headers } = event.request
  const body = method === "GET" || method === "HEAD" ? undefined : await event.request.arrayBuffer()
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
  const pages = windows.filter((w) => w.url.startsWith(self.registration.scope) && !guest.test(new URL(w.url).pathname))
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
          resolve(isolated(new Response(stream, { status: data.status, headers: relocate(data.headers, server) })))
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
      page.postMessage({ type: "vm-http", url: `http://${authority(server)}${path}`, method, headers: [...headers], body }, [port2])
    }
  })
}

// A redirect to the server's own origin or root stays below its prefix.
function relocate(headers, server) {
  const [, prefix, host = "localhost"] = server
  return headers.map(([name, value]) => {
    if (name.toLowerCase() !== "location") return [name, value]
    const path = value.replace(new RegExp(`^https?://${host.replaceAll(".", "\\.")}(:\\d+)?(?=/|$)`), "")
    return [name, path.startsWith("/") && !path.startsWith("//") ? `${prefix}${path}` : value]
  })
}
