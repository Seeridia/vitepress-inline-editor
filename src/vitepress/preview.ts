import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { previewAssetPath } from "../shared/preview.js";
import type { PageEditorData, SourceFile } from "../shared/types.js";

export async function writePreviewSource(
  root: string,
  outDir: string,
  page: PageEditorData,
  preview: { repository: string; branch: string },
) {
  const bytes = execFileSync("git", ["cat-file", "blob", page.revision + ":" + page.path], {
    cwd: root,
    maxBuffer: Infinity,
  });
  const source: SourceFile = {
    ...preview,
    path: page.path,
    baseCommit: page.revision,
    baseBlob: createHash("sha1")
      .update("blob " + bytes.length + "\0")
      .update(bytes)
      .digest("hex"),
    markdown: bytes.toString("utf8"),
    draftOnly: true,
  };
  const target = join(outDir, await previewAssetPath(page.revision, page.path));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, JSON.stringify(source));
}
