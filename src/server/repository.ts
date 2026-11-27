import type { Review, Submission } from "../shared/types.js";

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, string>,
  ) {
    super(message);
  }
}

export interface Repository {
  head(ref: string): Promise<string | null>;
  isAncestor(ancestor: string, head: string): Promise<boolean>;
  file(path: string, revision: string): Promise<{ markdown: string; blob: string } | null>;
  message(revision: string): Promise<string>;
  createBranch(ref: string, revision: string): Promise<void>;
  commit(ref: string, parent: string, draft: Submission, digest: string): Promise<void>;
  review(ref: string): Promise<(Review & { digest: string }) | null>;
  openReview(ref: string, path: string, digest: string): Promise<Review>;
}
