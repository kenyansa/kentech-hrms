import type { ApiErrorBody } from '@hrms/shared';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;
  constructor(status: number, body?: Partial<ApiErrorBody>) {
    super(body?.error?.message ?? 'We could not reach the server. Check your connection and try again.');
    this.status = status;
    this.code = body?.error?.code ?? 'unreachable';
    this.fields = body?.error?.fields ?? {};
  }
}

async function send<T>(method: string, path: string, body?: unknown, key?: string): Promise<T> {
  const isFile = body instanceof File;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = isFile ? body.type : 'application/json';
  if (key) headers['Idempotency-Key'] = key;
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers,
    body: isFile ? body : body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError(0);
  });
  // A proxy in between may answer with something other than JSON.
  const data: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok) throw new ApiError(response.status, data as Partial<ApiErrorBody> | undefined);
  return data as T;
}

export const api = {
  get: <T>(path: string) => send<T>('GET', path),
  /** With a `key`, sending again after a lost reply does not do it twice. */
  post: <T = void>(path: string, body?: unknown, key?: string) => send<T>('POST', path, body, key),
  /** Sends a file as the whole body. */
  upload: <T = void>(path: string, file: File) => send<T>('POST', path, file),
  delete: <T = void>(path: string) => send<T>('DELETE', path),
  put: <T = void>(path: string, body?: unknown) => send<T>('PUT', path, body),
};

export const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Something went wrong. Try again.';
