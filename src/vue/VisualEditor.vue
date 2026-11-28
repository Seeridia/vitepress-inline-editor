<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import {
  Editor,
  commandsCtx,
  editorViewCtx,
  editorStateOptionsCtx,
  editorViewOptionsCtx,
  rootCtx,
} from "@milkdown/kit/core";
import {
  commonmark,
  toggleStrongCommand,
  toggleEmphasisCommand,
  wrapInBulletListCommand,
  wrapInOrderedListCommand,
  wrapInBlockquoteCommand,
  wrapInHeadingCommand,
} from "@milkdown/kit/preset/commonmark";
import {
  gfm,
  insertTableCommand,
  addColAfterCommand,
  addRowAfterCommand,
  remarkGFMPlugin,
} from "@milkdown/kit/preset/gfm";
import { history, undoCommand, redoCommand } from "@milkdown/kit/plugin/history";
import { closeHistory, undoDepth, redoDepth } from "@milkdown/kit/prose/history";
import { lift } from "@milkdown/kit/prose/commands";
import { liftListItem } from "@milkdown/kit/prose/schema-list";
import { NodeSelection, Plugin } from "@milkdown/kit/prose/state";
import type { EditorView, NodeViewConstructor } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { hostNodes } from "./host-nodes";
import { openRichDocument } from "./rich-document";
import { imageUrl, renderHostHtml, type SiteAssets } from "./preview";
import type { FormatAction, FormatState, FormulaRequest } from "./format";

const props = defineProps<{ modelValue: string; assets: SiteAssets }>();
const emit = defineEmits<{
  "update:modelValue": [string];
  error: [string];
  state: [FormatState];
  formula: [FormulaRequest];
}>();
const root = ref<HTMLElement>();
let editor: Editor | undefined, projection: ReturnType<typeof openRichDocument> | undefined;
let ready = false,
  disposed = false;

