import { expect, test } from "@playwright/test";

test("workspace styles and formula fonts follow the editor lifecycle", async ({ page }) => {
  await page.goto("/guide");
  const edit = page.getByRole("button", { name: "编辑此页" });
  await expect(edit).toBeVisible();
  const workspaceNonces = () =>
    page.evaluate(() =>
      Array.from(document.head.querySelectorAll("style"))
        .filter((style) => style.textContent.includes(".vpie-workspace"))
        .map((style) => style.nonce),
    );
  await expect.poll(workspaceNonces).toEqual([]);
  await page.evaluate(() => {
    const meta = document.createElement("meta");
    meta.setAttribute("property", "csp-nonce");
    meta.nonce = "test-editor-nonce";
    document.head.append(meta);
  });

  await edit.click();
  await expect(page.getByRole("textbox", { name: "文章正文" })).toBeVisible();
  await expect.poll(workspaceNonces).toEqual(["test-editor-nonce"]);
  const fonts = await page.evaluate(async () =>
    (await document.fonts.load("16px KaTeX_Main", "x")).map((font) => font.status),
  );
  expect(fonts).toContain("loaded");

  await page.getByRole("button", { name: "关闭编辑" }).click();
  await expect(edit).toBeVisible();
  await expect.poll(workspaceNonces).toEqual([]);
});

async function selectText(locator, text, length = text.length) {
  await locator.evaluate(
    (el, { text, length }) => {
      el.closest("[contenteditable=true]").focus();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode,
          index = node.textContent.indexOf(text);
        if (index < 0) continue;
        window.getSelection().setBaseAndExtent(node, index, node, index + length);
        document.dispatchEvent(new Event("selectionchange"));
        return;
      }
      throw Error("Text not found: " + text);
    },
    { text, length },
  );
}

function savedDraft(page) {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((item) => item.startsWith("vpie:"));
    return key ? JSON.parse(localStorage.getItem(key))?.draft : undefined;
  });
}

test("a reader edits one character, restores the draft and reviews the resulting real local Git diff", async ({
  page,
  context,
}) => {
  await page.goto("/guide");
  await page.getByRole("button", { name: "编辑此页" }).click();
  await expect(page.locator(".vpie-document mjx-container")).toBeVisible();
  await expect(page.locator("main.main")).toBeHidden();
  await expect(
    page.getByRole("textbox", { name: "文章正文" }).getByRole("img", { name: "&keep-color" }),
  ).toHaveAttribute("width", "160");
  await selectText(
    page.locator(".vpie-document").getByText("请在这里修正错宇。", { exact: true }),
    "宇",
  );
  await page.keyboard.insertText("字");
  await page.reload();
  await page.getByRole("button", { name: "编辑此页" }).click();
  await expect(page.locator(".vpie-document")).toContainText("请在这里修正错字。");
  await page.getByRole("button", { name: "分屏预览" }).click();
  await expect(page.locator(".cm-content")).toContainText("错字");
  await expect(page.getByLabel("实时预览")).toContainText("错字");
  await page.getByRole("button", { name: "完成编辑" }).click();
  await expect(page.locator(".vpie-remove")).toHaveText("− 请在这里修正错宇。\n");
  await expect(page.locator(".vpie-add")).toHaveText("+ 请在这里修正错字。\n");
  await page.getByRole("button", { name: "提交修改" }).click();
  await expect(page.getByLabel("用户名")).toBeFocused();
  await page.getByLabel("用户名").fill("投稿测试者");
  await page.getByLabel("邮箱").fill("reader@example.test");
  await page.getByRole("button", { name: "提交修改" }).click();
  const link = page.getByRole("link", { name: "查看本地审阅稿" });
  await expect(link).toBeVisible();
  const response = await context.request.get(await link.getAttribute("href"));
  const changed = (await response.text()).split("\n").filter((l) => /^[+-](?![+-])/.test(l));
  expect(changed).toEqual(["-请在这里修正错宇。", "+请在这里修正错字。"]);
  await page.reload();
  await page.getByRole("button", { name: "编辑此页" }).click();
  await page.getByRole("button", { name: "源码", exact: true }).click();
  await page.locator(".cm-content").press("End");
  await page.keyboard.insertText("补");
  await page.getByRole("button", { name: "完成编辑" }).click();
  await expect(page.getByLabel("用户名")).toHaveValue("投稿测试者");
  await expect(page.getByLabel("邮箱")).toHaveValue("reader@example.test");
});

