import katex from "katex";
import "katex/contrib/mhchem";

// A formula can contain TeX grouping and inequalities. Host markup and macros
// with side effects must still go through the site's ordinary source checks.
export function formulaSyntaxError(value: string, display: boolean): string | undefined {
  if (!value.trim()) return "请输入公式。";
  if (!display && /\n[\t ]*\r?\n/.test(value)) return "含空行的公式请使用独立公式。";
  if ((!display && value.includes("$")) || /(?<!\\)\$/.test(value))
    return "只需输入公式内容，编辑器会添加 $ 分隔符。";
  if (
    /\{\{|<\/?[a-z][\w.:-]*(?:\s[^<>]*)?\s*\/?>|<!--|^[\t ]*(?:<<<|:::)|`/im.test(value) ||
    /\\(?:[egx]?def|let|futurelet|csname|newcommand|renewcommand|providecommand|newenvironment|require|catcode)\b/.test(
      value,
    )
  )
    return "公式中不能使用站点标记或自定义命令。";
}

export function typesetFormula(value: string, display: boolean): { html?: string; error?: string } {
  const error = formulaSyntaxError(value, display);
  if (error) return { error };
  try {
    let requiresTrust = false;
    const html = katex.renderToString(value, {
      displayMode: display,
      throwOnError: true,
      strict: "ignore",
      trust: () => {
        requiresTrust = true;
        return false;
      },
    });
    return requiresTrust ? { error: "公式中不能嵌入外部资源或 HTML 属性。" } : { html };
  } catch (e) {
    return {
      error: e instanceof Error ? e.message.replace(/^KaTeX parse error: /, "") : "公式语法有误。",
    };
  }
}
