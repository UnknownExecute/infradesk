import type { Change } from '@infradesk/model';
import { create } from 'zustand';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Die Anmeldung ist abgelaufen, der Plan bleibt aber offen, damit nichts verloren geht. */
export const useSession = create<{ userId: string; login: string; hasPassword: boolean; expired: boolean }>()(() => ({ userId: '', login: '', hasPassword: true, expired: false }));

/** Wirft `ApiError`, wenn der Dienst antwortet, und einen anderen Fehler, wenn er nicht erreichbar ist. */
export async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (res.status === 401 && !path.startsWith('/auth/')) useSession.setState({ expired: true });
  if (!res.ok) throw new ApiError(res.status, data.message ?? 'Der Dienst meldet einen Fehler.');
  return data;
}

export type Role = 'view' | 'edit';
export type AiAccess = 'off' | 'propose' | 'log';
export interface Tenant {
  id: string;
  name: string;
  ai: AiAccess;
  role: Role;
}
export interface Proposal {
  id: string;
  title: string;
  reason: string;
  rev: number;
  steps: string[];
  changes: Change[];
  createdAt: string;
}
export interface AppState {
  /** Die Anmeldung ist eingerichtet */
  login: boolean;
  /** Läuft auf einem Server statt auf diesem Computer */
  server: boolean;
  secondRequired: boolean;
  /** Der zweite Faktor muss noch eingerichtet werden */
  setup: boolean;
  /** Über SSO angemeldet, der Code aus der App fehlt noch */
  waiting: boolean;
  /** Anbieter für die Anmeldung über SSO */
  sso: { id: string; name: string }[];
  user: { id: string; name: string; login: string | null; admin: boolean; second: boolean; hasPassword: boolean } | null;
  tenants: Tenant[];
}
export const stateQuery = { queryKey: ['state'], queryFn: () => api<AppState>('GET', '/state') };
