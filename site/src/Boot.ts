import type { Html } from "effect/ui/html"
import { steps, type Progress } from "./Progress.ts"
import { Brand, Kicker } from "./Shared.ts"

const labels: Record<Progress["step"], string> = {
  download: "Download the saved machine",
  unpack: "Unpack its memory",
  start: "Resume Linux and Golem",
  connect: "Connect the terminals"
}
const megabytes = (bytes: number) => (bytes / 1e6).toFixed(0)

export const bootView = <M>(h: Html.H<M>, { step, loaded, total, kept }: Progress) => {
  const current = steps.indexOf(step)
  const known = step === "download" && total > 0
  // The download is most of the wait, so it gets most of the bar.
  const share = known ? 0.8 * loaded / total : [0, 0.82, 0.9, 0.97][current]!
  return h.div.class("boot").children(
    h.header.class("topbar").children(Brand(h, 104)),
    h.main.attr("aria-busy", "true").children(
      h.section.class("bootcard").children(
        Kicker(h).children("Starting"),
        h.h1("Waking up Golem."),
        h.div.class("meter").attrs({ role: "progressbar", "aria-label": "Starting Golem", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(share * 100)) }).children(
          h.span.style({ transform: `scaleX(${share.toFixed(3)})` })
        ),
        h.ol(steps.map((name, i) =>
          h.li.key(name).class(i < current ? "done" : i === current ? "active" : "waiting").children(
            h.span.class("mark").attr("aria-hidden", "true"),
            name === "download" && kept ? "Load the machine kept in this browser" : labels[name],
            name === "download" && i === current ? h.span.class("amount").children(known ? `${megabytes(loaded)} of ${megabytes(total)} MB` : "") : null
          )
        ))
      )
    )
  )
}
