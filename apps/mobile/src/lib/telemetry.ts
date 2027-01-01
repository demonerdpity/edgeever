// Telemetry is disabled for this fork: the mobile app must never report to
// cloud.edgeever.org. The module surface is kept for existing callers.

export async function reportMobileTelemetry(
  _options?: Record<string, unknown>,
): Promise<boolean> {
  return false;
}

export function subscribeMobileTelemetry(): () => void {
  return () => {};
}
