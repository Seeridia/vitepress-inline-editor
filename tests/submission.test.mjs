import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRepositoryHandler } from "vitepress-inline-editor/server";
import { localRepository } from "../playground/local-repository.mjs";

async function setup(t, attribution = {}) {
  const dir = mkdtempSync(join(tmpdir(), "vpie-test-")),
    root = join(dir, "source");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(root);
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Editor test",
        "-c",
        "user.email=test@localhost",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: root, encoding: "utf8" },
    ).trim();
  git("init", "-q", "-b", "main");
  const original = "\uFEFF---\r\ntitle: 示例\r\n---\r\n\r\n请修正错宇。\r\n";
  writeFileSync(join(root, "note.md"), original);
  git("add", ".");
  git("commit", "-qm", "source");
  const base = git("rev-parse", "HEAD"),
    cache = join(dir, "cache");
  const store = localRepository(root, cache, "main");
  const origin = "http://localhost:4173";
  const options = {
    ...attribution,
    repository: "test/note",
    branch: "main",
    include: ["note.md"],
    origin,
    sessionSecret: "s".repeat(40),
  };
  const handler = createRepositoryHandler(options, store);
  const read = await handler(
    new Request(origin + "/api/editor/source?path=note.md&revision=" + base),
  );
  assert.equal(read.status, 200);
  const cookie = read.headers.get("set-cookie").split(";")[0];
  const file = await read.json();
  assert.equal(file.markdown, original);
  const draft = { ...file, submissionId: randomUUID(), markdown: original.replace("宇", "字") };
  const post = (body = draft, headers = {}) =>
    handler(
      new Request(origin + "/api/editor/submissions", {
        method: "POST",
        headers: { "content-type": "application/json", cookie, origin, ...headers },
        body: JSON.stringify(body),
      }),
    );
  return { post, draft, store, root, cache, git, base, original };
}
test("requires valid private attribution before opening a PR and binds it to retries", async (t) => {
  let entry;
  let online = false;
  const { post, draft, store, git, cache } = await setup(t, {
    resolveContributor(_request, claimed) {
      assert.equal(claimed.accountId, undefined);
      return { ...claimed, accountId: "site:42" };
    },
    recordContribution(value) {
      if (!online) throw Error("offline");
      entry = value;
    },
  });
  assert.equal((await post()).status, 422);
  assert.equal((await post({ ...draft, contributor: { name: "A", email: "bad" } })).status, 422);
  const body = {
    ...draft,
    contributor: { name: "  读者  ", email: "reader@example.test", accountId: "forged" },
  };
  let opened = 0;
  const open = store.openReview;
  store.openReview = (...args) => {
    opened++;
    return open(...args);
  };
  assert.equal((await post(body)).status, 503);
  assert.equal(opened, 0);
  online = true;
  const first = await post(body);
  assert.equal(first.status, 201);
  const receipt = await first.text();
  assert.ok(!receipt.includes(body.contributor.email));
  assert.deepEqual(entry.contributor, {
    name: "读者",
    email: "reader@example.test",
    accountId: "site:42",
  });
  assert.equal(entry.path, draft.path);
  assert.ok(
    !git("--git-dir", join(cache, "reviews.git"), "show", "-s", "--format=%B", entry.head).includes(
      body.contributor.email,
    ),
  );
  assert.equal((await post(body)).status, 200);
  assert.equal(
    (await post({ ...body, contributor: { ...body.contributor, email: "other@example.test" } }))
      .status,
    409,
  );
  assert.equal(opened, 1);
});
test("concurrent submissions produce a single-file, one-character Git commit and one review", async (t) => {
  const { post, draft, cache, git, base } = await setup(t);
  const responses = await Promise.all([post(), post()]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 201]);
  const [a, b] = await Promise.all(responses.map((r) => r.json()));
  assert.equal(a.review.url, b.review.url);
  const ref = "editor/" + a.review.url.split("/").at(-1);
  const bare = join(cache, "reviews.git");
  assert.equal(git("--git-dir", bare, "rev-list", "--count", base + ".." + ref), "1");
  assert.equal(git("--git-dir", bare, "diff", "--name-only", base, ref), "note.md");
  assert.equal(
    execFileSync("git", ["--git-dir", bare, "show", ref + ":note.md"], { encoding: "utf8" }),
    draft.markdown,
  );
  assert.equal((await post({ ...draft, markdown: "其他" })).status, 409);
});
test("retries after a committed change and after the review was created find the same work", async (t) => {
  const { post, store } = await setup(t);
  const open = store.openReview;
  store.openReview = () => {
    throw Error("temporary outage");
  };
  assert.equal((await post()).status, 503);
  store.openReview = (...args) => {
    open(...args);
    throw Error("lost response");
  };
  const recovered = await post();
  assert.equal(recovered.status, 200);
  store.openReview = open;
  assert.equal((await (await post()).json()).review.url, (await recovered.json()).review.url);
});
test("original version, allowed files, origin, session and protected content are validated", async (t) => {
  const { post, draft, root, git, cache, original } = await setup(t);
  assert.equal((await post(draft, { origin: "http://other.test" })).status, 403);
  assert.equal((await post(draft, { cookie: "" })).status, 403);
  assert.equal((await post({ ...draft, path: "../other.md" })).status, 403);
  assert.equal(
    (await post({ ...draft, markdown: original.replace("title: 示例", "title: 新题目") })).status,
    422,
  );
  assert.equal((await (await post({ ...draft, markdown: original })).json()).state, "unchanged");
  writeFileSync(join(root, "note.md"), "更新后的笔记\n");
  git("commit", "-qam", "update");
  localRepository(root, cache, "main");
  const result = await post();
  assert.equal(result.status, 409);
  assert.equal((await result.json()).code, "stale_source");
});
test("unrelated changes on the target branch survive a reader submission", async (t) => {
  const { post, root, git, cache, draft } = await setup(t);
  writeFileSync(join(root, "other.md"), "另一篇文章\n");
  git("add", "other.md");
  git("commit", "-qm", "edit other article");
  localRepository(root, cache, "main");
  const result = await post();
  assert.equal(result.status, 201);
  const { review } = await result.json();
  const ref = "editor/" + review.url.split("/").at(-1);
  assert.equal(
    git("--git-dir", join(cache, "reviews.git"), "rev-parse", ref + "^"),
    git("rev-parse", "HEAD"),
  );
  assert.equal(
    git("--git-dir", join(cache, "reviews.git"), "diff", "--name-only", "main", ref),
    draft.path,
  );
});
