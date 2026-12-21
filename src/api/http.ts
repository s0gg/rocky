export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function handle<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(response.status, body?.error ?? `Request failed (${response.status})`);
  }
  const type = response.headers.get("content-type") ?? "";
  return (type.includes("application/json") ? response.json() : response.text()) as Promise<T>;
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  return handle<T>(await fetch(path, { signal }));
}

export async function apiSend<T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  return handle<T>(await fetch(path, init));
}

/** Sends a file as it is, with its own content type. */
export async function apiUpload<T>(path: string, file: Blob): Promise<T> {
  const headers = { "content-type": file.type };
  return handle<T>(await fetch(path, { method: "POST", headers, body: file }));
}

export interface PullRef {
  owner: string;
  repo: string;
  number: number;
}

export const repoPath = ({ owner, repo }: { owner: string; repo: string }) =>
  `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

export const pullPath = (pr: PullRef) => `${repoPath(pr)}/pulls/${pr.number}`;
