# try-golem

A page that runs a Golem 1.6.5 server, with all its services, in a Linux VM inside the browser tab. The VM is
[unkernel](https://github.com/pithings/unkernel). It starts from a saved state in which a small TypeScript counter app is
deployed and the REPL is open.

| Directory | Contents |
| --- | --- |
| `app/` | The Golem app: a durable counter agent and a web page, both served by Golem over HTTP |
| `vm/` | Scripts that build the VM's disk and its saved state. `versions.env` pins every download |
| `site/` | The page, written with Effect and `effect/ui` |

## Build and run

You need an x86_64 Linux machine with Docker, sudo, `erofs-utils`, `jq`, Node 24, pnpm and Chrome. The build needs about
10 GB of free disk space and takes about 15 minutes.

```sh
pnpm install --ignore-scripts
CHECK=$PWD/vm/check-http.sh pnpm vm:prepare   # build and deploy app/ on this machine, then call its HTTP routes
CHROME=/path/to/chrome pnpm vm:bake           # compile it for arm64 in the VM, then save the disk and the running VM
pnpm build
pnpm preview                                  # http://localhost:8080/try-golem/
```

Everything generated goes to `.build/` and `dist/`, which Git ignores. The page loads the saved VM from `vm/`
beside it, and `site/serve.mjs` serves that from `.build/site/`. A host must support range requests for the disk.

`vm:bake` spends most of its time compiling the app. `KEEP_CACHE=1` reuses the compiled code of the last bake, which is
only valid when `vm:prepare` has not run since.

## Publish

`.github/workflows/pages.yml` builds everything on GitHub and publishes it to GitHub Pages. It builds the VM again only when
`app/`, `vm/` or the lockfile changes. The page asks search engines not to list it.

## How it works

- `site/public/sw.js` adds the cross-origin isolation headers that the VM's shared memory needs, so any static host works.
- The same service worker serves the app's HTTP deployment at `http/counter.localhost/` below the page. It passes each
  request to the page, and the page sends it to port 9006 in the VM.
- `window.tryGolem` lets a visitor's own coding agent use the VM. `site/public/llms.txt` documents it.

`effect/ui` is experimental and unkernel is a prerelease, so both are pinned to exact versions.
