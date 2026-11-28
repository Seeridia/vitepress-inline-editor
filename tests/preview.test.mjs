import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { serveEditorPreview } from "../dist/preview/index.js";
import { withInlineEditor } from "../dist/vitepress/index.js";

test("the preview source route serves only a rendered, editable file at its built commit", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "editor-preview-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const path = "01 章节/01 核外电子 + 排布.md";
  const hidden = "01 章节/原稿.md";
  const markdown = "\ufeff# 核外电子\r\n\r\n正文。\n";
  await mkdir(join(root, "01 章节"));
  await writeFile(join(root, path), markdown);
  await writeFile(join(root, hidden), "draft");
  git("init", "--quiet");
  git("-c", "core.autocrlf=false", "add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-qm", "fixture");
  const revision = git("rev-parse", "HEAD");
  const config = withInlineEditor(
    { transformHtml: () => "host HTML" },
    {
      repoRoot: root,
      include: ["*/*.md"],
      staticPreview: { repository: "notes/test", branch: "pr-1" },
    },
  );
  const siteConfig = { srcDir: root, outDir: join(root, "dist") };
  for (const file of [path, hidden]) {
    const page = { filePath: file, frontmatter: { editLink: file !== hidden } };
    const meta = await config.transformPageData(page, { siteConfig });
    const html = await config.transformHtml("", file, {
      siteConfig,
      pageData: { ...page, ...meta },
    });
    assert.equal(html, "host HTML");
  }
  const assets = {
    async fetch(request) {
      const name = new URL(request.url).pathname;
      try {
        return Response.json(JSON.parse(await readFile(join(siteConfig.outDir, name), "utf8")));
      } catch {
        return new Response("not found", { status: 404 });
      }
    },
  };
  const source = (file, rev = revision) =>
    serveEditorPreview(
      new Request(
        "https://preview.example/api/editor/source?" +
          new URLSearchParams({ path: file, revision: rev }),
      ),
      assets,
    );
  const response = await source(path);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    path,
    markdown,
    repository: "notes/test",
    branch: "pr-1",
    draftOnly: true,
    baseCommit: revision,
    baseBlob: git("rev-parse", revision + ":" + path),
  });
  assert.equal((await source(hidden)).status, 404);
  assert.equal((await source(path, "0".repeat(40))).status, 404);
  const submit = await serveEditorPreview(
    new Request("https://preview.example/api/editor/submissions", { method: "POST" }),
    assets,
  );
  assert.equal(submit.status, 403);
  assert.equal((await submit.json()).code, "preview_only");
});
