import { Readable } from "node:stream";
import { readFileSync } from "node:fs";
import { createEditorHandler } from "vitepress-inline-editor/server";

export function githubHandler(env) {
  const endpoint = env.EDITOR_CONTRIBUTIONS_URL;
  const token = env.EDITOR_CONTRIBUTIONS_TOKEN;
  if (Boolean(endpoint) !== Boolean(token))
    throw new Error("Configure EDITOR_CONTRIBUTIONS_URL and EDITOR_CONTRIBUTIONS_TOKEN together");
  return createEditorHandler({
    repository: env.CONTENT_REPOSITORY,
    branch: env.CONTENT_BRANCH ?? "main",
    include: JSON.parse(env.EDITOR_PATHS ?? '["playground/docs/guide.md"]'),
    origin: env.SITE_ORIGIN,
    sessionSecret: env.EDITOR_SESSION_SECRET,
    recordContribution: endpoint
      ? async (entry) => {
          const response = await fetch(endpoint, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
            headers: { authorization: "Bearer " + token, "content-type": "application/json" },
            body: JSON.stringify(entry),
          });
          if (!response.ok || (await response.json())?.ok !== true)
            throw new Error("Contribution service did not confirm storage");
        }
      : undefined,
    githubApp: {
      appId: env.GITHUB_APP_ID,
      installationId: env.GITHUB_INSTALLATION_ID,
      privateKey:
        env.GITHUB_APP_PRIVATE_KEY ??
        (env.GITHUB_APP_PRIVATE_KEY_FILE && readFileSync(env.GITHUB_APP_PRIVATE_KEY_FILE, "utf8")),
    },
  });
}
export async function serveRequest(req, res, origin, handle) {
  try {
    const request = new Request(new URL(req.url, origin), {
      method: req.method,
      headers: req.headers,
      ...(req.method === "GET" || req.method === "HEAD"
        ? {}
        : { body: Readable.toWeb(req), duplex: "half" }),
    });
    const result = await handle(request);
    res.writeHead(result.status, Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch {
    res.writeHead(500);
    res.end("Editor request failed");
  }
}
