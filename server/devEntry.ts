// Loaded by the Vite dev server (see vitePlugin.ts) so `vp dev` also serves the API.
import { createApp } from "./app.ts";
import { createDeps } from "./deps.ts";

const app = createApp(createDeps());

export function handle(request: Request): Response | Promise<Response> {
  return app.fetch(request);
}
