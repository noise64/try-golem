import type { Html } from "effect/ui/html"
import logo from "./golem.svg"

export const golem = "https://golem.cloud/"
export const links = [
  ["golem.cloud", golem],
  ["Docs", "https://learn.golem.cloud"],
  ["GitHub", "https://github.com/golemcloud/golem"]
] as const

export const agentPrompt = `Open ${new URL(".", location.href)} in a browser tab and keep it open. In that tab, run "await tryGolem.start()" ` +
  `until it returns { done: true } (a first visit reloads the page once, so try again if that call fails), ` +
  `read "tryGolem.help", and use it to show me what Golem does with the counter agent.`

export const Arrow = <M>(h: Html.H<M>, sign: string) => h.span.class("arrow").attr("aria-hidden", "true").children(sign)
export const Kicker = <M>(h: Html.H<M>) => h.p.class("kicker")
export const Brand = <M>(h: Html.H<M>, width: number) =>
  h.a.class("brand").attr("href", golem).children(h.img.attr("src", logo).attr("alt", "Golem").attr("width", String(width)))
export const Links = <M>(h: Html.H<M>) => links.map(([label, href]) => h.a.key(label).attr("href", href).children(label, Arrow(h, " ↗")))
