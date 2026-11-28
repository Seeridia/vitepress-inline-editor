import { Readable } from "node:stream";
import { readFileSync } from "node:fs";
import { createEditorHandler } from "vitepress-inline-editor/server";

export function contributionOptions(env) {
  const endpoint = env.EDITOR_CONTRIBUTIONS_URL;
  const token = env.EDITOR_CONTRIBUTIONS_TOKEN;
  if (Boolean(endpoint) !== Boolean(token))
    throw new Error("Configure EDITOR_CONTRIBUTIONS_URL and EDITOR_CONTRIBUTIONS_TOKEN together");
  const identity = env.EDITOR_ACCOUNT_URL;
  if (identity && (!endpoint || new URL(identity).origin !== new URL(endpoint).origin))
    throw new Error("Configure editor identity and recording on the same community service");
  if (env.EDITOR_REQUIRE_ACCOUNT === "true" && !identity)
    throw new Error("This site requires EDITOR_ACCOUNT_URL for submissions");
  const cookieName = env.EDITOR_ACCOUNT_COOKIE;
  if (identity && (typeof cookieName !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(cookieName)))
    throw new Error("Set EDITOR_ACCOUNT_COOKIE to the host's reader session cookie name");
  return {
    submissionAccount: identity
      ? async (request) => {
          const cookies = (request.headers.get("cookie") || "")
            .split(/;\s*/)
            .filter((item) => item.startsWith(cookieName + "="))
            .join("; ");
          const response = await fetch(identity, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(8000),
            headers: { authorization: "Bearer " + token, cookie: cookies },
          });
          if (response.status === 401) return null;
          if (response.status === 428) return "name_required";
          if (!response.ok) throw new Error("Community identity temporarily unavailable");
          return response.json();
        }
      : undefined,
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
  };
}

export function githubHandler(env) {
  return createEditorHandler({
    ...contributionOptions(env),
    repository: env.CONTENT_REPOSITORY,
    branch: env.CONTENT_BRANCH ?? "main",
    include: JSON.parse(env.EDITOR_PATHS ?? '["playground/docs/guide.md"]'),
    origin: env.SITE_ORIGIN,
    sessionSecret: env.EDITOR_SESSION_SECRET,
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
