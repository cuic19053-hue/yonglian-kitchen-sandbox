import { defineConfig } from "vite";
import { handleWorkspace } from "./backend/local.mjs";

export default defineConfig({
  plugins: [{ name: "workspace-api", configureServer(server) {
    server.middlewares.use((req, res, next) => req.url?.startsWith("/api/workspaces/") ? handleWorkspace(req, res).catch(next) : next());
  } }],
});
