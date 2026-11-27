import { expect, test } from "@playwright/test";

test("a reader edits one character, restores the draft and reviews the resulting real local Git diff", async ({
  page,
  context,
}) => {
  await page.goto("/guide");
  await page.getByRole("button", { name: "编辑此页" }).click();
  await page.getByText("点选标题或正文开始修改。").waitFor();
  await expect(page.locator(".vpie-projection mjx-container")).toBeVisible();
  await expect(page.locator(".vpie-projection img")).toHaveAttribute("width", "160");
  await page.locator(".vpie-block").getByText("请在这里修正错宇。", { exact: true }).click();
  const editable = page.locator(".vpie-rich .ProseMirror");
  await editable.waitFor();
  await editable.evaluate((el) => {
    el.focus();
    const text = el.querySelector("p").firstChild;
    const i = text.textContent.indexOf("宇");
    window.getSelection().setBaseAndExtent(text, i, text, i + 1);
  });
  await page.keyboard.insertText("字");
  await page.reload();
  await page.getByRole("button", { name: "编辑此页" }).click();
  await expect(page.locator(".vpie-projection")).toContainText("请在这里修正错字。");
  await page.getByRole("button", { name: "分屏预览" }).click();
  await expect(page.locator(".cm-content")).toContainText("错字");
  await expect(page.getByLabel("实时预览")).toContainText("错字");
  await page.getByRole("button", { name: "查看改动" }).click();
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
  await page.getByRole("button", { name: "查看改动" }).click();
  await expect(page.getByLabel("用户名")).toHaveValue("投稿测试者");
  await expect(page.getByLabel("邮箱")).toHaveValue("reader@example.test");
});

test("mobile source and split modes share a draft; opening or switching modes creates no changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/guide");
  await page.getByRole("button", { name: "编辑此页" }).click();
  await page.locator("[data-vpie-range]").getByText("请在这里修正错宇。", { exact: true }).click();
  await page.locator(".ProseMirror").waitFor();
  await page.getByRole("button", { name: "完成此段" }).click();
  for (const name of ["源码", "分屏预览", "可视化", "源码"])
    await page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("button", { name: "查看改动" })).toBeDisabled();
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
  await page.locator("[data-vpie-range]").getByText("请在这里修正错宇。", { exact: true }).click();
  const editable = page.locator(".ProseMirror");
  await editable.waitFor();
  await editable.press("Home");
  await page.keyboard.insertText("现在");
  await page.getByRole("button", { name: "查看改动" }).click();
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
  await page.locator("[data-vpie-range]").filter({ hasText: "水的化学式是" }).click();
  const editable = page.locator(".ProseMirror");
  await editable.waitFor();
  await editable.press("Home");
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
  const draft = () =>
    page.evaluate(
      () =>
        JSON.parse(
          localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith("vpie:"))) ??
            "null",
        )?.draft,
    );
  await expect.poll(draft).toBe(raw.replace("第一", "第三"));
  await page.getByRole("button", { name: "分屏预览" }).click();
  await content.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("button", { name: "查看改动" })).toBeDisabled();
});
