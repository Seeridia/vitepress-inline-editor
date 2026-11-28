import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import type { UserConfig } from "vitepress";
import { allowedFiles, commitId } from "../shared/paths.js";
import type { PageEditorData } from "../shared/types.js";
import { writePreviewSource } from "./preview.js";

export interface InlineEditorOptions {
  repoRoot: string;
  include: string[];
  revision?: string;
  apiBase?: string;
  staticPreview?: { repository: string; branch: string };
}

// Keep the lazy Vue modules at their package URLs. A later Vite dev optimization
// can replace generated chunk names while the reader still has the earlier entry.
const clientDependencies = [
  "@codemirror/commands",
  "@codemirror/lang-markdown",
  "@codemirror/state",
  "@codemirror/view",
  "@lucide/vue",
  "@mdit/plugin-tex",
  "@milkdown/kit/core",
  "@milkdown/kit/plugin/history",
  "@milkdown/kit/preset/commonmark",
  "@milkdown/kit/preset/gfm",
  "@milkdown/kit/prose/commands",
  "@milkdown/kit/prose/history",
  "@milkdown/kit/prose/schema-list",
  "@milkdown/kit/prose/state",
  "@milkdown/kit/transformer",
  "@milkdown/kit/utils",
  "diff",
  "katex",
  "katex/contrib/mhchem",
  "markdown-it",
  "parse5",
  "remark-math",
].map((id) => "vitepress-inline-editor > " + id);

export function withInlineEditor<T>(
  config: UserConfig<T>,
  options: InlineEditorOptions,
): UserConfig<T> {
  const root = realpathSync(options.repoRoot);
  const accepts = allowedFiles(options.include);
  const revision =
    options.revision ??
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  if (!commitId.test(revision)) throw new Error("Editor revision must be a full Git commit SHA");
  const originalHook = config.transformPageData;
  const markdown = config.markdown;
  const apiBase = options.apiBase ?? "/api/editor/";
  if (!apiBase.startsWith("/") || /^\/[\/\\]/.test(apiBase) || /[?#\\\s]/.test(apiBase)) {
    throw new Error("apiBase must be a same-origin absolute path");
  }
  const noExternal = config.vite?.ssr?.noExternal;
  return {
    ...config,
    vite: {
      ...config.vite,
      ssr: {
        ...config.vite?.ssr,
        noExternal:
          noExternal === true
            ? true
            : [
                ...(Array.isArray(noExternal) ? noExternal : noExternal ? [noExternal] : []),
                "vitepress-inline-editor",
              ],
      },
      optimizeDeps: {
        ...config.vite?.optimizeDeps,
        include: [...(config.vite?.optimizeDeps?.include ?? []), ...clientDependencies],
        exclude: [...(config.vite?.optimizeDeps?.exclude ?? []), "vitepress-inline-editor"],
      },
    },
    markdown: {
      ...markdown,
      config(md) {
        const previous: unknown = markdown?.config?.(md);
        function annotate() {
          const escape = md.utils.escapeHtml;
          md.core.ruler.push("inline-editor-assets", (state) => {
            if (
              !state.env.realPath ||
              !accepts(relative(root, state.env.realPath).split(sep).join("/"))
            )
              return;
            function visit(tokens: typeof state.tokens) {
              for (const token of tokens) {
                if (token.type === "image")
                  token.attrSet("data-vpie-src", token.attrGet("src") ?? "");
                if (token.type === "html_inline" || token.type === "html_block") {
                  token.content = token.content.replace(/<img\b[^>]*>/gi, (tag) => {
                    const src = tag.match(/\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
                    return src
                      ? tag.replace(
                          /\s*\/?>$/,
                          (end) => ' data-vpie-src="' + escape(src[1] ?? src[2]) + '"' + end,
                        )
                      : tag;
                  });
                }
                if (token.children) visit(token.children);
              }
            }
            visit(state.tokens);
          });
          for (const type of ["math_inline", "math_block"]) {
            const render = md.renderer.rules[type];
            if (!render) continue;
            md.renderer.rules[type] = (tokens, i, opts, env, self) => {
              const html = render(tokens, i, opts, env, self);
              if (!env.realPath || !accepts(relative(root, env.realPath).split(sep).join("/")))
                return html;
              const tag = type === "math_inline" ? "span" : "div";
              const key =
                (type === "math_inline" ? "inline:" : "block:") + tokens[i].content.trim();
              return "<" + tag + ' data-vpie-math="' + escape(key) + '">' + html + "</" + tag + ">";
            };
          }
        }
        if (previous instanceof Promise) return previous.then(annotate);
        annotate();
      },
    },
    async transformHtml(html, id, context) {
      const output = await config.transformHtml?.(html, id, context);
      const page = context.pageData as typeof context.pageData & { inlineEditor?: PageEditorData };
      const meta = page.inlineEditor;
      if (options.staticPreview && meta?.revision === revision && accepts(meta.path)) {
        await writePreviewSource(root, context.siteConfig.outDir, meta, options.staticPreview);
      }
      return output;
    },
    async transformPageData(page, context) {
      const previous = await originalHook?.(page, context);
      if (!page.filePath || page.params || page.frontmatter.editLink === false) return previous;
      const path = relative(root, resolve(context.siteConfig.srcDir, page.filePath))
        .split(sep)
        .join("/");
      if (!accepts(path)) return previous;
      const inlineEditor: PageEditorData = {
        path,
        revision,
        apiBase: apiBase.replace(/\/?$/, "/"),
      };
      return { ...previous, inlineEditor };
    },
  };
}
