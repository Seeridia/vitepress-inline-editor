import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { allowedFiles, commitId } from "../shared/paths.js";
import { contributorFrom, type Contributor } from "../shared/contributor.js";
import type { Submission } from "../shared/types.js";
import { gitHubRepository, type GitHubAppCredentials } from "./github.js";
import { HttpError, type Repository } from "./repository.js";
import { readSource, submit } from "./submission.js";

export type { Repository, GitHubAppCredentials };
export type { Contributor };
export interface ResolvedContributor extends Contributor {
  accountId?: string;
}
export interface SubmissionAccount extends ResolvedContributor {
  accountId: string;
  profileUrl?: string;
  submissionsUrl?: string;
}
export interface Contribution {
  repository: string;
  branch: string;
  head: string;
  path: string;
  contributor: ResolvedContributor;
}
export interface EditorServerOptions {
  repository: string;
  branch: string;
  include: string[];
  origin: string;
  sessionSecret: string;
  githubApp: GitHubAppCredentials;
  authorize?: (request: Request) => boolean | Promise<boolean>;
  submissionAccount?: (request: Request) => Promise<SubmissionAccount | null | "name_required">;
  recordContribution?: (entry: Contribution) => Promise<void> | void;
  resolveContributor?: (
    request: Request,
    claimed: Contributor,
  ) => Promise<ResolvedContributor> | ResolvedContributor;
}

type HandlerOptions = Omit<EditorServerOptions, "githubApp">;
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const limit = 2 * 1024 * 1024;

async function submissionBody(request: Request): Promise<Submission & { contributor?: unknown }> {
  const reader = request.body?.getReader();
  if (!reader || request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    throw new HttpError(415, "invalid_body", "需要 JSON 稿件");
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new HttpError(413, "too_large", "稿件过大");
    }
    chunks.push(value);
  }
  let draft: Submission;
  try {
    draft = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid_json", "稿件格式错误");
  }
  if (
    !draft ||
    typeof draft.submissionId !== "string" ||
    !uuid.test(draft.submissionId) ||
    typeof draft.path !== "string" ||
    typeof draft.markdown !== "string" ||
    typeof draft.baseBlob !== "string" ||
    !commitId.test(draft.baseBlob) ||
    typeof draft.baseCommit !== "string" ||
    !commitId.test(draft.baseCommit)
  )
    throw new HttpError(400, "invalid_draft", "稿件字段不完整");
  if (Buffer.byteLength(draft.markdown) > 256 * 1024)
    throw new HttpError(413, "too_large", "稿件过大");
  return draft;
}

export function createEditorHandler(options: EditorServerOptions) {
  return createRepositoryHandler(
    options,
    gitHubRepository(options.repository, options.branch, options.githubApp),
  );
}

