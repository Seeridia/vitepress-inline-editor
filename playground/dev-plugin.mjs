import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRepositoryHandler } from "vitepress-inline-editor/server";
import { localRepository } from "./local-repository.mjs";
import { githubHandler, serveRequest } from "../bin/http.mjs";

export function playgroundApi(root, include = ["playground/docs/guide.md"]) {
  function configure(server) {
    const live = process.env.EDITOR_BACKEND === "github";
    const branch = execFileSync("git", ["branch", "--show-current"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
    const cache = join(root, "playground/.vitepress/cache/inline-editor");
    const store = live ? null : localRepository(root, cache, branch);
    let secret;
    if (store) {
      const file = join(cache, "session.key");
      try {
        writeFileSync(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
      }
      secret = readFileSync(file, "utf8");
    }
    const handlers = new Map();
    server.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith("/api/editor/")) return next();
      const host = req.headers.host ?? "";
      if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const origin = "http://" + host;
      if (!handlers.has(origin))
        handlers.set(
          origin,
          live
            ? githubHandler({ ...process.env, SITE_ORIGIN: origin })
            : createRepositoryHandler(
                {
                  repository: "local/playground",
                  branch,
                  include,
                  origin,
                  sessionSecret: secret,
                },
                store,
              ),
        );
      if (store && req.method === "GET" && req.url.startsWith("/api/editor/local-reviews/")) {
        const patch = store.patch(req.url.split("/").at(-1));
        res.writeHead(patch === null ? 404 : 200, {
          "content-type": "text/plain; charset=utf-8",
          "x-content-type-options": "nosniff",
          "cache-control": "no-store",
        });
        res.end(patch);
        return;
      }
      void serveRequest(req, res, origin, handlers.get(origin));
    });
  }
  return { name: "inline-editor-playground-api", configureServer: configure };
}
