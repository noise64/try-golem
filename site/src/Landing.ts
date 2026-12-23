import type { Html } from "effect/ui/html"
import guardian from "./guardian.webp"
import { agentPrompt, Arrow, Brand, golem, Kicker, Links } from "./Shared.ts"

const abilities = [
  ["Open an app", "Golem hosts a small web page and the API behind its buttons, right here in the tab."],
  ["Call its agents", "Use the golem command line, a TypeScript REPL or a normal Linux shell."],
  ["Read every step", "Golem writes what an agent does to its oplog. Watch it grow while you click."],
  ["Crash it", "Crash an agent on purpose. It comes back with its state and carries on."]
] as const

export const landingView = <M>(h: Html.H<M>, { start, failure }: { readonly start: M; readonly failure?: string }) =>
  h.div.class("landing").children(
    h.header(
      h.div.class("frame bar").children(
        Brand(h, 140),
        h.nav.attr("aria-label", "Main").children(Links(h)),
        h.a.class("button small").attr("href", `${golem}#start`).children("Start building", Arrow(h, "→"))
      )
    ),
    h.main(
      h.section.class("frame hero").children(
        h.div(
          Kicker(h).children("Golem in your browser"),
          h.h1("Try Golem ", h.em("in this tab.")),
          h.p.class("lead").children("A real Golem server runs in a small Linux machine inside this page. There is nothing to install and no account to create."),
          failure === undefined ? null : h.p.class("failure").attr("role", "alert").children(`Golem did not start. ${failure}`),
          h.button.class("button orange").on("click", start).children(failure === undefined ? "Start Golem" : "Try again", Arrow(h, "→")),
          h.p.class("fine").children("Downloads about 200 MB the first time and needs at least 1.5 GB of memory, so some phones cannot run it.")
        ),
        h.img.class("guardian").attr("src", guardian).attr("alt", "The Golem mascot holds a floating orange cube above the mountains.")
      ),
      h.section.class("dark").children(
        h.div.class("frame pad").children(
          Kicker(h).children("What you can do"),
          h.h2("A counter that never loses count."),
          h.div.class("cells").children(abilities.map(([title, text]) => h.article.key(title).children(h.h3(title), h.p(text))))
        )
      ),
      h.div.class("frame split").children(
        h.section(
          Kicker(h).children("What is real"),
          h.h2("The released server, saved mid-run"),
          h.p("This is Golem 1.6.5 for Arm Linux, unchanged. To start quickly, the page restores a machine that we saved with Golem running and the counter already deployed."),
          h.p("Your changes stay in this tab, and a reload starts over. You can edit the app here and deploy it too: about 10 seconds for its web page, and about 10 minutes for its code, which the browser has to compile.")
        ),
        h.section.attr("id", "for-agents").children(
          Kicker(h).children("For coding agents"),
          h.h2("Let your agent try it"),
          h.p("Give this prompt to an agent whose browser tool can run JavaScript in a tab. The page's API is described in ", h.a.attr("href", "./llms.txt").children("llms.txt"), "."),
          h.blockquote(agentPrompt)
        )
      )
    ),
    h.footer(
      h.div.class("frame bar").children(Brand(h, 104), Links(h)),
      h.p.class("frame notice").children(
        "The machine in this page is ", h.a.attr("href", "https://github.com/pithings/unkernel").children("unkernel"), ", which includes the Linux kernel. ",
        h.a.attr("href", "./licenses/unkernel.txt").children("Licenses and sources")
      )
    )
  )
