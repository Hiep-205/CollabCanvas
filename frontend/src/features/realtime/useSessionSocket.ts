import { useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';

/**
 * Confirms WS handshake auth rejection against HTTP /api/auth/me before revoking UI session,
 * preventing false logouts in HTTP-only test harnesses or transient proxy upgrade mismatches.
 */
export async function handleSocketAuthError(
  socket: Socket,
  err: Error | undefined,
  isCancelled: () => boolean,
  onSessionRevoked: (() => void) | undefined,
): Promise<void> {
  if (err?.message !== 'AUTH_INVALID' && err?.message !== 'AUTH_REQUIRED') return;
  socket.disconnect();
  try {
    const res = await fetch('/api/auth/me', { credentials: 'include' });
    if (!isCancelled() && res.status === 401) {
      onSessionRevoked?.();
    }
  } catch {
    // Network unreachable — let visibility/focus or next REST call revalidate session
  }
}

export function useSessionSocket(enabled: boolean, onSessionRevoked: () => void): void {
  const onSessionRevokedRef = useRef(onSessionRevoked);

  useEffect(() => {
    onSessionRevokedRef.current = onSessionRevoked;
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let disposed = false;
    const socket: Socket = io('/realtime', {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    socket.on('session:revoked', () => {
      onSessionRevokedRef.current();
    });

    socket.on('connect_error', (err?: Error) => {
      void handleSocketAuthError(socket, err, () => disposed, () => onSessionRevokedRef.current());
    });

    return () => {
      disposed = true;
      socket.disconnect();
    };
  }, [enabled]);
}
