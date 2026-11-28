import { onBeforeUnmount, onMounted } from "vue";

// VitePress extracts regular CSS imports from async components into its reader stylesheet.
export function useEditorStyles(css: string) {
  let element: HTMLStyleElement | undefined;
  onMounted(() => {
    if (getComputedStyle(document.documentElement).getPropertyValue("--vpie-static-styles").trim())
      return;
    element = document.createElement("style");
    const nonce = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce;
    if (nonce) element.nonce = nonce;
    element.textContent = css;
    document.head.append(element);
  });
  onBeforeUnmount(() => element?.remove());
}
