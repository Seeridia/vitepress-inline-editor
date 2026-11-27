import assert from "node:assert/strict";
import test from "node:test";
import { articleBlocks, editedFragment, frontmatterEnd } from "../dist/markdown/document.js";
import { acceptsChange } from "../dist/markdown/policy.js";
import { withInlineEditor } from "vitepress-inline-editor/vitepress";

test("source ranges preserve BOM, CRLF, an emoji and the second occurrence of a paragraph", () => {
  const raw = "\uFEFF---\r\ntitle: 笔记\r\n---\r\n\r\n同一句𠮷。\r\n\r\n同一句𠮷。\r\n";
  const blocks = articleBlocks(raw);
  assert.equal(blocks.length, 2);
  const block = blocks[1];
  assert.equal(raw.slice(block.start, block.end), "同一句𠮷。");
  assert.equal(
    raw.slice(0, block.start) +
      editedFragment(block.raw, "同一句𠮷。\n", "同一段𠮷。\n") +
      raw.slice(block.end),
    raw.replace(/句𠮷。\r\n$/, "段𠮷。\r\n"),
  );
  assert.equal(frontmatterEnd("---\nunfinished"), 14);
});
test("entering and leaving rich text does not adopt its formatting choices", () => {
  const original = "__原有__ 标记";
  assert.equal(editedFragment(original, "**原有** 标记\n", "**原有** 标记\n"), original);
  assert.equal(editedFragment(original, "**原有** 标记\n", "**原有** 标点\n"), "__原有__ 标点");
  assert.equal(
    editedFragment("甲\r\n__中__\n乙", "甲\n**中**\n乙\n", "一\n**中**\n二\n"),
    "一\r\n__中__\n二",
  );
});
test("multiline formulas, interpolation and component bodies keep their original source", () => {
  for (const block of [
    "$$\nE = mc^2\n$$",
    "{{\n  example\n}}",
    "<ReaderCard>\n\nexample\n\n</ReaderCard>",
  ]) {
    const original = block + "\n\n正文。\n";
    assert(acceptsChange(original, original.replace("正文", "文章")));
    assert(!acceptsChange(original, original.replace(/mc\^2|example/, "revision")));
  }
});
test("ordinary text can change around protected markup, with source checks on the server", () => {
  const text =
    '---\ntitle: a\n---\n# 基础 <Badge type="tip" text="示例" />\n\n理解 $\\ce{H2O}$。\n\n<img src="./a.svg" width="160" alt="&keep-color">\n';
  assert(acceptsChange(text, text.replace("理解", "认识")));
  assert(acceptsChange(text, text.replace("基础", "入门")));
  for (const changed of [
    text.replace("title: a", "title: b"),
    text.replace("160", "180"),
    text.replace("H2O", "CO2"),
    text + "\n<Widget />",
    text + "\n<<< ./sample.ts",
  ])
    assert(!acceptsChange(text, changed));
});
test("host hook, real Chinese source path and page opt-out are preserved", async () => {
  const options = {
    repoRoot: process.cwd(),
    revision: "a".repeat(40),
    include: ["playground/docs/**/*.md"],
  };
  const config = withInlineEditor(
    {
      vite: { optimizeDeps: { include: ["host-helper"], exclude: ["host-lazy-module"] } },
      transformPageData: () => ({ hello: "ok" }),
    },
    options,
  );
  assert(config.vite.optimizeDeps.include.includes("host-helper"));
  assert(config.vite.optimizeDeps.exclude.includes("host-lazy-module"));
  assert(config.vite.optimizeDeps.exclude.includes("vitepress-inline-editor"));
  const context = { siteConfig: { srcDir: process.cwd() + "/playground/docs" } };
  const page = { filePath: "章节/示例.md", relativePath: "short.md", frontmatter: {} };
  const result = await config.transformPageData(page, context);
  assert.equal(result.inlineEditor.path, "playground/docs/章节/示例.md");
  assert.equal(result.hello, "ok");
  assert.deepEqual(await config.transformPageData({ ...page, params: {} }, context), {
    hello: "ok",
  });
});
