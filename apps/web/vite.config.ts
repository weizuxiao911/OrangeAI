import { resolve } from "node:path"
import { defineConfig } from "vite"
import solid from "vite-plugin-solid"

const root = import.meta.dirname

// 开发代理跟随 server 端口（与源码启动 dev-restart.sh 的 PORT 一致）。
// 稳定 server 在别的端口时，用 PORT=<端口> bun run webapp:dev 覆盖。
const serverPort = process.env.PORT?.trim() || "34100"
const serverTarget = `http://127.0.0.1:${serverPort}`

// 分离部署：构建时 VITE_API_BASE=<server 地址> 把 API 指向独立 server；
// 留空则 web 由 server 同进程托管，请求走同源相对路径。
export default defineConfig({
  root,
  plugins: [solid()],
  define: {
    VITE_API_BASE: JSON.stringify(process.env.VITE_API_BASE?.trim() ?? ""),
  },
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
      "/api": serverTarget,
      "/auth": serverTarget,
      "/openapi.json": serverTarget,
      "/health": serverTarget,
    },
  },
})
