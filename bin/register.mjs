import { createPrivateKey, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { Octokit } from "octokit";

const silentLog = { debug() {}, info() {}, warn() {}, error() {} };
const installUrl = (slug) =>
  "https://github.com/apps/" + encodeURIComponent(slug) + "/installations/new";
const escape = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/** Run the one-time GitHub manifest exchange on the operator's loopback interface. */
export async function registerGitHubApp(
  repository,
  configRoot,
  github = new Octokit({ log: silentLog }),
) {
  if (!/^[a-z\d][a-z\d-]*\/(?!\.{1,2}$)[\w.-]+$/i.test(repository)) {
    throw new Error("请输入目标仓库 owner/repo");
  }
  const [owner, repo] = repository.split("/");
  const directory = join(configRoot, owner, repo);
  const envFile = join(directory, "github.env");
  let existing;
  try {
    existing = parseEnv(await readFile(envFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (existing) {
    if (
      existing.CONTENT_REPOSITORY !== repository ||
      !existing.GITHUB_APP_SLUG ||
      !existing.GITHUB_APP_PRIVATE_KEY
    ) {
      throw new Error("已有配置需要维护者核对 " + envFile);
    }
    return { url: installUrl(existing.GITHUB_APP_SLUG), envFile };
  }
  const account = await github.rest.users.getByUsername({ username: owner });
  const settings =
    account.data.type === "Organization" ? "/organizations/" + owner + "/settings" : "/settings";
  const state = randomBytes(32).toString("hex");
  const action = "https://github.com" + settings + "/apps/new?state=" + state;
  await mkdir(directory, { recursive: true, mode: 0o700 });

  let origin;
  let exchanging = false;
  const server = createServer(async (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-content-type-options", "nosniff");
    const reply = (status, message) => {
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
      res.end(message);
    };
    if (req.method !== "GET" || req.headers.host !== origin.host)
      return reply(403, "需要从本机打开配置页");
    const url = new URL(req.url, origin);
    if (url.pathname === "/") {
      const manifest = {
        name: (owner + "-" + repo + "-editor").slice(0, 34),
        url: "https://github.com/" + repository,
        description: "将读者对文档的修订提交为 Pull Request，由仓库维护者审阅。",
        public: false,
        hook_attributes: { active: false },
        default_events: [],
        default_permissions: { contents: "write", pull_requests: "write" },
        redirect_url: new URL("/registered", origin).href,
      };
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "vpie_setup=" + state + "; HttpOnly; SameSite=Lax; Path=/registered",
        "content-security-policy":
          "default-src 'none'; form-action https://github.com; frame-ancestors 'none'; base-uri 'none'",
      });
      return res.end(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>配置站内投稿</title><main><h1>为 ' +
          repository +
          " 配置站内投稿</h1><p>注册私有 GitHub App，授予仓库内容和 Pull Request 的读写权限。安装时选择 Only select repositories，并勾选 " +
          repo +
          '。</p><form method="post" action="' +
          escape(action) +
          '"><input type="hidden" name="manifest" value="' +
          escape(JSON.stringify(manifest)) +
          '"><button type="submit">在 GitHub 注册</button></form></main></html>',
      );
    }
    if (url.pathname !== "/registered") return reply(404, "未知路径");
    const code = url.searchParams.get("code");
    const cookieMatches = (req.headers.cookie ?? "")
      .split(";")
      .some((part) => part.trim() === "vpie_setup=" + state);
    if (!cookieMatches || url.searchParams.get("state") !== state || !code)
      return reply(403, "请从本机配置页重新打开 GitHub");
    if (exchanging) return reply(409, "正在保存配置");
    exchanging = true;
    try {
      const { data } = await github.rest.apps.createFromManifest({ code });
      if (data.owner?.login?.toLowerCase() !== owner.toLowerCase() || !data.slug || !data.id) {
        throw new Error("注册的 App 所有者与目标仓库不一致");
      }
      const pem = createPrivateKey(data.pem).export({ type: "pkcs8", format: "pem" }).trimEnd();
      const env = [
        "CONTENT_REPOSITORY=" + repository,
        "GITHUB_APP_ID=" + data.id,
        "GITHUB_APP_SLUG=" + data.slug,
        'GITHUB_APP_PRIVATE_KEY="' + pem + '"',
        "EDITOR_SESSION_SECRET=" + randomBytes(32).toString("hex"),
        "",
      ].join("\n");
      // Publish a complete, owner-readable file without overwriting an earlier registration.
      const temp = join(directory, "." + randomUUID());
      await writeFile(temp, env, { flag: "wx", mode: 0o600 });
      try {
        await link(temp, envFile);
      } finally {
        await unlink(temp);
      }
      res.writeHead(303, { location: installUrl(data.slug) });
      res.end();
      server.close();
    } catch {
      exchanging = false;
      reply(502, "注册回调未完成。请检查 GitHub App 设置及本机配置目录后重试。");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = new URL("http://127.0.0.1:" + server.address().port);
  return { url: origin.href, envFile, server };
}
