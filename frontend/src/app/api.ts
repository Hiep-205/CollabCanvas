export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const AUTH_EXEMPT_401_PATH = /^\/auth\/(login|register|me|forgot-password|reset-password)(\/|$|\?)/;

let unauthorizedHandler: ((path: string) => void) | null = null;

export function setUnauthorizedHandler(handler: ((path: string) => void) | null): void {
  unauthorizedHandler = handler;
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    const isFormData = typeof FormData !== 'undefined' && options?.body instanceof FormData;
    response = await fetch(`/api${path}`, {
      ...options,
      credentials: 'include',
      headers: {
        ...(options?.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
        ...(options?.method && options.method !== 'GET' ? { Origin: window.location.origin } : {}),
        ...options?.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'Network error');
  }
  if (!response.ok) {
    let errorMessage = `HTTP ${response.status}`;
    try {
      const payload = (await response.json()) as { message?: unknown } | null;
      if (payload && typeof payload.message === 'string' && payload.message.trim()) {
        errorMessage = payload.message.trim();
      } else if (payload && Array.isArray(payload.message)) {
        const joined = payload.message
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .join('; ');
        if (joined) errorMessage = joined;
      }
    } catch {
      // Fall back to HTTP status text when response body is not JSON
    }
    if (response.status === 401 && !AUTH_EXEMPT_401_PATH.test(path)) {
      unauthorizedHandler?.(path);
    }
    throw new ApiError(response.status, errorMessage);
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

export type Workspace = {
  id: string;
  name: string;
  role: 'owner' | 'editor' | 'viewer';
  description?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type User = {
  id: string;
  email: string;
  displayName: string;
};

export type WorkspaceInvitation = {
  id: string;
  workspace: { id: string; name: string };
  inviterName: string;
  role: 'editor' | 'viewer';
  createdAt: string;
  expiresAt: string;
};

export async function listWorkspaces(): Promise<Workspace[]> {
  const items: Workspace[] = [];
  for (let page = 1; page <= 1000; page += 1) {
    const result = await api<{ items: Workspace[]; nextPage: number | null }>(`/workspaces?page=${page}`);
    items.push(...result.items);
    if (result.nextPage == null) return items;
  }
  throw new Error('Too many workspace pages');
}

export type DashboardOverview = {
  summary: { workspaceCount: number; taskCount: number; completedCount: number; myOpenCount: number; myOverdueCount: number };
  tasks: { id: string; title: string; workspaceId: string; workspaceName: string; status: string; priority: string; dueAt: string | null }[];
  page: number;
  nextPage: number | null;
  asOf: string;
};
