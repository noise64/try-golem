import { Effect, Schema } from "effect"
import { type Component, Mount } from "effect/ui"

export const Divider = Schema.Literals(["side", "page", "console"])
export type Divider = typeof Divider.Type

/**
 * The part before or after each divider: its CSS property on the workbench, the limits of its share of the workbench, and
 * how the pointer's place gives its size. workbench.css has the default sizes and the smallest ones.
 */
const parts = {
  side: { label: "Resize the agents", vertical: true, min: 0.14, max: 0.45, size: (at: DOMRect, x: number) => (x - at.left) / at.width },
  page: { label: "Resize the web page and the oplog", vertical: true, min: 0.15, max: 0.75, size: (at: DOMRect, x: number) => (x - at.left) / at.width },
  console: { label: "Resize the console", vertical: false, min: 0.12, max: 0.8, size: (at: DOMRect, _x: number, y: number) => (at.bottom - y) / at.height }
} as const satisfies Record<Divider, unknown>

export const dividers = Object.entries(parts).map(([name, { label, vertical }]) => ({ name: name as Divider, label, vertical }))

const key = (name: Divider) => `try-golem:size:${name}`

/** Lets the visitor drag a divider, move it with the arrow keys, or reset it with a double click. The size stays for the next visit. */
export const ResizeParts = Mount.make("ResizeParts", { args: { name: Divider } }, (node: HTMLElement, { name }) =>
  Effect.promise<typeof Component.noop>((signal) =>
    new Promise(() => {
      const { min, max, size, vertical } = parts[name]
      const workbench = node.parentElement!, property = `--${name}`
      const current = () => {
        const { left, top } = node.getBoundingClientRect(), middle = 4.5
        return size(workbench.getBoundingClientRect(), left + middle, top + middle)
      }
      const describe = () => node.setAttribute("aria-valuenow", String(Math.round(current() * 100)))
      const set = (share: number) => {
        const next = Math.min(max, Math.max(min, share))
        workbench.style.setProperty(property, `${(next * 100).toFixed(2)}%`)
        localStorage.setItem(key(name), String(next))
        describe()
      }
      node.setAttribute("aria-valuemin", String(min * 100))
      node.setAttribute("aria-valuemax", String(max * 100))
      const saved = Number(localStorage.getItem(key(name)))
      if (saved > 0) set(saved)
      else describe()

      const on = <K extends keyof HTMLElementEventMap>(type: K, listener: (event: HTMLElementEventMap[K]) => void) => node.addEventListener(type, listener, { signal })
      on("pointerdown", (event) => {
        if (event.button !== 0) return
        event.preventDefault()
        node.focus({ preventScroll: true })
        node.setPointerCapture(event.pointerId)
        workbench.dataset.resizing = name
      })
      on("pointermove", ({ pointerId, clientX, clientY }) => {
        if (node.hasPointerCapture(pointerId)) set(size(workbench.getBoundingClientRect(), clientX, clientY))
      })
      on("lostpointercapture", () => delete workbench.dataset.resizing)
      on("dblclick", () => {
        workbench.style.removeProperty(property)
        localStorage.removeItem(key(name))
        describe()
      })
      on("keydown", (event) => {
        const step = vertical ? { ArrowLeft: -0.02, ArrowRight: 0.02 }[event.key] : { ArrowUp: 0.02, ArrowDown: -0.02 }[event.key]
        if (step === undefined) return
        event.preventDefault()
        set(current() + step)
      })
    })
  ))
