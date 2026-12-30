export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    options: { requestId?: string; details?: unknown } = {},
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.requestId = options.requestId;
    this.details = options.details;
  }
}

interface BffFetchOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  formData?: FormData;
  projectId?: string | null;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

function buildUrl(path: string): string {
  if (path.startsWith("/api/")) {
    return path;
  }
  return `/api/bff${path.startsWith("/") ? path : `/${path}`}`;
}

interface ErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    request_id?: string;
    details?: unknown;
  };
}

async function parseError(response: Response): Promise<ApiClientError> {
  let payload: ErrorEnvelope | null = null;
  try {
    payload = (await response.json()) as ErrorEnvelope;
  } catch {
    payload = null;
  }
  const error = payload?.error;
  return new ApiClientError(
    response.status,
    error?.code ?? "REQUEST_FAILED",
    error?.message ?? `Error HTTP ${response.status}`,
    {
      ...(error?.request_id ? { requestId: error.request_id } : {}),
      ...(error?.details !== undefined ? { details: error.details } : {}),
    },
  );
}

export async function bffFetch<T>(
  path: string,
  options: BffFetchOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.projectId) {
    headers["X-Project-Id"] = options.projectId;
  }

  let body: BodyInit | undefined;
  if (options.formData) {
    body = options.formData;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path), {
      method: options.method ?? "GET",
      headers,
      body,
      credentials: "same-origin",
      cache: "no-store",
      signal: options.signal,
    });
  } catch {
    throw new ApiClientError(
      0,
      "NETWORK_ERROR",
      "No se pudo conectar con el servidor. Verifica tu conexión.",
    );
  }

  if (!response.ok) {
    throw await parseError(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return undefined as T;
  }

  const payload = (await response.json()) as {
    success?: boolean;
    data?: T;
  };
  if (payload && payload.success === true) {
    return payload.data as T;
  }
  return payload as T;
}

export interface BffBlobResult {
  blob: Blob;
  contentType: string;
  filename?: string;
  sha256?: string;
}

export async function bffFetchBlob(
  path: string,
  options: { projectId?: string | null; signal?: AbortSignal } = {},
): Promise<BffBlobResult> {
  const headers: Record<string, string> = {};
  if (options.projectId) {
    headers["X-Project-Id"] = options.projectId;
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path), {
      method: "GET",
      headers,
      credentials: "same-origin",
      cache: "no-store",
      signal: options.signal,
    });
  } catch {
    throw new ApiClientError(
      0,
      "NETWORK_ERROR",
      "No se pudo conectar con el servidor.",
    );
  }

  if (!response.ok) {
    throw await parseError(response);
  }

  const disposition = response.headers.get("content-disposition") ?? "";
  const filenameMatch = /filename="([^"]+)"/.exec(disposition);
  return {
    blob: await response.blob(),
    contentType: response.headers.get("content-type") ?? "application/octet-stream",
    ...(filenameMatch?.[1] ? { filename: filenameMatch[1] } : {}),
    ...(response.headers.get("x-unyx-sha256")
      ? { sha256: response.headers.get("x-unyx-sha256") ?? undefined }
      : {}),
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
