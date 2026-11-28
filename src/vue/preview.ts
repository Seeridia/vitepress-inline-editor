import MarkdownIt from "markdown-it";
import katex from "katex";
import "katex/contrib/mhchem";
import "katex/dist/katex.min.css";
import { parseFragment, type DefaultTreeAdapterTypes as Tree } from "parse5";
import { frontmatterEnd } from "../markdown/document.js";

export interface SiteAssets {
  images: Map<string, string>;
  math: Map<string, string>;
}
export function readAssets(root: Element | null): SiteAssets {
  const images = new Map<string, string>();
  const math = new Map<string, string>();
  root?.querySelectorAll<HTMLImageElement>("img[data-vpie-src]").forEach((img) => {
    images.set(img.dataset.vpieSrc!, img.currentSrc || img.src);
  });
  root?.querySelectorAll<HTMLElement>("[data-vpie-math]").forEach((el) => {
    math.set(el.dataset.vpieMath!, el.innerHTML);
  });
  return { images, math };
}

// Raw HTML tokens are always rendered through the same allowlist used by rich node views.
const md = new MarkdownIt({ html: true });
const esc = md.utils.escapeHtml;
export function renderMath(value: string, display: boolean, assets: SiteAssets) {
  return (
    assets.math.get((display ? "block:" : "inline:") + value.trim()) ??
    katex.renderToString(value.trim(), {
      displayMode: display,
      throwOnError: false,
      trust: false,
      strict: "ignore",
    })
  );
}
export function imageUrl(src: string, assets: SiteAssets) {
  if (!src || !md.validateLink(src) || /^(?:data:|blob:)/i.test(src)) return "";
  try {
    return assets.images.get(src) ?? assets.images.get(decodeURI(src)) ?? src;
  } catch {
    return assets.images.get(src) ?? src;
  }
}
const allowed = new Set([
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "div",
  "p",
  "span",
  "a",
  "sub",
  "sup",
  "em",
  "i",
  "strong",
  "b",
  "u",
  "br",
  "img",
  "badge",
]);
export function renderHostHtml(raw: string, assets: SiteAssets): string {
  function render(node: Tree.ChildNode): string {
    if ("value" in node) return esc(node.value);
    if (!("tagName" in node)) return "";
    const tag = node.tagName;
    if (!allowed.has(tag))
      return (
        '<code class="vpie-opaque">' +
        esc(
          raw.slice(
            node.sourceCodeLocation?.startOffset ?? 0,
            node.sourceCodeLocation?.endOffset ?? raw.length,
          ),
        ) +
        "</code>"
      );
    const attr = Object.fromEntries(node.attrs.map((a) => [a.name, a.value]));
    if (tag === "badge")
      return (
        '<span class="VPBadge ' +
        (["tip", "info", "warning", "danger"].includes(attr.type) ? attr.type : "info") +
        '">' +
        esc(attr.text ?? "") +
        "</span>"
      );
    if (tag === "br") return "<br>";
    if (tag === "img") {
      const width = /^\d{1,4}$/.test(attr.width)
        ? attr.width
        : attr.style?.match(/\bwidth:\s*(\d{1,4})px/i)?.[1];
      const height = /^\d{1,4}$/.test(attr.height) ? attr.height : "";
      const src = imageUrl(attr.src ?? "", assets);
      return src
        ? '<img src="' +
            esc(src) +
            '" alt="' +
            esc(attr.alt ?? "") +
            '"' +
            (width ? ' width="' + width + '"' : "") +
            (height ? ' height="' + height + '"' : "") +
            ">"
        : "";
    }
    const spans = ["td", "th"].includes(tag)
      ? ["colspan", "rowspan"]
          .filter((k) => /^[1-9]\d{0,2}$/.test(attr[k]))
          .map((k) => " " + k + '="' + attr[k] + '"')
          .join("")
      : "";
    const name = tag === "a" ? "span" : tag;
    return "<" + name + spans + ">" + node.childNodes.map(render).join("") + "</" + name + ">";
  }
  return parseFragment(raw, { sourceCodeLocationInfo: true }).childNodes.map(render).join("");
}
md.renderer.rules.html_inline = md.renderer.rules.html_block = (
  tokens,
  i,
  _options,
  env: SiteAssets,
) => renderHostHtml(tokens[i].content, env);
md.inline.ruler.before("escape", "editor-math", (state, silent) => {
  if (state.src[state.pos] !== "$") return false;
  const m = /^(\$\$?)(?!\s*$)([\s\S]+?)\1/.exec(state.src.slice(state.pos));
  if (!m) return false;
  if (!silent) {
    const t = state.push("vpie_math", "", 0);
    t.content = m[2];
    t.markup = m[1];
  }
  state.pos += m[0].length;
  return true;
});
md.renderer.rules.vpie_math = (tokens, i, _opts, assets: SiteAssets) =>
  renderMath(tokens[i].content, tokens[i].markup === "$$", assets);
const image = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, i, options, env: SiteAssets, self) => {
  tokens[i].attrSet("src", imageUrl(tokens[i].attrGet("src") ?? "", env));
  return image(tokens, i, options, env, self);
};
md.core.ruler.after("block", "editor-alerts", (state) => {
  for (let i = 0; i < state.tokens.length - 2; i++) {
    const open = state.tokens[i],
      inline = state.tokens[i + 2];
    if (open.type !== "blockquote_open" || inline.type !== "inline") continue;
    const marker = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\n|$)/i.exec(inline.content);
    if (!marker) continue;
    open.attrSet("class", "custom-block " + marker[1].toLowerCase());
    inline.content = marker[1].toUpperCase() + "\n" + inline.content.slice(marker[0].length);
  }
});
export function renderArticle(source: string, assets: SiteAssets): string {
  return md.render(source.slice(frontmatterEnd(source)), assets);
}
