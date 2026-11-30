import { resolve } from "node:path"
import { defineConfig } from "vite"
import solid from "vite-plugin-solid"

const root = import.meta.dirname

export default defineConfig({
  root,
  plugins: [solid()],
  build: {
    outDir: "dist",
    // Keep old hashed chunks so pages already open during a rebuild don't break
    // their dynamic imports (Mermaid/docx/xlsx) mid-session.
    emptyOutDir: false,
    sourcemap: false,
  },
  server: {
    port: 5173,
    host: "127.0.0.1",
    proxy: {
      "/api": "http://127.0.0.1:34096",
      "/auth": "http://127.0.0.1:34096",
      "/openapi.json": "http://127.0.0.1:34096",
      "/health": "http://127.0.0.1:34096",
    },
  },
})