/** Also used by the isolated local playground. */
export function createRepositoryHandler(options: HandlerOptions, store: Repository) {
  if (options.submissionAccount && !options.recordContribution)
    throw new Error("Account submissions require a contribution recorder");
  const accepts = allowedFiles(options.include);
  const origin = new URL(options.origin).origin;
  if (
    options.sessionSecret?.length < 32 ||
    !options.sessionSecret ||
    !options.branch ||
    !options.repository
  )
    throw new Error("Configure a repository, branch and session secret (32+ characters)");
  const sign = (value: string) =>
    createHmac("sha256", options.sessionSecret).update(value).digest("hex");
  const cookieName = "vpie_" + sign(options.repository + ":" + options.branch).slice(0, 12);
  const counts = new Map<string, number>();
  let windowStart = Date.now();
  const rateLimit = (session: string) => {
    if (Date.now() - windowStart >= 60_000) {
      counts.clear();
      windowStart = Date.now();
    }
    const count = counts.get(session) ?? 0;
    const total = counts.get("*") ?? 0;
    if (count >= 15 || total >= 120)
      throw new HttpError(429, "rate_limit", "投稿较频繁，请稍后重试");
    counts.set("*", total + 1);
    counts.set(session, count + 1);
  };
  function sessionOf(request: Request): string | null {
    const cookie = (request.headers.get("cookie") ?? "")
      .split(/;\s*/)
      .find((pair) => pair.startsWith(cookieName + "="));
    if (!cookie) return null;
    const [id, signature] = cookie.slice(cookieName.length + 1).split(".");
    if (!id || !uuid.test(id) || !signature || !/^[a-f0-9]{64}$/.test(signature)) return null;
    return timingSafeEqual(Buffer.from(signature), Buffer.from(sign("cookie:" + id))) ? id : null;
  }
  const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
    Response.json(data, {
      status,
      headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers },
    });
  return async (request: Request): Promise<Response> => {
    try {
      if (options.authorize && !(await options.authorize(request)))
        throw new HttpError(403, "forbidden", "需要站点投稿权限");
      const url = new URL(request.url);
      const session = sessionOf(request);
      if (request.method === "GET" && url.pathname.endsWith("/source")) {
        const path = url.searchParams.get("path") ?? "";
        const revision = url.searchParams.get("revision") ?? "";
        if (!accepts(path) || !commitId.test(revision))
          throw new HttpError(404, "unknown_file", "文章不在可编辑范围内");
        const { file, head } = await readSource(store, options.branch, path, revision);
        const id = session ?? randomUUID();
        const headers: Record<string, string> = {};
        if (!session)
          headers["set-cookie"] =
            cookieName +
            "=" +
            id +
            "." +
            sign("cookie:" + id) +
            "; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000" +
            (origin.startsWith("https:") ? "; Secure" : "");
        return json(
          {
            path,
            markdown: file.markdown,
            baseBlob: file.blob,
            baseCommit: revision,
            headRevision: head,
            repository: options.repository,
            branch: options.branch,
            requiresContributor: Boolean(options.recordContribution),
            requiresAccount: Boolean(options.submissionAccount),
          },
          200,
          headers,
        );
      }
      if (request.method !== "POST" || !url.pathname.endsWith("/submissions"))
        throw new HttpError(404, "not_found", "未知接口");
      if (request.headers.get("origin") !== origin || !session)
        throw new HttpError(403, "invalid_session", "请重新打开文章建立投稿会话");
      rateLimit(session);
      const { contributor: claimed, ...draft } = await submissionBody(request);
      if (!accepts(draft.path)) throw new HttpError(403, "forbidden_path", "文章不在可编辑范围内");
      const account = await options.submissionAccount?.(request);
      if (account === null) throw new HttpError(401, "login_required", "请登录后确认投稿");
      if (account === "name_required") throw new HttpError(428, "name_required", "请确认公开署名");
      if (options.submissionAccount && (!account?.accountId || !contributorFrom(account)))
        throw new HttpError(503, "identity_unavailable", "暂时无法确认投稿身份");
      const owner = account ? { accountId: account.accountId } : session;
      const ref =
        "editor/" +
        sign(JSON.stringify([options.repository, options.branch, owner, draft.submissionId])).slice(
          0,
          40,
        );
      let attribution;
      const record = options.recordContribution;
      if (record) {
        const entered = account ?? contributorFrom(claimed);
        if (!entered) throw new HttpError(422, "invalid_contributor", "请填写用户名和有效邮箱");
        const resolved =
          !account && options.resolveContributor
            ? await options.resolveContributor(request, entered)
            : entered;
        const identity = contributorFrom(resolved);
        if (!identity) throw new HttpError(422, "invalid_contributor", "投稿署名无效");
        const accountId = (resolved as ResolvedContributor).accountId;
        const contributor: ResolvedContributor = accountId ? { ...identity, accountId } : identity;
        attribution = {
          tag: sign(
            JSON.stringify(
              account
                ? [ref, account.accountId]
                : [ref, contributor.name, contributor.email, accountId ?? null],
            ),
          ),
          record: () =>
            record({
              repository: options.repository,
              branch: options.branch,
              head: ref,
              path: draft.path,
              contributor,
            }),
        };
      }
      const result = await submit(store, options.branch, ref, draft, attribution);
      const body =
        account && "review" in result.body
          ? {
              ...result.body,
              profileUrl: account.profileUrl,
              submissionsUrl: account.submissionsUrl,
            }
          : result.body;
      return json(body, result.status);
    } catch (e) {
      if (e instanceof HttpError)
        return json({ code: e.code, message: e.message, ...e.details }, e.status);
      const upstream = e as {
        status?: number;
        response?: { headers?: Record<string, string> };
        errors?: { type?: string }[];
      };
      const headers = upstream?.response?.headers;
      if (
        upstream?.status === 429 ||
        headers?.["x-ratelimit-remaining"] === "0" ||
        headers?.["retry-after"] ||
        upstream?.errors?.some((issue) => issue.type === "RATE_LIMITED")
      ) {
        return json({ code: "rate_limit", message: "仓库请求较多，请稍后重试" }, 429);
      }
      if (
        upstream?.status === 401 ||
        upstream?.status === 403 ||
        upstream?.errors?.some((issue) => issue.type === "FORBIDDEN")
      ) {
        return json(
          { code: "app_permissions", message: "请联系维护者检查 GitHub App 的安装与仓库权限" },
          503,
        );
      }
      return json(
        { code: "repository_unavailable", message: "仓库暂时无法完成请求，请稍后重试" },
        503,
      );
    }
  };
}
