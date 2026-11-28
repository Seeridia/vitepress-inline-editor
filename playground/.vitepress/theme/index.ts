import { h } from "vue";
import DefaultTheme from "vitepress/theme";
import { InlineEditor } from "vitepress-inline-editor/vue";

export default {
  extends: DefaultTheme,
  Layout: () => h(DefaultTheme.Layout, null, { "doc-before": () => h(InlineEditor) }),
};
