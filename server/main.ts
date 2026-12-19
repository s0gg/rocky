#!/usr/bin/env node
// Production entry: serves the built client from dist/ and the API on one port.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";
import { createDeps } from "./deps.ts";

const { values } = parseArgs({
  options: {
    port: { type: "string", short: "p", default: process.env.PORT ?? "4747" },
    host: { type: "string", default: "127.0.0.1" },
    open: { type: "boolean", default: false },
  },
});

const distDir = join(import.meta.dirname, "..", "dist");
if (!existsSync(join(distDir, "index.html"))) {
  console.error("dist/ was not found. Run `vp build` first (or use `pnpm serve`).");
  process.exit(1);
}

const app = createApp(createDeps());
app.use("/*", serveStatic({ root: distDir }));
const indexHtml = await readFile(join(distDir, "index.html"), "utf8");
app.get("*", (c) => c.html(indexHtml));

const port = Number(values.port);
const server = serve({ fetch: app.fetch, port, hostname: values.host }, (info) => {
  const url = `http://${values.host === "0.0.0.0" ? "localhost" : values.host}:${info.port}`;
  console.log(`Rocky is running at ${url}`);
  if (values.open) {
    const opener =
      process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
    spawn(opener, [url], { stdio: "ignore", detached: true })
      .on("error", () => undefined)
      .unref();
  }
});

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE")
    console.error(`Port ${port} is already in use. Try --port <number>.`);
  else console.error(error);
  process.exit(1);
});
