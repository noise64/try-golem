// usage: node site/serve.mjs [port]
// Serves dist/ below /try-golem/ and the VM's files below /try-golem/vm/, as a static host such as GitHub Pages does:
// with range requests and the same caching headers, and without isolation headers.
import { createReadStream, statSync } from "node:fs"
import { createServer } from "node:http"
import { join, normalize } from "node:path"

const root = new URL("..", import.meta.url).pathname
const types = { html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", wasm: "application/wasm", txt: "text/plain; charset=utf-8", svg: "image/svg+xml", webp: "image/webp" }
const port = Number(process.argv[2] ?? process.env.PORT ?? 8080)
createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, "http://localhost").pathname))
  if (path === "/" || path === "/try-golem") return void response.writeHead(302, { location: "/try-golem/" }).end()
  const inside = path.startsWith("/try-golem/") ? path.slice("/try-golem/".length) || "index.html" : undefined
  const file = inside?.startsWith("vm/") ? join(root, ".build/site", inside.slice(3)) : inside && join(root, "dist", inside)
  const stats = file && statSync(file, { throwIfNoEntry: false })
  if (!stats?.isFile()) return void response.writeHead(404).end("Not found\n")
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "")
  const start = range ? Number(range[1]) : 0
  const end = range?.[2] ? Math.min(Number(range[2]), stats.size - 1) : stats.size - 1
  const caching = { etag: `"${stats.size.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"`, "cache-control": "max-age=600" }
  if (request.headers["if-none-match"] === caching.etag) return void response.writeHead(304, caching).end()
  response.writeHead(range ? 206 : 200, {
    ...caching,
    "content-type": types[file.split(".").pop()] ?? "application/octet-stream",
    "accept-ranges": "bytes",
    "content-length": end - start + 1,
    ...(range ? { "content-range": `bytes ${start}-${end}/${stats.size}` } : {})
  })
  createReadStream(file, { start, end }).pipe(response)
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/try-golem/`))
