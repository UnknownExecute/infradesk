export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Wirft `ApiError`, wenn der Dienst antwortet, und einen anderen Fehler, wenn er nicht erreichbar ist. */
export async function api<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new ApiError(res.status, data.message ?? 'Der Dienst meldet einen Fehler.');
  return data;
}

export interface Tenant {
  id: string;
  name: string;
}
export interface AppState {
  user: { id: string; name: string } | null;
  tenants: Tenant[];
}
export const stateQuery = { queryKey: ['state'], queryFn: () => api<AppState>('GET', '/state') };
