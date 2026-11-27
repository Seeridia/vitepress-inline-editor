#!/usr/bin/env node
import { createServer } from "node:http";
import { loadEnvFile } from "node:process";
import { parseArgs } from "node:util";
import { githubHandler, serveRequest } from "./http.mjs";

const { values } = parseArgs({ options: { "env-file": { type: "string" } } });
if (values["env-file"]) loadEnvFile(values["env-file"]);
const handler = githubHandler(process.env);
const origin = new URL(process.env.SITE_ORIGIN).origin;
createServer((req, res) => {
  if (!req.url?.startsWith("/api/editor/")) {
    res.writeHead(404);
    res.end();
    return;
  }
  void serveRequest(req, res, origin, handler);
}).listen(Number(process.env.PORT ?? 8787), process.env.HOST ?? "127.0.0.1");