function selectionState(view: EditorView): FormatState {
  const { state } = view,
    { $from } = state.selection;
  const marks = state.storedMarks ?? $from.marks();
  const active: FormatAction[] = [];
  if (marks.some((m) => m.type.name === "strong")) active.push("bold");
  if (marks.some((m) => m.type.name === "emphasis")) active.push("italic");
  const ancestors = Array.from({ length: $from.depth + 1 }, (_, i) => $from.node(i));
  const list = ancestors
    .filter((n) => ["ordered_list", "bullet_list"].includes(n.type.name))
    .at(-1);
  if (list) active.push(list.type.name === "ordered_list" ? "ordered" : "bullet");
  if (ancestors.some((n) => ["blockquote", "editor_alert"].includes(n.type.name)))
    active.push("quote");
  return {
    active,
    plainCell: ancestors.some((n) => n.type.name === "editor_html_cell"),
    inTable: ancestors.some((n) => n.type.name === "table"),
    undo: undoDepth(state) > 0,
    redo: redoDepth(state) > 0,
  };
}
function openFormula(view: EditorView, pos?: number) {
  if (pos !== undefined)
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
  const { state } = view;
  const node = pos === undefined ? undefined : state.doc.nodeAt(pos);
  const selection = state.selection;
  const inTable = selectionState(view).inTable;
  emit("formula", {
    value: node ? node.attrs.value : state.doc.textBetween(selection.from, selection.to, "\n"),
    editing: !!node,
    display: node?.type.name === "editor_block_math",
    allowBlock: !inTable,
    focus: () => {
      if (!view.isDestroyed) view.focus();
    },
    apply(value, display) {
      if (view.isDestroyed || view.state.doc !== state.doc) return;
      const tr = closeHistory(view.state.tr);
      if (pos !== undefined && node) {
        tr.setNodeMarkup(pos, node.type, { ...node.attrs, value });
        tr.setSelection(NodeSelection.create(tr.doc, pos));
      } else {
        const type = state.schema.nodes[display ? "editor_block_math" : "editor_inline_math"];
        tr.setSelection(selection).replaceSelectionWith(type.create({ value }));
      }
      view.dispatch(tr.scrollIntoView());
    },
  });
}
const formulaView: NodeViewConstructor = (node, view, getPos) => {
  const dom = node.type.spec.toDOM!(node) as HTMLButtonElement;
  dom.onclick = (event) => {
    event.preventDefault();
    const pos = getPos();
    if (pos !== undefined) openFormula(view, pos);
  };
  return { dom, stopEvent: () => true };
};
function format(action: FormatAction) {
  if (!ready || !editor) return;
  editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    if (action === "formula") {
      openFormula(view);
      return;
    }
    if (action !== "undo" && action !== "redo") view.dispatch(closeHistory(view.state.tr));
    const { state, dispatch } = view,
      { $from } = state.selection;
    const commands = ctx.get(commandsCtx);
    switch (action) {
      case "bold":
        commands.call(toggleStrongCommand.key);
        break;
      case "italic":
        commands.call(toggleEmphasisCommand.key);
        break;
      case "undo":
        commands.call(undoCommand.key);
        break;
      case "redo":
        commands.call(redoCommand.key);
        break;
      case "paragraph":
      case "h2":
      case "h3":
        commands.call(
          wrapInHeadingCommand.key,
          action === "paragraph" ? 0 : action === "h2" ? 2 : 3,
        );
        break;
      case "quote":
        if (selectionState(view).active.includes("quote")) lift(state, dispatch);
        else commands.call(wrapInBlockquoteCommand.key);
        break;
      case "bullet":
      case "ordered": {
        const type = state.schema.nodes[action === "ordered" ? "ordered_list" : "bullet_list"];
        let depth = $from.depth;
        while (depth && !["ordered_list", "bullet_list"].includes($from.node(depth).type.name))
          depth--;
        if (!depth)
          commands.call(
            action === "ordered" ? wrapInOrderedListCommand.key : wrapInBulletListCommand.key,
          );
        else if ($from.node(depth).type === type)
          liftListItem(state.schema.nodes.list_item)(state, dispatch);
        else {
          const list = $from.node(depth),
            start = $from.before(depth);
          const tr = state.tr.setNodeMarkup(start, type, {
            spread: list.attrs.spread,
          });
          // Milkdown synchronizes ordered lists from the labels of their items.
          list.forEach((item, offset, index) =>
            tr.setNodeMarkup(start + 1 + offset, undefined, {
              ...item.attrs,
              listType: action,
              label: action === "ordered" ? String(index + 1) + "." : "•",
            }),
          );
          dispatch(tr);
        }
        break;
      }
      case "table":
        commands.call(insertTableCommand.key, { row: 3, col: 3 });
        break;
      case "row":
        commands.call(addRowAfterCommand.key);
        break;
      case "column":
        commands.call(addColAfterCommand.key);
        break;
    }
    view.focus();
    emit("state", selectionState(view));
  });
}
function finish() {
  if (ready && projection && editor)
    editor.action((ctx) =>
      emit("update:modelValue", projection!.read(ctx.get(editorViewCtx).state.doc)),
    );
}
function preventFile(event: ClipboardEvent | DragEvent) {
  const transfer = "clipboardData" in event ? event.clipboardData : event.dataTransfer;
  if (transfer?.files.length) event.preventDefault();
}
onMounted(async () => {
  try {
    editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root.value!);
        ctx.set(remarkGFMPlugin.options.key, { tableCellPadding: false, tablePipeAlign: false });
        ctx.set(editorStateOptionsCtx, (options) => {
          projection = openRichDocument(ctx, props.modelValue);
          return { ...options, doc: projection.doc };
        });
        ctx.update(editorViewOptionsCtx, (options) => ({
          ...options,
          attributes: {
            class: "vp-doc vpie-document",
            role: "textbox",
            "aria-label": "文章正文",
            "aria-multiline": "true",
          },
          scrollMargin: { top: 88, right: 10, bottom: 150, left: 10 },
          handleKeyDown(view, event) {
            const selection = view.state.selection;
            if (
              event.key === "Enter" &&
              selection instanceof NodeSelection &&
              ["editor_inline_math", "editor_block_math"].includes(selection.node.type.name)
            ) {
              openFormula(view, selection.from);
              return true;
            }
            return options.handleKeyDown?.call(this, view, event) ?? false;
          },
          nodeViews: {
            ...options.nodeViews,
            editor_inline_math: formulaView,
            editor_block_math: formulaView,
            html: (node) => {
              const dom = document.createElement("span");
              dom.contentEditable = "false";
              dom.innerHTML = renderHostHtml(node.attrs.value, props.assets);
              return { dom };
            },
            image: (node) => {
              const dom = document.createElement("img"),
                src = imageUrl(node.attrs.src, props.assets);
              if (src) dom.src = src;
              dom.alt = node.attrs.alt ?? "";
              return { dom };
            },
          },
        }));
      })
      .use(commonmark)
      .use(gfm)
      .use(history)
      .use(hostNodes(props.assets))
      .use(
        $prose(
          () =>
            new Plugin({
              view: () => ({
                update(view, previous) {
                  if (!ready || !projection) return;
                  if (view.state.doc !== previous.doc)
                    emit("update:modelValue", projection.read(view.state.doc));
                  emit("state", selectionState(view));
                },
              }),
            }),
        ),
      );
    await editor.create();
    if (disposed) {
      await editor.destroy();
      return;
    }
    ready = true;
    editor.action((ctx) => emit("state", selectionState(ctx.get(editorViewCtx))));
  } catch (e) {
    if (!disposed)
      emit("error", e instanceof Error ? e.message : "可视化编辑器加载失败，可切换到源码继续。");
  }
});
onBeforeUnmount(() => {
  disposed = true;
  if (ready) {
    ready = false;
    void editor?.destroy();
  }
});
defineExpose({ finish, format });
</script>
<template>
  <div ref="root" class="vpie-rich" @paste.capture="preventFile" @drop.capture="preventFile" />
</template>
