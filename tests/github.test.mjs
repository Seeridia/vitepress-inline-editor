import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import test from "node:test";

test("Octokit authenticates as an installation and submits exactly one Markdown file to an App-owned PR", async (t) => {
  const base = "a".repeat(40),
    blob = "b".repeat(40),
    commit = "c".repeat(40);
  const original = "\uFEFF正文。\r\n";
  const path = "笔记/一.md";
  const markdown = original.replace("正", "全");
  const repository = "fixture/notes";
  const origin = "https://notes.example";
  const json = (value, status = 200) => Response.json(value, { status });
  let branch, tip, pr, additions, commitMessage, credit;
  let creditReady = false;
  const creditToken = randomUUID();
  const contributor = { name: "测试读者", email: "reader@example.test" };
  let installed = false,
    lookups = 0;
  const reads = { tree: 0, blob: 0, baseCommit: 0 };
  const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
    type: "pkcs8",
    format: "pem",
  });
  // Import Octokit only after installing the HTTP fixture so every SDK request stays local.
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin === "https://credits.example.test") {
      assert.equal(req.method, "POST");
      assert.equal(req.headers.get("authorization"), "Bearer " + creditToken);
      if (!creditReady) return new Response("<html>wrong upstream</html>");
      credit = await req.json();
      return json({ ok: true }, 201);
    }
    const route = req.method + " " + decodeURIComponent(url.pathname);
    if (route === "GET /repos/fixture/notes/installation") {
      lookups++;
      assert.match(req.headers.get("authorization"), /^bearer [^.]+\.[^.]+\.[^.]+$/i);
      return installed ? json({ id: 7 }) : json({ message: "Not Found" }, 404);
    }
    if (route === "POST /app/installations/7/access_tokens") {
      assert.match(req.headers.get("authorization"), /^bearer [^.]+\.[^.]+\.[^.]+$/i);
      return json(
        {
          token: "installation-token",
          expires_at: new Date(Date.now() + 3600000).toISOString(),
          permissions: { contents: "write", pull_requests: "write" },
        },
        201,
      );
    }
    assert.match(req.headers.get("authorization"), /installation-token$/);
    if (route === "POST /graphql") {
      const { query, variables } = await req.json();
      if (query.includes("... on Tree")) {
        reads.tree++;
        assert.deepEqual(variables, { owner: "fixture", repo: "notes", directory: base + ":笔记" });
        return json({
          data: {
            repository: {
              object: {
                entries: [
                  { name: "一.md", mode: 0o100644, oid: blob, size: Buffer.byteLength(original) },
                ],
              },
            },
          },
        });
      }
      const { input } = variables;
      commitMessage = input.message.body;
      assert.ok(!JSON.stringify(input).includes(contributor.email));
      assert.deepEqual(input.branch, { repositoryNameWithOwner: repository, branchName: branch });
      assert.equal(input.expectedHeadOid, base);
      additions = input.fileChanges.additions;
      tip = commit;
      return json({ data: { createCommitOnBranch: { commit: { oid: commit } } } });
    }
    const resource = route.replace("/repos/" + repository, "");
    if (resource === "GET /git/ref/heads/main") return json({ object: { sha: base } });
    if (resource === "GET /git/blobs/" + blob) {
      reads.blob++;
      return json({
        sha: blob,
        encoding: "base64",
        content: Buffer.from(original).toString("base64"),
      });
    }
    if (resource === "GET /pulls") {
      assert.equal(url.searchParams.get("state"), "all");
      assert.equal(url.searchParams.get("base"), "main");
      return json(pr ? [pr] : []);
    }
    if (resource.startsWith("GET /git/ref/heads/editor/"))
      return tip ? json({ object: { sha: tip } }) : json({ message: "Not Found" }, 404);
    if (resource === "POST /git/refs") {
      const data = await req.json();
      assert.equal(data.sha, base);
      assert.match(data.ref, /^refs\/heads\/editor\/[a-f0-9]{40}$/);
      branch = data.ref.slice("refs/heads/".length);
      tip = base;
      return json({ ref: data.ref, object: { sha: base } }, 201);
    }
    if (resource === "GET /git/commits/" + base) {
      reads.baseCommit++;
      return json({ message: "Initial article" });
    }
    if (resource === "GET /git/commits/" + commit) return json({ message: commitMessage });
    if (resource === "POST /pulls") {
      assert.equal(tip, commit);
      const body = await req.json();
      assert.deepEqual(credit, { repository, branch: "main", head: branch, path, contributor });
      assert.ok(!JSON.stringify(body).includes(contributor.email));
      assert.equal(body.head, branch);
      assert.equal(body.base, "main");
      pr = {
        body: body.body,
        number: 3,
        state: "open",
        html_url: "https://github.example/fixture/notes/pull/3",
      };
      return json(pr, 201);
    }
    throw Error("Unexpected Octokit request " + resource);
  });
  const { createEditorHandler } = await import("vitepress-inline-editor/server");
  const options = {
    repository,
    branch: "main",
    include: [path],
    origin,
    sessionSecret: "s".repeat(40),
    githubApp: { appId: "4", privateKey },
  };
  const { githubHandler } = await import("../bin/http.mjs");
  const handle = githubHandler({
    CONTENT_REPOSITORY: repository,
    CONTENT_BRANCH: "main",
    EDITOR_PATHS: JSON.stringify([path]),
    SITE_ORIGIN: origin,
    EDITOR_SESSION_SECRET: options.sessionSecret,
    GITHUB_APP_ID: "4",
    GITHUB_APP_PRIVATE_KEY: privateKey,
    EDITOR_CONTRIBUTIONS_URL: "https://credits.example.test/api/internal/editor-contributions",
    EDITOR_CONTRIBUTIONS_TOKEN: creditToken,
  });
  const sourceUrl = origin + "/api/editor/source?" + new URLSearchParams({ path, revision: base });
  const beforeInstall = await handle(new Request(sourceUrl));
  assert.equal(beforeInstall.status, 503);
  assert.equal((await beforeInstall.json()).code, "app_not_installed");
  installed = true;
  const read = await handle(
    new Request(origin + "/api/editor/source?" + new URLSearchParams({ path, revision: base })),
  );
  assert.equal(read.status, 200);
  assert.equal((await read.json()).markdown, original);
  const cookie = read.headers.get("set-cookie").split(";")[0];
  const draft = {
    path,
    submissionId: randomUUID(),
    baseCommit: base,
    baseBlob: blob,
    markdown,
    contributor,
  };
  const post = () =>
    handle(
      new Request(origin + "/api/editor/submissions", {
        method: "POST",
        headers: { origin, cookie, "content-type": "application/json" },
        body: JSON.stringify(draft),
      }),
    );
  Object.assign(reads, { tree: 0, blob: 0, baseCommit: 0 });
  assert.equal((await (await post()).json()).code, "contribution_unavailable");
  assert.deepEqual(reads, { tree: 1, blob: 1, baseCommit: 0 });
  assert.equal(pr, undefined);
  creditReady = true;
  const created = await post();
  assert.equal(created.status, 201);
  assert.deepEqual(additions, [{ path, contents: Buffer.from(markdown).toString("base64") }]);
  assert.deepEqual((await created.json()).review, {
    provider: "github",
    state: "open",
    number: 3,
    url: pr.html_url,
  });
  pr.state = "closed";
  const retried = await post();
  assert.equal(retried.status, 200);
  assert.equal((await retried.json()).review.state, "closed");
  assert.equal(lookups, 2);
  const explicit = createEditorHandler({
    ...options,
    githubApp: { ...options.githubApp, installationId: "7" },
  });
  assert.equal((await explicit(new Request(sourceUrl))).status, 200);
  assert.equal(lookups, 2);
});
