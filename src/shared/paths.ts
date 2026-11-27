import picomatch from "picomatch";

export function allowedFiles(patterns: string[]) {
  if (!patterns.length) throw new Error("At least one editable Markdown path is required");
  const matches = picomatch(patterns, { dot: false });
  return (path: string) =>
    path.endsWith(".md") &&
    !/[\\:%?#\x00-\x1f]/.test(path) &&
    path.split("/").every((part) => part.length > 0 && !part.startsWith(".")) &&
    matches(path);
}

export const commitId = /^[a-f0-9]{40}$/;
