export type PageSize = 25 | 50 | 100;
export type PageQuery = { page?: number; pageSize?: PageSize };
export type PageResult<T> = {
  items: T[];
  pagination: { page: number; pageSize: PageSize; totalItems: number; totalPages: number };
};

export function queryString(filters: Record<string, string | boolean | number | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  return query.size ? "?" + query : "";
}

interface ErrorData {
  code: string;
  message: string;
  details: Record<string, unknown>;
  requestId: string | null;
}

export class ApiError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;
  readonly requestId: string | null;

  constructor(
    readonly status: number,
    data: ErrorData,
  ) {
    super(data.message);
    this.name = "ApiError";
    this.code = data.code;
    this.details = data.details;
    this.requestId = data.requestId;
  }
}

export const sessionRejectedEvent = "ku-spot:session-rejected";

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (typeof options.body === "string") headers.set("Content-Type", "application/json");
  const response = await fetch("/api/v1" + path, {
    ...options,
    headers,
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    const error = await readApiError(response);
    if (
      path !== "/me" &&
      error.status === 401 &&
      error.code === "UNAUTHENTICATED" &&
      !options.signal?.aborted &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new Event(sessionRejectedEvent));
    }
    throw error;
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

async function readApiError(response: Response) {
  const body = await response.json().catch(() => null);
  const error = body?.error;
  return new ApiError(response.status, {
    code: typeof error?.code === "string" ? error.code : "HTTP_ERROR",
    message: typeof error?.message === "string" ? error.message : "The request failed.",
    details: error?.details && typeof error.details === "object" ? error.details : {},
    requestId:
      typeof error?.requestId === "string" ? error.requestId : response.headers.get("X-Request-Id"),
  });
}
