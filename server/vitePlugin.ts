import { getRequestListener } from "@hono/node-server";
import type { Plugin } from "vite-plus";

/** Serves `/api/*` from the Hono app inside the Vite dev server. */
export function rockyApi(): Plugin {
  return {
    name: "rocky-api",
    apply: "serve",
    configureServer(server) {
      const listener = getRequestListener(async (request) => {
        const mod = (await server.ssrLoadModule(
          "/server/devEntry.ts",
        )) as typeof import("./devEntry.ts");
        return mod.handle(request);
      });
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith("/api/")) return next();
        listener(req, res).catch(next);
      });
    },
  };
}
