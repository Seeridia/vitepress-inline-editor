export interface PageEditorData {
  path: string;
  revision: string;
  apiBase: string;
}

export interface SourceFile {
  requiresContributor?: boolean;
  headRevision?: string;
  path: string;
  baseCommit: string;
  baseBlob: string;
  markdown: string;
  repository: string;
  branch: string;
}

export interface Submission {
  submissionId: string;
  path: string;
  baseCommit: string;
  baseBlob: string;
  markdown: string;
}

export interface Review {
  number: number;
  url: string;
  state: string;
  provider: "github" | "local";
}
