// Copies unkernel's license texts into dist/licenses/, because the site distributes its Linux kernel.
import { copyFileSync, mkdirSync } from "node:fs"

const root = new URL("..", import.meta.url).pathname
mkdirSync(`${root}dist/licenses`, { recursive: true })
for (const [from, to] of [["LICENSE", "GPL-2.0"], ["LICENSE-MIT", "MIT"], ["THIRD-PARTY.md", "unkernel"]]) {
  copyFileSync(`${root}node_modules/unkernel/${from}`, `${root}dist/licenses/${to}.txt`)
}
