<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  useId,
} from "vue";
import { applyPatch, createPatch, diffLines } from "diff";
import { readAssets, renderArticle } from "./preview";
import VisualEditor from "./VisualEditor.vue";
import EditorToolbar from "./EditorToolbar.vue";
import FormulaDialog from "./FormulaDialog.vue";
import type { FormatAction, FormatState, FormulaRequest } from "./format";
import type { EditorAccountClient, PageEditorData, Review, SourceFile } from "../shared/types.js";
import { contributorFrom } from "../shared/contributor.js";
import katexStyles from "katex/dist/katex.min.css?inline";
import workspaceStyles from "./style.css?inline";
import { useEditorStyles } from "./use-editor-styles";

useEditorStyles(workspaceStyles + "\n" + katexStyles);
const SourceEditor = defineAsyncComponent(() => import("./SourceEditor.vue"));
const props = defineProps<{
  meta: PageEditorData;
  article: HTMLElement | null;
  requireContributor?: boolean;
  account?: EditorAccountClient;
  resuming?: boolean;
  resumeKey: string;
}>();
const emit = defineEmits<{ ready: []; close: [] }>();
type Mode = "visual" | "source" | "split";
const mode = ref<Mode>("visual"),
  source = shallowRef<SourceFile>(),
  draft = ref(""),
  error = ref(""),
  notice = ref("");
const latest = shallowRef<SourceFile>(),
  review = shallowRef<Review>(),
  pending = ref(false),
  submitting = ref(false),
  checking = ref(false);
const formId = useId();
const formatState = shallowRef<FormatState>();
const formula = shallowRef<FormulaRequest>();
function closeFormula() {
  const target = formula.value;
  formula.value = undefined;
  nextTick(() => target?.focus());
}
const sourceEditor = shallowRef<InstanceType<typeof SourceEditor>>();
function format(action: FormatAction) {
  (mode.value === "visual" ? visual.value : sourceEditor.value)?.format(action);
}
const visual = shallowRef<InstanceType<typeof VisualEditor>>(),
  heading = ref<HTMLElement>();
const assets = readAssets(props.article);
const needsContributor = ref(false);
const draftOnly = ref(false);
const accountEnabled = ref(false);
const needsName = ref(false);
const profileUrl = ref("");
const submissionsUrl = ref("");
const username = ref("");
const email = ref("");
const profileKey = "vpie.contributor";
const abort = new AbortController();
let key = "",
  requestId = "",
  requestText = "";
