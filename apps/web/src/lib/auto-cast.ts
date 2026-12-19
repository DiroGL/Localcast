import type { StreamPhase } from '../../../../packages/shared/src/index.js';

/**
 * Sends the broadcast to the television once per broadcast started from this panel. A panel
 * opened while already live, a reconnection or a channel change must not send it again.
 */
export function autoCast(armed: boolean, phase: StreamPhase) {
  if (phase === 'idle' || phase === 'error') return { armed: true, send: false };
  if (phase === 'live') return { armed: false, send: armed };
  return { armed, send: false };
}
