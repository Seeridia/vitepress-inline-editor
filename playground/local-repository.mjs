import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

// Local review branches live only in the playground cache. The source checkout
// stays on the user's branch, and the local preview never pushes to a remote.
export function localRepository(root, cache, branch) {
  mkdirSync(cache, { recursive: true });
  const bare = join(cache, "reviews.git");
  if (!existsSync(bare))
    execFileSync("git", ["clone", "--quiet", "--bare", "--no-local", root, bare]);
  const git = (args, opts = {}) =>
    execFileSync("git", ["--literal-pathspecs", "--git-dir", bare, ...args], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      ...opts,
    });
  git(["fetch", "--quiet", "--no-tags", root, "+refs/heads/" + branch + ":refs/heads/" + branch]);
  function lookup(ref) {
    try {
      return git(["rev-parse", "--verify", ref]).trim();
    } catch {
      return null;
    }
  }
  const head = (ref) => lookup("refs/heads/" + ref);
  const message = (revision) => git(["show", "-s", "--format=%B", revision]).trimEnd();
  const reviewRef = (ref) => "refs/vpie/reviews/" + ref.split("/").at(-1);
  const result = (ref, oid) => ({
    provider: "local",
    state: "open",
    number: parseInt(oid.slice(0, 7), 16),
    url: "/api/editor/local-reviews/" + ref.split("/").at(-1),
    digest: message(oid).match(/^Editor-Submission: ([0-9a-f]{64})$/m)?.[1] ?? "",
  });
  return {
    head,
    message,
    isAncestor(ancestor, descendant) {
      try {
        git(["merge-base", "--is-ancestor", ancestor, descendant]);
        return true;
      } catch {
        return false;
      }
    },
    file(path, revision) {
      const entry = git(["ls-tree", "-z", revision, "--", path]);
      const oid = entry.match(/^100(?:644|755) blob ([a-f0-9]{40})\t/)?.[1];
      return oid ? { blob: oid, markdown: git(["cat-file", "blob", oid]) } : null;
    },
    createBranch(ref, oid) {
      git(["update-ref", "refs/heads/" + ref, oid, "0".repeat(40)]);
    },
    commit(ref, parent, draft, digest) {
      const dir = mkdtempSync(join(cache, "index-"));
      const env = {
        ...process.env,
        GIT_INDEX_FILE: join(dir, "index"),
        GIT_AUTHOR_NAME: "Local editor",
        GIT_COMMITTER_NAME: "Local editor",
        GIT_AUTHOR_EMAIL: "editor@localhost",
        GIT_COMMITTER_EMAIL: "editor@localhost",
      };
      try {
        git(["read-tree", parent], { env });
        const blob = git(["hash-object", "-w", "--stdin"], { input: draft.markdown }).trim();
        const mode = git(["ls-tree", parent, "--", draft.path]).split(" ")[0];
        git(["update-index", "--cacheinfo", mode, blob, draft.path], { env });
        const tree = git(["write-tree"], { env }).trim();
        const commit = git(["commit-tree", tree, "-p", parent], {
          env,
          input: "Edit " + draft.path + "\n\nEditor-Submission: " + digest + "\n",
        }).trim();
        git(["update-ref", "refs/heads/" + ref, commit, parent]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    review(ref) {
      const oid = lookup(reviewRef(ref));
      return oid ? result(ref, oid) : null;
    },
    openReview(ref) {
      const oid = head(ref);
      git(["update-ref", reviewRef(ref), oid, "0".repeat(40)]);
      const { digest: _digest, ...review } = result(ref, oid);
      return review;
    },
    patch(id) {
      if (!/^[a-f0-9]{40}$/.test(id)) return null;
      const oid = lookup("refs/vpie/reviews/" + id);
      return oid ? git(["show", "--format=", "--no-ext-diff", oid]) : null;
    },
  };
}