let composing = false;
let pendingAction: (() => void) | undefined;
function afterInput(action: () => void) {
  if (composing) pendingAction = action;
  else action();
}
function compositionEnd() {
  composing = false;
  const action = pendingAction;
  pendingAction = undefined;
  // Browsers dispatch the final input transaction after compositionend.
  if (action)
    setTimeout(() => {
      if (!abort.signal.aborted) action();
    }, 0);
}
const preview = computed(() => (mode.value === "split" ? renderArticle(draft.value, assets) : ""));
const changed = computed(() => source.value && source.value.markdown !== draft.value);
const changes = computed(() =>
  checking.value && source.value
    ? diffLines(source.value.markdown, draft.value).filter((part) => part.added || part.removed)
    : [],
);
const rebased = computed(() => {
  if (!latest.value || !source.value) return false;
  const patch = createPatch(source.value.path, source.value.markdown, draft.value);
  return applyPatch(latest.value.markdown, patch, { fuzzFactor: 0 });
});
let retrySave = false;
function persist() {
  if (!key || !source.value) return false;
  try {
    if (!changed.value && !requestId) localStorage.removeItem(key);
    else
      localStorage.setItem(
        key,
        JSON.stringify({ source: source.value, draft: draft.value, requestId, requestText }),
      );
    retrySave = false;
    return true;
  } catch {
    retrySave = true;
    notice.value = "浏览器无法保存草稿，关闭前请复制文本。";
    return false;
  }
}
watch(draft, persist, { flush: "sync" });
function flush() {
  visual.value?.finish();
  if (retrySave) persist();
}
async function getSource(revision: string): Promise<SourceFile> {
  const query = new URLSearchParams({ path: props.meta.path, revision });
  const response = await fetch(props.meta.apiBase + "source?" + query, {
    credentials: "same-origin",
    signal: abort.signal,
  });
  if (!response.ok) throw new Error((await response.json()).message ?? "文章读取失败");
  return response.json();
}
async function load() {
  error.value = "";
  pending.value = true;
  try {
    const file = await getSource(props.meta.revision);
    if (abort.signal.aborted) return;
    draftOnly.value = file.draftOnly === true;
    accountEnabled.value = file.requiresAccount === true;
    needsContributor.value =
      Boolean(file.requiresContributor) && !props.account && !accountEnabled.value;
    if (!draftOnly.value && props.requireContributor && !file.requiresContributor)
      throw new Error("站点尚未接通投稿署名服务。");
    if (needsContributor.value) {
      try {
        const saved = contributorFrom(JSON.parse(localStorage.getItem(profileKey) ?? "null"));
        if (saved) {
          username.value = saved.name;
          email.value = saved.email;
        }
      } catch {
        /* Readers can still submit when browser storage is unavailable. */
      }
    }
    let initial = file,
      text = file.markdown;
    key = "vpie:" + JSON.stringify([file.repository, file.branch, file.path]);
    try {
      const data = JSON.parse(localStorage.getItem(key) ?? "null");
      if (
        data?.source?.path === file.path &&
        typeof data.draft === "string" &&
        typeof data.source.markdown === "string"
      ) {
        initial = data.source;
        text = data.draft;
        requestId = data.requestId ?? "";
        requestText = data.requestText ?? "";
        notice.value = "已恢复浏览器中的草稿。";
        if (initial.baseBlob !== file.baseBlob) {
          const current =
            file.headRevision && file.headRevision !== file.baseCommit
              ? await getSource(file.headRevision)
              : file;
          if (initial.baseBlob !== current.baseBlob) latest.value = current;
        }
      }
    } catch {
      /* Storage is optional. */
    }
    source.value = initial;
    draft.value = text;
    if (!draftOnly.value && props.resuming && changed.value) {
      checking.value = true;
      if (props.account && accountEnabled.value) {
        try {
          const profile = await props.account.current();
          needsName.value = profile?.name === null;
        } catch {
          notice.value = "已恢复草稿，可重新确认投稿。";
        }
      }
    }
    emit("ready");
    await nextTick();
    heading.value?.focus({ preventScroll: true });
  } catch (e) {
    if (!abort.signal.aborted) error.value = e instanceof Error ? e.message : "读取失败";
  } finally {
    pending.value = false;
  }
}
function choose(next: Mode) {
  if (mode.value !== next || checking.value) {
    flush();
    if (mode.value === "visual" || next === "visual") formatState.value = undefined;
    mode.value = next;
    checking.value = false;
  }
}
function close() {
  flush();
  emit("close");
}
function inspect() {
  flush();
  checking.value = true;
  error.value = "";
  void nextTick(() => heading.value?.scrollIntoView({ block: "start" }));
}
function receiptLink(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/")) return "";
  try {
    const url = new URL(value, location.origin);
    return url.origin === location.origin ? url.href : "";
  } catch {
    return "";
  }
}
async function submit() {
  if (draftOnly.value || !source.value || submitting.value || !changed.value || latest.value)
    return;
  if (Boolean(props.account) !== accountEnabled.value) {
    error.value = "站点尚未接通账号投稿服务，草稿已保留。";
    return;
  }
  const contributor = needsContributor.value
    ? contributorFrom({ name: username.value, email: email.value })
    : undefined;
  if (contributor === null) {
    error.value = "请填写用户名和有效邮箱。";
    return;
  }
  if (contributor) {
    try {
      localStorage.setItem(profileKey, JSON.stringify(contributor));
    } catch {
      /* Saving the profile locally is optional. */
    }
  }
  flush();
  submitting.value = true;
  error.value = "";
  if (!requestId || requestText !== draft.value) {
    requestId = crypto.randomUUID();
    requestText = draft.value;
  }
  persist();
  try {
    if (needsName.value && props.account) {
      await props.account.setName(username.value.trim());
      needsName.value = false;
    }
    const { path, baseCommit, baseBlob } = source.value;
    const response = await fetch(props.meta.apiBase + "submissions", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submissionId: requestId,
        path,
        baseCommit,
        baseBlob,
        markdown: requestText,
        contributor,
      }),
      signal: abort.signal,
    });
    const result = await response.json();
    if (!response.ok) {
      if (props.account && response.status === 401 && result.code === "login_required") {
        if (!persist()) throw new Error("无法保存草稿，请先允许浏览器存储。");
        sessionStorage.setItem(props.resumeKey, location.pathname);
        await props.account.signIn(location.pathname + location.search + location.hash);
        return;
      }
      if (props.account && response.status === 428 && result.code === "name_required") {
        needsName.value = true;
        return;
      }
      if (result.code === "stale_source" && result.latestRevision)
        latest.value = await getSource(result.latestRevision);
      throw new Error(result.message ?? "提交失败，请重试");
    }
    review.value = result.review;
    profileUrl.value = receiptLink(result.profileUrl);
    submissionsUrl.value = receiptLink(result.submissionsUrl);
    try {
      sessionStorage.removeItem(props.resumeKey);
    } catch {}
    notice.value = review.value ? "已提交，等待审阅。" : "没有需要提交的改动。";
    checking.value = false;
    requestId = "";
    requestText = "";
    source.value = { ...source.value, markdown: draft.value };
    try {
      localStorage.removeItem(key);
    } catch {}
  } catch (e) {
    if (!abort.signal.aborted) error.value = e instanceof Error ? e.message : "提交未完成，请重试";
  } finally {
    submitting.value = false;
  }
}
function useLatest() {
  if (!latest.value) return;
  flush();
  const merged = rebased.value;
  source.value = latest.value;
  latest.value = undefined;
  requestId = "";
  requestText = "";
  error.value = "";
  if (merged !== false) draft.value = merged;
  notice.value = "已采用新版基准，请核对草稿差异再提交。";
  persist();
  checking.value = true;
}
onMounted(() => {
  void load();
  window.addEventListener("pagehide", flush);
});
onBeforeUnmount(() => {
  window.removeEventListener("pagehide", flush);
  flush();
  abort.abort();
});
</script>
<template>
  <section
    ref="heading"
    tabindex="-1"
    class="vpie-workspace"
    aria-label="编辑文章"
    @compositionstart.capture="composing = true"
    @compositionend.capture="compositionEnd"
  >
    <p v-if="pending" role="status">正在读取原文…</p>
    <p v-if="error" role="alert" class="vpie-error">
      {{ error }} <button v-if="!source" type="button" @click="load">重试</button>
    </p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <template v-if="review">
      <a :href="review.url" target="_blank" rel="noopener"
        >{{ review.provider === "local" ? "查看本地审阅稿" : "查看 PR #" + review.number }} ↗</a
      >
      <p v-if="profileUrl || submissionsUrl" class="vpie-bar">
        <a v-if="profileUrl" :href="profileUrl" target="_self">我的主页</a>
        <a v-if="submissionsUrl" :href="submissionsUrl" target="_self">我的投稿</a>
      </p>
    </template>
    <template v-else-if="source">
      <p v-if="draftOnly" class="vpie-hint">开发预览仅支持本地草稿和差异检查。</p>
      <fieldset :disabled="submitting" class="vpie-fieldset">
        <template v-if="latest">
          <details open>
            <summary>新版原文与当前草稿</summary>
            <pre class="vpie-diff">{{
              diffLines(latest.markdown, draft)
                .filter((p) => p.added || p.removed)
                .map((p) => (p.added ? "+ " : "− ") + p.value)
                .join("")
            }}</pre>
          </details>
          <p v-if="rebased === false">两版改动有重叠，请编辑草稿，并核对上方的全部差异。</p>
          <button type="button" @click="useLatest">
            {{ rebased === false ? "采用新版基准，保留当前草稿" : "把我的改动应用到新版" }}
          </button>
        </template>
        <form :id="formId" v-if="checking" class="vpie-review" @submit.prevent="submit">
          <h3>本次改动</h3>
          <pre
            class="vpie-diff"
          ><span v-for="(part,i) in changes" :key="i" :class="part.added?'vpie-add':'vpie-remove'">{{part.value.split(/(?<=\n)/).map(line=>(part.added?'+ ':'− ')+line).join('')}}</span></pre>
          <fieldset v-if="needsContributor" class="vpie-byline">
            <legend>投稿署名</legend>
            <label
              >用户名<input v-model="username" required maxlength="80" autocomplete="nickname"
            /></label>
            <label
              >邮箱<input
                v-model="email"
                required
                maxlength="254"
                type="email"
                autocomplete="email"
            /></label>
            <p>合并后公开显示用户名。邮箱用于归集投稿，署名信息会记在此浏览器中。</p>
          </fieldset>
          <label v-if="needsName" class="vpie-byline"
            >公开署名
            <input v-model="username" required maxlength="80" autocomplete="nickname" />
          </label>
        </form>
        <div v-else-if="mode === 'visual'">
          <VisualEditor
            ref="visual"
            v-model="draft"
            :assets="assets"
            @formula="formula = $event"
            @state="formatState = $event"
            @error="error = $event"
          />
        </div>
        <div v-else :class="{ 'vpie-split': mode === 'split' }">
          <SourceEditor
            ref="sourceEditor"
            v-model="draft"
            @state="formatState = $event"
            @formula="formula = $event"
          />
          <div
            v-if="mode === 'split'"
            class="vp-doc vpie-preview"
            aria-label="实时预览"
            v-html="preview"
          />
        </div>
      </fieldset>
    </template>
    <FormulaDialog v-if="formula" :target="formula" @close="closeFormula" />
    <EditorToolbar
      :mode="mode"
      :editing="!!source && !checking && !review"
      :state="formatState"
      :busy="submitting"
      @mode="(next) => afterInput(() => choose(next))"
      @format="(action) => afterInput(() => format(action))"
      @close="afterInput(close)"
    >
      <template #default="{ check }">
        <button v-if="review || !source" type="button" @click="close">
          {{ review ? "返回文章" : "关闭编辑" }}
        </button>
        <template v-else-if="checking">
          <button type="button" :disabled="submitting" @click="checking = false">继续编辑</button>
          <button v-if="draftOnly" type="button" class="vpie-primary" @click="close">
            返回文章
          </button>
          <button
            v-else
            :form="formId"
            type="submit"
            class="vpie-primary"
            :disabled="submitting || !changed || !!latest"
          >
            {{ submitting ? "正在提交…" : account ? "确认投稿" : "提交修改" }}
          </button>
        </template>
        <button
          v-else
          class="vpie-primary"
          type="button"
          :disabled="!changed"
          @click="afterInput(inspect)"
        >
          <component :is="check" aria-hidden="true" />完成编辑
        </button>
      </template>
    </EditorToolbar>
  </section>
</template>