test("mobile source and split modes share a draft; opening or switching modes creates no changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/guide");
  await page.getByRole("button", { name: "编辑此页" }).click();
  await selectText(
    page.locator(".vpie-document").getByText("请在这里修正错宇。", { exact: true }),
    "请",
    0,
  );
  await page.locator(".ProseMirror").waitFor();
  for (const name of ["源码", "分屏预览", "可视化", "源码"])
    await page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("button", { name: "完成编辑" })).toBeDisabled();
  const edit = page.locator(".cm-content");
  await edit.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("补充说明");
  await page.getByRole("button", { name: "分屏预览" }).click();
  await expect(page.getByLabel("实时预览")).toContainText("补充说明");
  await page.getByRole("button", { name: "关闭编辑" }).click();
  await expect(page.locator("main.main")).toBeVisible();
  await expect(page.getByRole("button", { name: "编辑此页" })).toBeFocused();
});

test("a stale draft applies its correction on top of a newer article", async ({ page }) => {
  const revision = "f".repeat(40);
  let base, submitted;
  await page.route("**/api/editor/source?**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("revision") === revision) {
      await route.fulfill({
        json: {
          ...base,
          baseCommit: revision,
          baseBlob: "e".repeat(40),
          markdown: base.markdown + "\n维护者新加的结论。\n",
        },
      });
    } else {
      const response = await route.fetch();
      base = await response.json();
      await route.fulfill({ response });
    }
  });
  await page.route("**/api/editor/submissions", async (route) => {
    submitted = route.request().postDataJSON();
    if (submitted.baseCommit !== revision)
      return route.fulfill({
        status: 409,
        json: { code: "stale_source", message: "原文已更新", latestRevision: revision },
      });
    await route.fulfill({
      status: 201,
      json: {
        review: {
          number: 2,
          provider: "github",
          state: "open",
          url: "https://example.org/review/2",
        },
      },
    });
  });
  await page.goto("/guide");
  await page.getByRole("button", { name: "编辑此页" }).click();
  await selectText(
    page.locator(".vpie-document").getByText("请在这里修正错宇。", { exact: true }),
    "请",
    0,
  );
  const editable = page.locator(".ProseMirror");
  await editable.waitFor();
  await page.keyboard.insertText("现在");
  await page.getByRole("button", { name: "完成编辑" }).click();
  await page.getByLabel("用户名").fill("读者");
  await page.getByLabel("邮箱").fill("reader@example.test");
  await page.getByRole("button", { name: "提交修改" }).click();
  await page.getByRole("button", { name: "把我的改动应用到新版" }).click();
  await page.getByRole("button", { name: "提交修改" }).click();
  await expect(page.getByRole("link", { name: "查看 PR #2" })).toBeVisible();
  expect(submitted.markdown).toBe(
    base.markdown.replace("请在这里", "现在请在这里") + "\n维护者新加的结论。\n",
  );
});

test("a mode change waits for Chinese composition and preserves the formula beside the edited text", async ({
  page,
  context,
}) => {
  await page.goto("/guide");
  await page.getByRole("button", { name: "编辑此页" }).click();
  await selectText(page.locator(".vpie-document p").filter({ hasText: "水的化学式是" }), "水", 0);
  const editable = page.locator(".ProseMirror");
  await editable.waitFor();
  const input = await context.newCDPSession(page);
  await input.send("Input.imeSetComposition", { text: "纯", selectionStart: 1, selectionEnd: 1 });
  await page.getByRole("button", { name: "分屏预览" }).dispatchEvent("click");
  await expect(page.getByRole("button", { name: "可视化" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await input.send("Input.insertText", { text: "纯" });
  await expect(page.locator(".cm-content")).toContainText("纯水的化学式是 $\\ce{H2O}$。");
  await expect(page.getByLabel("实时预览").locator("mjx-container")).toBeVisible();
});

test("source editing and undo preserve a BOM and existing mixed line endings", async ({ page }) => {
  const raw = "\uFEFF---\r\ntitle: 示例\r\n---\r\n\r\n第一段。\r\n\r\n第二段。\n";
  await page.route("**/api/editor/source?**", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), markdown: raw } });
  });
  await page.goto("/guide");
  await page.getByRole("button", { name: "编辑此页" }).click();
  await page.getByRole("button", { name: "源码", exact: true }).click();
  const content = page.locator(".cm-content");
  await content.waitFor();
  await content.evaluate((el) => {
    el.focus();
    const line = [...el.querySelectorAll(".cm-line")].find((n) => n.textContent === "第一段。");
    const text = line.firstChild;
    window.getSelection().setBaseAndExtent(text, 1, text, 2);
    document.dispatchEvent(new Event("selectionchange"));
  });
  await page.keyboard.insertText("三");
  await expect.poll(() => savedDraft(page)).toBe(raw.replace("第一", "第三"));
  await page.getByRole("button", { name: "分屏预览" }).click();
  await content.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("button", { name: "完成编辑" })).toBeDisabled();
});

