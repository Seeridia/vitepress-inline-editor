import { previewAssetPath } from "../shared/preview.js";

const missing = () =>
  Response.json(
    { code: "unknown_source", message: "找不到这版文章，请刷新预览页后重试。" },
    { status: 404, headers: { "cache-control": "no-store" } },
  );

/** Serve published sources through the usual editor API and delegate site requests to the host. */
export async function serveEditorPreview(
  request: Request,
  assets: { fetch(request: Request): Promise<Response> },
  apiBase = "/api/editor/",
): Promise<Response> {
  const url = new URL(request.url);
  const base = apiBase.replace(/\/?$/, "/");
  if (url.pathname === base + "submissions" && request.method === "POST") {
    return Response.json(
      { code: "preview_only", message: "开发预览仅支持编辑草稿和查看差异。" },
      { status: 403 },
    );
  }
  if (url.pathname !== base + "source") return assets.fetch(request);
  if (request.method !== "GET") {
    return Response.json(
      { message: "请使用 GET 读取原稿。" },
      { status: 405, headers: { Allow: "GET" } },
    );
  }
  const path = url.searchParams.get("path");
  const revision = url.searchParams.get("revision");
  if (!path || !revision || !/^[a-f0-9]{40}$/.test(revision)) return missing();
  const file = await previewAssetPath(revision, path);
  const asset = await assets.fetch(new Request(new URL("/" + file, url.origin)));
  if (
    asset.status === 404 ||
    (asset.ok && !asset.headers.get("content-type")?.includes("application/json"))
  ) {
    return missing();
  }
  if (!asset.ok) return Response.json({ message: "原稿暂时无法读取，请重试。" }, { status: 502 });
  return new Response(asset.body, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
