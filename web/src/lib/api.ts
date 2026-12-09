export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: any,
  ) {
    super(message);
  }
}

async function handle<T>(res: Response): Promise<T> {
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not json */
  }
  if (!res.ok) {
    if (res.status === 401 && json?.code === 'auth_required') window.dispatchEvent(new Event('auth-required'));
    throw new ApiError(res.status, json?.error ?? `Request failed (${res.status})`, json?.code, json?.details);
  }
  return json as T;
}

export const api = {
  get: <T = any>(url: string) => fetch(url, { credentials: 'same-origin' }).then((r) => handle<T>(r)),
  send: <T = any>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown) =>
    fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then((r) => handle<T>(r)),
  post: <T = any>(url: string, body?: unknown) => api.send<T>('POST', url, body ?? {}),
  put: <T = any>(url: string, body?: unknown) => api.send<T>('PUT', url, body ?? {}),
  patch: <T = any>(url: string, body?: unknown) => api.send<T>('PATCH', url, body ?? {}),
  del: <T = any>(url: string) => api.send<T>('DELETE', url),
  upload: <T = any>(url: string, file: File, fields: Record<string, string> = {}) => {
    const fd = new FormData();
    Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
    fd.append('file', file);
    return fetch(url, { method: 'POST', body: fd, credentials: 'same-origin' }).then((r) => handle<T>(r));
  },
};

export function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
