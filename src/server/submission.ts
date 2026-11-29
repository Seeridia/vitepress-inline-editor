import { createHash } from "node:crypto";
import { acceptsChange } from "../markdown/policy.js";
import type { Submission } from "../shared/types.js";
import { HttpError, type Repository } from "./repository.js";

export async function readSource(
  store: Repository,
  branch: string,
  path: string,
  revision: string,
) {
  const head = await store.head(branch);
  if (!head || !(await store.isAncestor(revision, head)))
    throw new HttpError(404, "unknown_revision", "找不到这版文章");
  const file = await store.file(path, revision);
  if (!file) throw new HttpError(404, "unknown_file", "找不到这篇文章");
  return { head, file };
}

export async function submit(
  store: Repository,
  branch: string,
  ref: string,
  draft: Submission,
  attribution?: { tag: string; record: () => Promise<void> | void },
) {
  const fields = [draft.path, draft.baseCommit, draft.baseBlob, draft.markdown];
  if (attribution) fields.push(attribution.tag);
  const digest = createHash("sha256").update(JSON.stringify(fields)).digest("hex");
  const collision = () => new HttpError(409, "id_reused", "这次提交的内容与已有稿件不同");
  const existing = async () => {
    const pr = await store.review(ref);
    if (!pr) return null;
    if (pr.digest !== digest) throw collision();
    const { digest: _digest, ...review } = pr;
    return { status: 200, body: { review } };
  };
  const previous = await existing();
  if (previous) return previous;
  const marker = "Editor-Submission: " + digest;
  const isSubmission = async (revision: string) => (await store.message(revision)).endsWith(marker);
  let tip = await store.head(ref);
  if (!tip || !(await isSubmission(tip))) {
    const { head, file } = await readSource(store, branch, draft.path, draft.baseCommit);
    if (file.blob !== draft.baseBlob)
      throw new HttpError(409, "invalid_base", "稿件基准与原文件不匹配");
    if (file.markdown === draft.markdown) return { status: 200, body: { state: "unchanged" } };
    if (!acceptsChange(file.markdown, draft.markdown))
      throw new HttpError(
        422,
        "protected_content",
        "请检查公式语法，并保留文件头、站点组件和受保护资源的源码",
      );
    const current = head === draft.baseCommit ? file : await store.file(draft.path, head);
    if (current?.blob !== file.blob)
      throw new HttpError(409, "stale_source", "原文已更新，请对照新版后重新提交", {
        latestRevision: head,
      });
    let needsCommit = true;
    if (!tip) {
      try {
        await store.createBranch(ref, head);
        tip = head;
      } catch (e) {
        tip = await store.head(ref);
        if (!tip) throw e;
        // Another submission may have created and committed the branch first.
        needsCommit = !(await isSubmission(tip));
      }
    }
    if (needsCommit) {
      if (
        tip !== head &&
        (!(await store.isAncestor(tip, head)) ||
          (await store.file(draft.path, tip))?.blob !== file.blob)
      )
        throw collision();
      try {
        await store.commit(ref, tip, draft, digest);
      } catch (e) {
        const winner = await store.head(ref);
        if (!winner || winner === tip) throw e;
        if (!(await isSubmission(winner))) throw collision();
      }
    }
  }
  // The private attribution must be durable before a PR can be opened (or merged).
  // The head is stable across retries, including a lost create-PR response.
  if (attribution) {
    try {
      await attribution.record();
    } catch {
      throw new HttpError(
        503,
        "contribution_unavailable",
        "暂时无法保存投稿署名，请稍后用同一份草稿重试",
      );
    }
  }
  try {
    return { status: 201, body: { review: await store.openReview(ref, draft.path, digest) } };
  } catch (e) {
    const recovered = await existing();
    if (recovered) return recovered;
    throw e;
  }
}
