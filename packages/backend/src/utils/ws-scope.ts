/**
 * Per-WebSocket server scope, so managers/viewers only receive live events
 * (music bot status, flow executions) of TS servers assigned to them.
 * null = admin (sees everything). Missing entry = not resolved yet → only unscoped events.
 */
const scopes = new WeakMap<object, Set<number> | null>();

export function setWsScope(ws: object, serverIds: number[] | null): void {
  scopes.set(ws, serverIds === null ? null : new Set(serverIds));
}

export function wsCanSee(ws: object, serverConfigId: number | undefined): boolean {
  if (serverConfigId === undefined) return true;
  const scope = scopes.get(ws);
  if (scope === undefined) return false;
  return scope === null || scope.has(serverConfigId);
}
