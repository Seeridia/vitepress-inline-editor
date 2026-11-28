export interface PageEditorData {
  path: string;
  revision: string;
  apiBase: string;
}

export interface SourceFile {
  draftOnly?: boolean;
  requiresContributor?: boolean;
  requiresAccount?: boolean;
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

/** Host-provided, only invoked as part of an explicit submission. */
export interface EditorAccountClient {
  signIn(returnTo: string): void | Promise<void>;
  current(): Promise<{ name: string | null } | null>;
  setName(name: string): Promise<void>;
}
