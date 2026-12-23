import { defineConfig } from "vite"
import { streamRestore } from "./stream-restore.ts"

export default defineConfig({
  // Relative, so the build works at any path, such as noise64.github.io/try-golem/.
  base: "./",
  plugins: [streamRestore()],
  build: { outDir: "../dist", emptyOutDir: true, target: "chrome137" },
  // unkernel loads its kernel and workers from next to its entry.
  optimizeDeps: { exclude: ["unkernel"] }
})
