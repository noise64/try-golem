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

You need an x86_64 Linux machine with Docker, sudo, `jq`, Node 24, pnpm and Chrome. The build needs about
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

`.github/workflows/pages.yml` builds everything on GitHub for each push. It publishes to GitHub Pages only for a version
tag, such as `v0.1.0`. It builds the VM again only when `app/`, `vm/` or the lockfile changes. The page asks search engines not to list it.

## How it works

- `site/public/sw.js` adds the cross-origin isolation headers that the VM's shared memory needs, so any static host works.
- The same service worker serves the app's HTTP deployment at `http/counter.localhost/` below the page. It passes each
  request to the page, and the page sends it to port 9006 in the VM. Any other server in the VM is at `port/<port>/`.
- The oplog view is Golem's own viewer, `golem agent oplog <agent> --serve`. The page restyles it and turns on its follow mode.
- The file list and the editor work on the app's directory in the VM. Deploy saves every file and runs `golem deploy --yes`
  in the shell. A change to the web files deploys in about 10 seconds, and a change to the code in about 10 minutes.
- Golem 1.6.5 compiles a component again for each revision, even when its code did not change. The page avoids this: it gives
  the new revision the compiled code of an earlier one with the same hash.
- The saved VM's memory goes into the running VM as it downloads. unkernel would first hold all of it and then copy it, which
  takes twice the memory. `site/stream-restore.ts` changes unkernel's worker for this, and the build fails if an update of
  unkernel no longer matches it.
- The browser keeps the downloaded VM in its cache storage, so a return visit does not download it again.
- The agent list polls the Golem server's REST API. The consoles are a bash session and the REPL from the saved state.
- `window.tryGolem` lets a visitor's own coding agent use the VM. `site/public/llms.txt` documents it.

`effect/ui` is experimental and unkernel is a prerelease, so both are pinned to exact versions.