test("one document edits quotes and both table formats without reformatting neighboring source", async ({
  page,
}) => {
  const raw =
    '---\ntitle: 原稿\n---\n\n# 标题\n\n> 引用原文 $x^2$\n\n| 表头 | 右栏 |\n| :--- | ---: |\n| 原值 | 第二格 |\n\n<table>\n<tr><th rowspan="2">保留</th><td> 数值 </td></tr>\n<tr><td>下行</td></tr>\n</table>\n\n__正文__\n';
  await page.route("**/api/editor/source?**", async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, json: { ...(await r.json()), markdown: raw } });
  });
  await page.goto("/guide");
  await page.getByRole("button", { name: "编辑此页" }).click();
  const body = page.getByRole("textbox", { name: "文章正文" });
  await expect(body).toHaveCount(1);
  for (const [cell, before, after] of [
    [body.locator("blockquote p"), "引用原文", "引用新文"],
    [body.getByRole("cell", { name: "原值", exact: true }), "原值", "新值"],
    [body.getByRole("cell", { name: "数值", exact: true }), "数值", "新数值"],
  ]) {
    await selectText(cell, before);
    await page.keyboard.insertText(after);
  }
  await expect(body.locator("th[rowspan='2']")).toHaveText("保留");
  const expected = raw
    .replace("引用原文", "引用新文")
    .replace("原值", "新值")
    .replace(" 数值 ", " 新数值 ");
  await expect.poll(() => savedDraft(page)).toBe(expected);
  await selectText(body.locator("p").filter({ hasText: "正文" }), "正文");
  await page.getByRole("button", { name: "有序列表", exact: true }).click();
  await expect(body.locator("ol li")).toContainText("正文");
  await page.getByRole("button", { name: "无序列表", exact: true }).click();
  await expect(body.locator("ul li")).toContainText("正文");
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(body.locator("ol li")).toContainText("正文");
  await page.getByRole("button", { name: "源码", exact: true }).click();
  await expect(page.locator(".cm-content")).toContainText("1.");
});

test("editing a long padded table saves just the cell change and retries a failed draft write on close", async ({
  page,
}) => {
  const rows = Array.from(
    { length: 40 },
    (_, i) => "| " + i + " | " + (i === 11 ? "钠" : "元素") + " ".repeat(120) + "|",
  );
  const raw = ["| 序号 | 名称 |", "| ---- | :---- |", ...rows, ""].join("\r\n");
  await page.route("**/api/editor/source?**", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), markdown: raw } });
  });
  await page.goto("/guide");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("编辑此页").click();
  const cell = page.getByRole("cell", { name: "钠", exact: true });
  await selectText(cell, "钠");
  await page.keyboard.insertText("金属钠");
  await expect.poll(() => savedDraft(page)).toBe(raw.replace(" 钠 ", " 金属钠 "));

  await page.evaluate(() => {
    window.draftWrites = 0;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("vpie:")) {
        window.draftWrites++;
        if (window.draftWrites === 1) throw new DOMException("Storage full", "QuotaExceededError");
      }
      return set.call(this, key, value);
    };
  });
  await button("源码").click();
  await button("可视化").click();
  await selectText(page.getByRole("cell", { name: "金属钠", exact: true }), "钠");
  expect(await page.evaluate(() => window.draftWrites)).toBe(0);
  await page.keyboard.insertText("钠🧪");
  await expect(page.getByText("浏览器无法保存草稿，关闭前请复制文本。")).toBeVisible();
  await button("关闭编辑").click();
  await expect.poll(() => savedDraft(page)).toBe(raw.replace(" 钠 ", " 金属钠🧪 "));
  expect(await page.evaluate(() => window.draftWrites)).toBe(2);
});

test("callout text, repeated paragraphs and GFM table commands work in one document", async ({
  page,
}) => {
  const raw =
    "\uFEFF---\r\ntitle: 示例\r\n---\r\n\r\n> [!NOTE]\r\n> 分享方法。\r\n\r\n相同𠮷文。\r\n\r\n相同𠮷文。\r\n";
  await page.route("**/api/editor/source?**", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), markdown: raw } });
  });
  await page.goto("/guide");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("编辑此页").click();
  const rich = page.getByRole("textbox", { name: "文章正文" });
  await selectText(rich.locator(".custom-block.note"), "方法");
  await page.keyboard.insertText("思路");
  await selectText(rich.getByText("相同𠮷文。", { exact: true }).last(), "文");
  await page.keyboard.insertText("字");
  const expected = raw.replace("分享方法", "分享思路").replace(/文。(\r\n)$/, "字。$1");
  await expect.poll(() => savedDraft(page)).toBe(expected);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await button("插入表格").click();
  const table = rich.getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(3);
  await table.getByRole("cell").first().click();
  await button("下方插入行").click();
  await expect(table.getByRole("row")).toHaveCount(4);
  await button("右侧插入列").click();
  await expect(table.getByRole("columnheader")).toHaveCount(4);
  await page.keyboard.insertText("表内文字");
  await button("分屏预览").click();
  await expect(page.getByLabel("实时预览").getByRole("cell", { name: "表内文字" })).toBeVisible();
});

