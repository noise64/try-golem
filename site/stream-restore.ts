import type { Plugin } from "vite"

/** The kernel class in unkernel's worker. */
interface Kernel {
  readonly exports: { readonly _end?: unknown }
}

const added = {
  /**
   * Reads a saved VM's memory from `port` into the memory of the VM. The page answers each message with an array of chunks,
   * which is empty at the end, or with the reason of a failure. Together the chunks are records: a page's index as a
   * little-endian u32, then its 64 KiB. Zeros after the kernel image stay unwritten, so they take no memory.
   */
  async loadPages(this: Kernel, port: MessagePort, memory: Uint8Array) {
    const pageSize = 65536, blockSize = 4096
    const end = this.exports._end
    const imageEnd = end instanceof WebAssembly.Global ? Number(end.value) : memory.byteLength
    const present = new Uint8Array(memory.byteLength / pageSize), index = new Uint8Array(4)
    let indexBytes = 0, at = 0, left = 0
    for (;;) {
      const chunks = await new Promise<Array<Uint8Array> | string>((resolve) => {
        port.onmessage = ({ data }) => resolve(data)
        port.postMessage(0)
      })
      if (typeof chunks === "string") throw new Error(chunks)
      if (chunks.length === 0) break
      for (const chunk of chunks) {
        for (let read = 0; read < chunk.length;) {
          if (left === 0) {
            index[indexBytes++] = chunk[read++]!
            if (indexBytes < 4) continue
            const page = new DataView(index.buffer).getUint32(0, true)
            if (page >= present.length) throw new Error("The saved VM has a page outside its memory")
            present[page] = 1
            at = page * pageSize
            left = pageSize
            indexBytes = 0
            continue
          }
          const size = Math.min(left, chunk.length - read, blockSize - at % blockSize), bytes = chunk.subarray(read, read + size)
          if (at < imageEnd || bytes.some((byte) => byte !== 0)) memory.set(bytes, at)
          at += size
          left -= size
          read += size
        }
      }
    }
    port.close()
    if (left > 0 || indexBytes > 0) throw new Error("The saved VM ended early")
    // The new VM's kernel image is already in its memory, so a page that the saved VM left out has to be cleared there.
    for (let page = 0; page * pageSize < imageEnd; page++) {
      if (!present[page]) memory.fill(0, page * pageSize, (page + 1) * pageSize)
    }
  }
}
/** The worker's code is a double-quoted string in unkernel's module. */
const inWorker = (code: string) => JSON.stringify(code).slice(1, -1)

const changes: Record<string, ReadonlyArray<readonly [string, string]>> = {
  "_chunks/core.mjs": [
    ["if (!(m.buffer instanceof ArrayBuffer)) return [sentSnapshot(s), []];", "if (s.pages) return [s, [s.pages]];\n\tif (!(m.buffer instanceof ArrayBuffer)) return [sentSnapshot(s), []];"]
  ],
  "web.mjs": [
    ["loadSnapshot(e){if(e.version!==1)", `${inWorker(added.loadPages.toString())}loadSnapshot(e){if(e.version!==1)`],
    ["ms(this.u8(),e.memory,t instanceof WebAssembly.Global?Number(t.value):void 0);", "e.pages||ms(this.u8(),e.memory,t instanceof WebAssembly.Global?Number(t.value):void 0);"],
    ["n&&(this.loadSnapshot(n),", "n&&(n.pages&&await this.loadPages(n.pages,this.u8()),this.loadSnapshot(n),"]
  ]
}

/**
 * Lets unkernel restore a VM whose memory arrives through a port, `pages`, as Snapshot.ts opens it. unkernel itself needs the
 * whole decoded memory first and then copies it, and together those copies double the memory of the tab.
 */
export const streamRestore = (): Plugin => ({
  name: "try-golem:stream-restore",
  transform(code, id) {
    const file = Object.keys(changes).find((file) => id.split("?")[0]!.endsWith(`/unkernel/dist/${file}`))
    if (!file) return
    for (const [from, to] of changes[file]!) {
      if (code.split(from).length !== 2) this.error(`unkernel's ${file} changed: ${JSON.stringify(from)} is not there once`)
      code = code.replace(from, () => to)
    }
    return { code, map: null }
  }
})
