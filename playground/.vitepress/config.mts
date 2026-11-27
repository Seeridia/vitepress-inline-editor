import { fileURLToPath } from "node:url";
import { defineConfig } from "vitepress";
import { withInlineEditor } from "vitepress-inline-editor/vitepress";
import { playgroundApi } from "../dev-plugin.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
export default withInlineEditor(
  defineConfig({
    lang: "zh-CN",
    title: "页内编辑示例",
    description: "在 VitePress 文章内修改正文并送审。",
    srcDir: "docs",
    markdown: { math: true },
    vite: { plugins: [playgroundApi(root)], optimizeDeps: { force: true } },
    themeConfig: {
      sidebar: [{ text: "编辑示例", items: [{ text: "一篇试点笔记", link: "/guide" }] }],
    },
  }),
  { repoRoot: root, include: ["playground/docs/guide.md"] },
);
