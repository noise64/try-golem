// usage: node vm/bake/bake.mjs <work-dir>     (after vm/prepare-app.sh <work-dir>)
// Runs the VM in headless Chrome to produce what the site serves, in <work-dir>/site:
//   disk.erofs   the VM's disk, with the app already compiled for arm64
//   snapshot.gz  the VM's memory, with Golem running and the REPL open
// Set CHROME to the browser's executable.
import { execFileSync } from "node:child_process"
import { appendFileSync, createReadStream, existsSync, mkdirSync, rmSync, statSync } from "node:fs"
import { createServer } from "node:http"
import { join, resolve } from "node:path"
import puppeteer from "puppeteer-core"

const here = import.meta.dirname
const work = resolve(process.argv[2] ?? ".build")
const site = join(work, "site")
const roots = { "/bake.html": join(here, "bake.html"), "/unkernel/": join(here, "../../node_modules/unkernel/dist/"), "/image/": work + "/" }
const types = { html: "text/html", js: "text/javascript", mjs: "text/javascript", wasm: "application/wasm" }

const server = createServer(async (request, response) => {
  const path = new URL(request.url, "http://localhost").pathname
  if (request.method === "POST" && /^\/upload\/[a-z_.]+$/.test(path)) {
    for await (const chunk of request) appendFileSync(join(work, path.slice(8)), chunk)
    return void response.end()
  }
  const root = Object.keys(roots).find((prefix) => path === prefix || (prefix.endsWith("/") && path.startsWith(prefix)))
  const file = root && join(roots[root], path.slice(root.length))
  const stats = file && statSync(file, { throwIfNoEntry: false })
  if (!stats?.isFile()) return void response.writeHead(404).end()
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "")
  const start = range ? Number(range[1]) : 0
  const end = range?.[2] ? Math.min(Number(range[2]), stats.size - 1) : stats.size - 1
  response.writeHead(range ? 206 : 200, {
    "content-type": types[file.split(".").pop()] ?? "application/octet-stream", "accept-ranges": "bytes", "content-length": end - start + 1,
    "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp",
    ...(range ? { "content-range": `bytes ${start}-${end}/${stats.size}` } : {})
  })
  createReadStream(file, { start, end }).pipe(response)
}).listen(0, "127.0.0.1")
await new Promise((done) => server.once("listening", done))
const origin = `http://127.0.0.1:${server.address().port}`

const step = async (label, run) => {
  const started = performance.now()
  const result = await run()
  console.log(`${label}: ${((performance.now() - started) / 1000).toFixed(1)} s${result == null ? "" : ` (${result})`}`)
}

async function withVm(image, use) {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, protocolTimeout: 1_200_000, args: ["--no-sandbox"] })
  try {
    const page = await browser.newPage()
    page.on("pageerror", (error) => console.error(error))
    await page.goto(`${origin}/bake.html`)
    await page.waitForFunction("window.bake")
    const bake = (name, ...args) => page.evaluate((name, args) => window.bake[name](...args), name, args)
    await step(`boot ${image}`, () => bake("boot", `/image/${image}`))
    await use(bake)
  } finally {
    await browser.close()
  }
}

const image = (out, env) => execFileSync(join(here, "../build-image.sh"), [work, join(work, out)], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, ...env } })
const visit = async (bake) => {
  for (const path of ["/app", "/app/assets/app.js", "/app/about", "/counters/web/value"]) await bake("request", path)
}

rmSync(site, { recursive: true, force: true })
mkdirSync(site, { recursive: true })
for (const name of ["compilation_cache.tar", "snapshot.gz"]) rmSync(join(work, name), { force: true })
// KEEP_CACHE=1 reuses the compiled code of an earlier bake. It is only valid while the app and its deployed data are the same.
if (!process.env.KEEP_CACHE) rmSync(join(work, "compilation_cache"), { recursive: true, force: true })

if (!existsSync(join(work, "compilation_cache"))) {
  await step("image without compiled code", () => image("cold.erofs", { DEDUPE: "0" }))
  await withVm("cold.erofs", async (bake) => {
    await step("compile the app", () => visit(bake))
    await step("export the compiled code", () => bake("exportCache"))
  })
  execFileSync("tar", ["-xf", join(work, "compilation_cache.tar"), "-C", work])
}
await step("final image", () => image("disk.erofs"))
await withVm("disk.erofs", async (bake) => {
  await step("visit the app", () => visit(bake))
  await step("open the REPL", () => bake("openRepl"))
  await step("snapshot", () => bake("snapshot"))
})
for (const name of ["disk.erofs", "snapshot.gz"]) {
  execFileSync("mv", [join(work, name), join(site, name)])
  console.log(`${name}: ${(statSync(join(site, name)).size / 1e6).toFixed(0)} MB`)
}
server.close()
