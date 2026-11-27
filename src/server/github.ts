import { App } from "octokit";
import type { Repository } from "./repository.js";
import { HttpError } from "./repository.js";

export interface GitHubAppCredentials {
  appId: string;
  installationId?: string;
  privateKey: string;
}
export function gitHubRepository(
  repository: string,
  branch: string,
  credentials: GitHubAppCredentials,
): Repository {
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repository) ||
    !credentials?.appId ||
    !credentials.privateKey ||
    (credentials.installationId !== undefined && !/^[1-9]\d*$/.test(credentials.installationId))
  )
    throw new Error("Invalid GitHub App or content repository configuration");
  const [owner, repo] = repository.split("/");
  const app = new App({ appId: credentials.appId, privateKey: credentials.privateKey });
  const missing = (e: unknown) => (e as { status?: number })?.status === 404;
  let installation: Promise<number> | undefined;
  const api = async () => {
    if (credentials.installationId)
      return app.getInstallationOctokit(Number(credentials.installationId));
    installation ??= app.octokit.rest.apps.getRepoInstallation({ owner, repo }).then(
      ({ data }) => data.id,
      (error: unknown) => {
        installation = undefined;
        if (missing(error))
          throw new HttpError(503, "app_not_installed", "请维护者将投稿 App 安装到此仓库");
        throw error;
      },
    );
    return app.getInstallationOctokit(await installation);
  };
  return {
    async head(ref) {
      try {
        return (await (await api()).rest.git.getRef({ owner, repo, ref: "heads/" + ref })).data
          .object.sha;
      } catch (e) {
        if (missing(e)) {
          if (ref === branch) installation = undefined;
          return null;
        }
        throw e;
      }
    },
    async isAncestor(ancestor, head) {
      if (ancestor === head) return true;
      try {
        const { data } = await (
          await api()
        ).rest.repos.compareCommitsWithBasehead({
          owner,
          repo,
          basehead: ancestor + "..." + head,
          per_page: 1,
        });
        return data.merge_base_commit.sha === ancestor;
      } catch (e) {
        if (missing(e)) return false;
        throw e;
      }
    },
    async file(path, revision) {
      try {
        const client = await api();
        const slash = path.lastIndexOf("/");
        const directory = revision + ":" + (slash < 0 ? "" : path.slice(0, slash));
        // Inspect the Git tree first. The Contents API can dereference a symlink.
        const { repository: result } = await client.graphql<{
          repository: {
            object: {
              entries?: { name: string; mode: number; oid: string; size: number }[];
            } | null;
          };
        }>(
          "query($owner:String!, $repo:String!, $directory:String!) { repository(owner:$owner, name:$repo) { object(expression:$directory) { ... on Tree { entries { name mode oid size } } } } }",
          { owner, repo, directory },
        );
        const entry = result.object?.entries?.find((item) => item.name === path.slice(slash + 1));
        if (!entry || ![0o100644, 0o100755].includes(entry.mode)) return null;
        if (entry.size > 256 * 1024)
          throw new HttpError(413, "too_large", "文章超出在线编辑大小限制");
        const { data } = await client.rest.git.getBlob({ owner, repo, file_sha: entry.oid });
        const bytes = Buffer.from(data.content, "base64");
        try {
          return {
            markdown: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
            blob: entry.oid,
          };
        } catch {
          throw new HttpError(422, "encoding", "在线编辑需要 UTF-8 编码的 Markdown");
        }
      } catch (e) {
        if (missing(e)) return null;
        throw e;
      }
    },
    async message(revision) {
      return (await (await api()).rest.git.getCommit({ owner, repo, commit_sha: revision })).data
        .message;
    },
    async createBranch(ref, revision) {
      await (
        await api()
      ).rest.git.createRef({ owner, repo, ref: "refs/heads/" + ref, sha: revision });
    },
    async commit(ref, parent, draft, digest) {
      await (
        await api()
      ).graphql(
        "mutation($input:CreateCommitOnBranchInput!) { createCommitOnBranch(input:$input) { commit { oid } } }",
        {
          input: {
            branch: { repositoryNameWithOwner: repository, branchName: ref },
            expectedHeadOid: parent,
            message: { headline: "docs: edit " + draft.path, body: "Editor-Submission: " + digest },
            fileChanges: {
              additions: [
                { path: draft.path, contents: Buffer.from(draft.markdown).toString("base64") },
              ],
            },
          },
        },
      );
    },
    async review(ref) {
      const { data } = await (
        await api()
      ).rest.pulls.list({
        owner,
        repo,
        head: owner + ":" + ref,
        base: branch,
        state: "all",
        per_page: 1,
      });
      const pr = data[0];
      if (!pr) return null;
      return {
        number: pr.number,
        url: pr.html_url,
        state: pr.merged_at ? "merged" : pr.state,
        provider: "github",
        digest: pr.body?.match(/<!-- editor-submission: ([\da-f]{64}) -->/)?.[1] ?? "",
      };
    },
    async openReview(ref, path, digest) {
      const { data } = await (
        await api()
      ).rest.pulls.create({
        owner,
        repo,
        head: ref,
        base: branch,
        title: "修订 " + path.split("/").at(-1),
        body:
          "读者通过站内编辑器提交了对 \u0060" +
          path +
          "\u0060 的修改。\n\n<!-- editor-submission: " +
          digest +
          " -->",
      });
      return { number: data.number, url: data.html_url, state: data.state, provider: "github" };
    },
  };
}
