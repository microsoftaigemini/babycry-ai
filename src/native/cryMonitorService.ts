import { Capacitor, registerPlugin } from '@capacitor/core';

interface CryMonitorServicePlugin {
  start(): Promise<void>;
  stop(): Promise<void>;
}

const CryMonitorService = registerPlugin<CryMonitorServicePlugin>('CryMonitorService');

export async function startNativeMonitorService(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await CryMonitorService.start();
  } catch {
    // Non-fatal if foreground service permission is unavailable
  }
}

export async function stopNativeMonitorService(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await CryMonitorService.stop();
  } catch {
    // Ignore stop failures
  }
}