test("edits the chosen formula in a table and both spellings of display math without touching neighboring Markdown", async ({
  page,
}) => {
  const raw =
    "\uFEFF---\r\ntitle: 方程\r\n---\r\n\r\n> 水 $\\ce{H2O}$。\r\n\r\n| 左   | 右   |\r\n| :--- | ---: |\r\n| $n$  | $n$  |\r\n\r\n$$x^2$$\r\n\r\n$$\r\nE=mc^2\r\n$$\r\n";
  await page.route("**/api/editor/source?**", async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, json: { ...(await r.json()), markdown: raw } });
  });
  await page.goto("/guide");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("编辑此页").click();
  const dialog = page.getByRole("dialog", { name: "编辑公式" });
  const field = dialog.getByRole("textbox", { name: "LaTeX 公式" });
  const second = button("编辑行内公式 n").nth(1);
  await second.click();
  await expect(field).toHaveValue("n");
  await field.fill("\\frac{");
  await expect(button("应用公式")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(button("完成编辑")).toBeDisabled();
  await second.focus();
  await second.press("Enter");
  await field.fill("m_1");
  await expect(dialog.locator(".katex")).toBeVisible();
  await button("应用公式").click();
  await expect(button("编辑行内公式 n")).toHaveCount(1);
  await button("撤销").click();
  await expect(button("完成编辑")).toBeDisabled();
  await button("重做").click();
  await button("编辑独立公式 x^2").click();
  await field.fill("x^3");
  await button("应用公式").click();
  await button("编辑独立公式 E=mc^2").click();
  await field.fill("E=mc^2 + Q");
  await button("应用公式").click();
  await button("分屏预览").click();
  await expect(page.getByLabel("实时预览").locator(".katex-display")).toHaveCount(2);
  const expected = raw
    .replace("| $n$  | $n$  |", "| $n$  | $m_1$  |")
    .replace("x^2", "x^3")
    .replace("E=mc^2", "E=mc^2 + Q");
  await expect.poll(() => savedDraft(page)).toBe(expected);
  await page.reload();
  await button("编辑此页").click();
  await expect(button("编辑行内公式 m_1")).toBeVisible();
  await expect.poll(() => savedDraft(page)).toBe(expected);
});

test("inserts chemical and display formulas and submits the actual edit through the playground API", async ({
  page,
  context,
}) => {
  await page.goto("/guide");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("编辑此页").click();
  const field = page.getByRole("textbox", { name: "LaTeX 公式" });
  await button("编辑行内公式 \\ce{H2O}").click();
  await field.fill("\\ce{H2O(l)}");
  await button("应用公式").click();
  const paragraph = page.locator(".vpie-document p").filter({ hasText: "记录你想补充的" });
  await selectText(paragraph, "说明", 0);
  await button("插入公式").click();
  await button("化学式").click();
  await page.keyboard.insertText("NaCl");
  await expect(field).toHaveValue("\\ce{NaCl}");
  await button("应用公式").click();
  await expect(button("编辑行内公式 \\ce{NaCl}")).toBeVisible();
  await selectText(paragraph, "说明", 0);
  await button("插入公式").click();
  await page.getByRole("radio", { name: "独立公式" }).check();
  await field.fill("E=mc^2");
  await button("应用公式").click();
  await expect(button("编辑独立公式 E=mc^2")).toBeVisible();
  await button("撤销").click();
  await expect(button("编辑独立公式 E=mc^2")).toHaveCount(0);
  await expect(button("编辑行内公式 \\ce{NaCl}")).toBeVisible();
  await button("分屏预览").click();
  await page.locator(".cm-content").press("ControlOrMeta+End");
  await button("插入公式").click();
  await page.getByRole("radio", { name: "独立公式" }).check();
  await field.fill("\\frac{a}{b}");
  await button("应用公式").click();
  await expect(page.getByLabel("实时预览").locator(".katex-display")).toBeVisible();
  await button("可视化").click();
  await expect(button("编辑独立公式 \\frac{a}{b}")).toBeVisible();
  await button("完成编辑").click();
  await page.getByLabel("用户名").fill("公式测试者");
  await page.getByLabel("邮箱").fill("reader@example.test");
  await button("提交修改").click();
  const link = page.getByRole("link", { name: "查看本地审阅稿" });
  await expect(link).toBeVisible();
  const patch = await (await context.request.get(await link.getAttribute("href"))).text();
  expect(patch).toContain("+水的化学式是 $\\ce{H2O(l)}$。");
  expect(patch).toContain("$\\ce{NaCl}$");
  expect(patch).toContain("+\\frac{a}{b}");
});
