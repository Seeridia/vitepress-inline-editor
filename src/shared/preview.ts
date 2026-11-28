/** Both the build and the request handler address the same published snapshot. */
export async function previewAssetPath(revision: string, path: string): Promise<string> {
  const key = new TextEncoder().encode(revision + "\0" + path);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", key));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return "_editor/" + hex + ".json";
}
