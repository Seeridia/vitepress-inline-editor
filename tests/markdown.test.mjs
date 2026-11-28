import assert from "node:assert/strict";
import test from "node:test";
import { editedFragment, frontmatterEnd } from "../dist/markdown/document.js";
import { acceptsChange } from "../dist/markdown/policy.js";
import { withInlineEditor } from "vitepress-inline-editor/vitepress";

test("frontmatter offsets preserve the BOM and original line endings", () => {
  const prefix = "\uFEFF---\r\ntitle: 笔记\r\n---\r\n";
  assert.equal(frontmatterEnd(prefix + "\r\n正文"), prefix.length);
  assert.equal(frontmatterEnd("---\nunfinished"), 14);
});
test("entering and leaving rich text does not adopt its formatting choices", () => {
  const original = "__原有__ 标记";
  assert.equal(editedFragment(original, "**原有** 标记\n", "**原有** 标记\n"), original);
  assert.equal(editedFragment(original, "**原有** 标记\n", "**原有** 标点\n"), "__原有__ 标点");
  assert.equal(editedFragment("| 小  | 大 |", "|小|大|", "|较小|大|"), "| 较小  | 大 |");
  assert.equal(editedFragment("| 小  | 大 |", "|小|大|", "|小值|大|"), "| 小值  | 大 |");
  assert.equal(
    editedFragment("甲\r\n__中__\n乙", "甲\n**中**\n乙\n", "一\n**中**\n二\n"),
    "一\r\n__中__\n二",
  );
});
test("interpolation and component bodies keep their original source", () => {
  for (const block of ["{{\n  example\n}}", "<ReaderCard>\n\nexample\n\n</ReaderCard>"]) {
    const original = block + "\n\n正文。\n";
    assert(acceptsChange(original, original.replace("正文", "文章")));
    assert(!acceptsChange(original, original.replace("example", "revision")));
  }
});
test("quote prose and literal table cell text can change while host syntax stays protected", () => {
  const source = [
    "> [!NOTE]",
    "> 原文 $x^2$",
    "",
    "<table>",
    '<tr><th rowspan="2">标题</th>',
    '<td colspan="2">A &amp; B<sub>2</sub></td></tr>',
    "<tr><td>{{ value }}</td></tr>",
    "</table>",
  ].join("\n");
  assert(
    acceptsChange(
      source,
      source.replace("原文", "修改").replace("标题", "表头").replace("B<sub>", "C<sub>"),
    ),
  );
  assert(acceptsChange("一行\n", "> 一行\n"));
  assert(acceptsChange("> 引用\n", "引用\n"));
  for (const [before, after] of [
    ["[!NOTE]", "[!TIP]"],
    ['rowspan="2"', 'rowspan="1"'],
    ["<sub>2</sub>", "<sup>2</sup>"],
    ["{{ value }}", "{{ other }}"],
    ["标题", "<Widget />"],
  ])
    assert.equal(acceptsChange(source, source.replace(before, after)), false);
});
test("ordinary text can change around protected markup, with source checks on the server", () => {
  const text =
    '---\ntitle: a\n---\n# 基础 <Badge type="tip" text="示例" />\n\n理解 $\\ce{H2O}$。\n\n<img src="./a.svg" width="160" alt="&keep-color">\n';
  assert(acceptsChange(text, text.replace("理解", "认识")));
  assert(acceptsChange(text, text.replace("基础", "入门")));
  for (const changed of [
    text.replace("title: a", "title: b"),
    text.replace("160", "180"),
    text + "\n<Widget />",
    text + "\n<<< ./sample.ts",
  ])
    assert(!acceptsChange(text, changed));
});
test("ordinary TeX and mhchem formulas can be added, edited and removed in source", () => {
  const source = "> 水 $\\ce{H2O}$\r\n\r\n| $n$ | $n$ |\r\n\r\n$$\r\nE = mc^2\r\n$$\r\n";
  const edited = source
    .replace("H2O", "H2O(l)")
    .replace("$n$ |\r", "$n+1$ |\r")
    .replace("mc^2", "\\frac{a}{b}");
  assert(acceptsChange(source, edited));
  assert(acceptsChange(source, source + "\n$$\\ce{Na}<\\ce{Mg}$$\n"));
  const aligned = "$\\begin{aligned}\n  a &= b \\\\\n  c &= d\n\\end{aligned}$";
  assert(acceptsChange(aligned, aligned.replace("c &= d", "c &= 2d")));
  assert(acceptsChange(source, source.replace("$\\ce{H2O}$", "")));
  const custom = "宿主公式 $\\siteMacro{x}$，正文。";
  assert(acceptsChange(custom, custom.replace("正文", "说明")));
  assert(acceptsChange(custom, custom.replace("\\siteMacro{x}", "x^2")));
  for (const proposed of [
    "$\\frac{a}$",
    "$\\siteMacro{y}$",
    "$$\nunclosed",
    "$<ReaderCard />$",
    "$\\href{https://example.test}{x}$",
    "$\{\{ reader \}\}$",
  ]) {
    assert.equal(acceptsChange("正文", proposed), false, proposed);
  }
  assert(!acceptsChange("`$x$`", "`$y$`"));
  assert(
    !acceptsChange("<ReaderCard>\n\n$x$\n\n</ReaderCard>", "<ReaderCard>\n\n$y$\n\n</ReaderCard>"),
  );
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
