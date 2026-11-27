import MarkdownIt from "markdown-it";
import katex from "katex";
import "katex/contrib/mhchem";
import "katex/dist/katex.min.css";
import { articleBlocks, frontmatterEnd, type ArticleBlock } from "../markdown/document.js";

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

const md = new MarkdownIt({ html: false });
const esc = md.utils.escapeHtml;
const rangeAttr = (start: number, end: number) =>
  ' data-vpie-range="' + start + ":" + end + '" role="button" tabindex="0"';
interface Environment {
  block: ArticleBlock;
  assets: SiteAssets;
  marker: string;
}

md.inline.ruler.before("escape", "editor-notation", (state, silent) => {
  const segment = state.src.slice(state.pos);
  let match: RegExpExecArray | null;
  if (segment[0] === "$" && (match = /^(\${1,2})(?!\s*$)([\s\S]+?)\1/.exec(segment))) {
    if (!silent) {
      const token = state.push("vpie_math", "", 0);
      token.content = match[2];
      token.markup = match[1];
    }
  } else if (segment[0] === "<" && (match = /^<(Badge|img|br)\b[^<>\n]*\/?>/i.exec(segment))) {
    if (!silent) {
      const token = state.push("vpie_" + match[1].toLowerCase(), "", 0);
      token.content = match[0];
    }
  } else return false;
  state.pos += match[0].length;
  return true;
});
md.renderer.rules.vpie_br = () => "<br>";
md.renderer.rules.vpie_math = (tokens, i, _o, env: Environment) => {
  const token = tokens[i];
  const key = (token.markup === "$$" ? "block:" : "inline:") + token.content.trim();
  return (
    env.assets.math.get(key) ??
    katex.renderToString(token.content.trim(), {
      displayMode: token.markup === "$$",
      throwOnError: false,
      trust: false,
      strict: "ignore",
    })
  );
};
function attrs(tag: string) {
  return Object.fromEntries(
    Array.from(tag.matchAll(/\s([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g), (m) => [
      m[1],
      m[2] ?? m[3],
    ]),
  );
}
md.renderer.rules.vpie_badge = (tokens, i) => {
  const { text = "", type = "tip" } = attrs(tokens[i].content);
  return (
    '<span class="VPBadge ' +
    (["tip", "info", "warning", "danger"].includes(type) ? type : "info") +
    '">' +
    esc(text) +
    "</span>"
  );
};
function imageUrl(src: string, assets: SiteAssets) {
  if (!src || !md.validateLink(src) || /^(?:data:|blob:)/i.test(src)) return "";
  return assets.images.get(src) ?? assets.images.get(decodeSafe(src)) ?? src;
}
function decodeSafe(src: string) {
  try {
    return decodeURI(src);
  } catch {
    return src;
  }
}
md.renderer.rules.vpie_img = (tokens, i, _o, env: Environment) => {
  const { src = "", alt = "", width = "", style = "" } = attrs(tokens[i].content);
  const size = /^\d{1,4}$/.test(width) ? width : style.match(/\bwidth:\s*(\d{1,4})px/i)?.[1];
  return (
    '<img src="' +
    esc(imageUrl(src, env.assets)) +
    '" alt="' +
    esc(alt) +
    '"' +
    (size ? ' width="' + size + '"' : "") +
    ">"
  );
};
const image = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, i, options, env: Environment, self) => {
  tokens[i].attrSet("src", imageUrl(tokens[i].attrGet("src") ?? "", env.assets));
  return image(tokens, i, options, env, self);
};
md.renderer.rules.text = (tokens, i, _opts, env: Environment) => {
  const value = tokens[i].content;
  if (!env.marker || !value.includes(env.marker)) return esc(value);
  return value
    .split(env.marker)
    .map((part, index) => {
      if (index % 2 === 0) return esc(part);
      const span = env.block.text[Number(part)];
      if (!span || !/^\d+$/.test(part)) return esc(env.marker + part + env.marker);
      const raw = env.block.raw.slice(span.start - env.block.start, span.end - env.block.start);
      return "<span" + rangeAttr(span.start, span.end) + ">" + esc(raw) + "</span>";
    })
    .join("");
};

export function renderArticle(source: string, assets: SiteAssets, interactive: boolean): string {
  const context = {};
  md.parse(source.slice(frontmatterEnd(source)), context);
  return articleBlocks(source)
    .map((block) => {
      let raw = block.raw,
        marker = "";
      if (interactive && block.text.length) {
        // Carry mdast offsets through markdown-it, including repeated words and link labels.
        marker = "\uE000";
        const decoded = md.utils.unescapeAll(raw);
        while (decoded.includes(marker)) marker += "\uE000";
        for (let i = block.text.length - 1; i >= 0; i--) {
          const span = block.text[i];
          raw =
            raw.slice(0, span.start - block.start) +
            marker +
            i +
            marker +
            raw.slice(span.end - block.start);
        }
      }
      const env = { ...context, block, assets, marker };
      let html: string;
      const alert =
        block.type === "blockquote" &&
        /^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:\r?\n|$)/i.exec(raw);
      if (alert) {
        const type = alert[1].toLowerCase();
        html =
          '<div class="' +
          type +
          ' custom-block"><p class="custom-block-title">' +
          alert[1].toUpperCase() +
          "</p>" +
          md.render(raw.slice(alert[0].length).replace(/^[ \t]*> ?/gm, ""), env) +
          "</div>";
      } else if (block.type === "html") {
        const tags = Array.from(raw.matchAll(/<\/?([\w.:-]+)\b[^>]*>/g), (match) =>
          match[1].toLowerCase(),
        );
        if (tags.length && tags.every((tag) => ["div", "a", "img", "br", "badge"].includes(tag))) {
          html = md.render(raw.replace(/<\/?(?:div|a)\b[^>]*>/gi, ""), env);
        } else {
          html =
            '<pre class="vpie-opaque" aria-label="受保护的源码"><code>' +
            esc(raw) +
            "</code></pre>";
        }
      } else html = md.render(raw, env);
      const attr = interactive && block.whole ? rangeAttr(block.start, block.end) : "";
      return '<div class="vpie-block"' + attr + ">" + html + "</div>";
    })
    .join("");
}
