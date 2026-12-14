export type SessionSyncEvent =
  | { type: 'LOGOUT'; tabId: string; ts: number }
  | { type: 'USER_CHANGED'; userId: string; tabId: string; ts: number };

const CHANNEL_NAME = 'collabcanvas-auth';
const STORAGE_KEY = 'collabcanvas-auth-sync';

function createTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

const TAB_ID = createTabId();

function parseSessionSyncEvent(raw: unknown): SessionSyncEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.tabId !== 'string' || typeof candidate.ts !== 'number') return null;
  if (candidate.type === 'LOGOUT') {
    return { type: 'LOGOUT', tabId: candidate.tabId, ts: candidate.ts };
  }
  if (candidate.type === 'USER_CHANGED' && typeof candidate.userId === 'string' && candidate.userId.length > 0) {
    return { type: 'USER_CHANGED', userId: candidate.userId, tabId: candidate.tabId, ts: candidate.ts };
  }
  return null;
}

function broadcastEvent(event: SessionSyncEvent): void {
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(CHANNEL_NAME);
      channel.postMessage(event);
      channel.close();
      return;
    } catch {
      // Fall back to localStorage when BroadcastChannel cannot be opened
    }
  }
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(event));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }
}

export function broadcastLogout(): void {
  broadcastEvent({ type: 'LOGOUT', tabId: TAB_ID, ts: Date.now() });
}

export function broadcastUserChanged(userId: string): void {
  broadcastEvent({ type: 'USER_CHANGED', userId, tabId: TAB_ID, ts: Date.now() });
}

export function subscribeSessionSync(onEvent: (event: SessionSyncEvent) => void): () => void {
  const handleRawEvent = (raw: unknown) => {
    const parsed = parseSessionSyncEvent(raw);
    if (!parsed || parsed.tabId === TAB_ID) return;
    onEvent(parsed);
  };

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (message: MessageEvent<unknown>) => {
        handleRawEvent(message.data);
      };
    } catch {
      channel = null;
    }
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      handleRawEvent(JSON.parse(event.newValue));
    } catch {
      // Ignore malformed storage payloads
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage);
  }

  return () => {
    if (channel) {
      channel.onmessage = null;
      channel.close();
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage);
    }
  };
}
