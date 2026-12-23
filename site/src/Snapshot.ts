import type { KernelSnapshot } from "unkernel"

const batchBytes = 1 << 20

/**
 * Opens a saved VM without holding its memory. This reads the header, and unkernel's worker then takes the memory through
 * `pages` (see stream-restore.ts) as it arrives. `onEnd` runs when the worker has asked for all of it.
 */
export const openSnapshot = async (stream: ReadableStream<Uint8Array<ArrayBuffer>>, onEnd: () => void): Promise<KernelSnapshot> => {
  const reader = stream.getReader(), decoder = new TextDecoder()
  let head = new Uint8Array(0)
  const need = async (size: number) => {
    while (head.length < size) {
      const { done, value } = await reader.read()
      if (done) throw new Error("The saved VM ended early")
      const grown = new Uint8Array(head.length + value.length)
      grown.set(head)
      grown.set(value, head.length)
      head = grown
    }
  }
  // unkernel's encodeSnapshot() writes a magic number, the length of the JSON, the JSON, the unread input and the memory.
  await need(12)
  const inputStart = 12 + new DataView(head.buffer).getUint32(8, true)
  await need(inputStart)
  if (decoder.decode(head.subarray(0, 8)) !== "KWSNAP1\n") throw new Error("The saved VM is not a snapshot")
  const { inputBytes, memoryBytes, chunks: _, ...rest } = JSON.parse(decoder.decode(head.subarray(12, inputStart)))
  const pagesStart = inputStart + inputBytes
  await need(pagesStart)
  let next = [head.slice(pagesStart)]

  const { port1, port2 } = new MessageChannel()
  port1.onmessage = async () => {
    try {
      const batch = next
      next = []
      for (let size = batch.reduce((sum, { length }) => sum + length, 0); size < batchBytes;) {
        const { done, value } = await reader.read()
        if (done) break
        batch.push(value)
        size += value.length
      }
      if (batch.length === 0) onEnd()
      port1.postMessage(batch, [...new Set(batch.map(({ buffer }) => buffer))])
    } catch (error) {
      port1.postMessage(`The saved VM did not load: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { ...rest, input: head.slice(inputStart, pagesStart), memory: { byteLength: memoryBytes }, pages: port2 } as unknown as KernelSnapshot
}
