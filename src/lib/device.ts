import type { ClientDeviceInfo } from '@/src/types/app';
import { BLUEPRINT_LIMITS, sanitizeDeviceName } from '@/src/lib/validation';

const DEVICE_ID_KEY = 'cadence_device_id';
const DEVICE_NAME_KEY = 'cadence_device_name';

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
}

function extractMajorVersion(ua: string, regex: RegExp): string {
  const match = ua.match(regex);
  return match?.[1] ? ` ${match[1]}` : '';
}

export function detectPlatform(): string {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const uaPlatform = nav.userAgentData?.platform;
  if (uaPlatform) {
    return uaPlatform.slice(0, BLUEPRINT_LIMITS.DEVICE_PLATFORM_MAX_LEN);
  }
  const ua = navigator.userAgent;
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Unknown OS';
}

export function detectBrowser(): string {
  const ua = navigator.userAgent;
  if (/Edg\//i.test(ua)) return `Edge${extractMajorVersion(ua, /Edg\/(\d+)/i)}`;
  if (/OPR\//i.test(ua)) return `Opera${extractMajorVersion(ua, /OPR\/(\d+)/i)}`;
  if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) {
    return `Chrome${extractMajorVersion(ua, /Chrome\/(\d+)/i)}`;
  }
  if (/Firefox\//i.test(ua)) return `Firefox${extractMajorVersion(ua, /Firefox\/(\d+)/i)}`;
  if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) {
    return `Safari${extractMajorVersion(ua, /Version\/(\d+(?:\.\d+)?)/i)}`;
  }
  return 'Web Browser';
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && BLUEPRINT_LIMITS.ID_PATTERN.test(existing) && existing.length <= BLUEPRINT_LIMITS.ID_MAX_LEN) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `dev_${crypto.randomUUID()}`
        : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `dev_session_${Date.now()}`;
  }
}

export function getSavedDeviceName(): string {
  const browserBase = detectBrowser().replace(/\s+\d+(?:\.\d+)?$/, '');
  const fallback = sanitizeDeviceName(`${browserBase} on ${detectPlatform()}`);
  try {
    const saved = localStorage.getItem(DEVICE_NAME_KEY);
    if (saved && saved.trim().length > 0) {
      return sanitizeDeviceName(saved);
    }
    localStorage.setItem(DEVICE_NAME_KEY, fallback);
    return fallback;
  } catch {
    return fallback;
  }
}

export function setSavedDeviceName(name: string): string {
  const clean = sanitizeDeviceName(name);
  try {
    localStorage.setItem(DEVICE_NAME_KEY, clean);
  } catch {
    // Ignore storage quota errors
  }
  return clean;
}

export function getClientDeviceInfo(): ClientDeviceInfo {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: NetworkInformationLike;
    mozConnection?: NetworkInformationLike;
    webkitConnection?: NetworkInformationLike;
  };
  const perf = performance as Performance & {
    memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
  };
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection;

  let timezone = 'UTC';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    timezone = 'UTC';
  }

  const width = typeof window !== 'undefined' ? window.innerWidth : 0;
  const height = typeof window !== 'undefined' ? window.innerHeight : 0;
  const dpr = typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1;

  return {
    deviceId: getOrCreateDeviceId(),
    deviceName: getSavedDeviceName(),
    platform: detectPlatform().slice(0, BLUEPRINT_LIMITS.DEVICE_PLATFORM_MAX_LEN),
    browser: detectBrowser().slice(0, BLUEPRINT_LIMITS.DEVICE_BROWSER_MAX_LEN),
    cpuCores: typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 0,
    memoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 0,
    online: navigator.onLine,
    jsHeapUsedBytes: perf.memory ? perf.memory.usedJSHeapSize : null,
    jsHeapLimitBytes: perf.memory ? perf.memory.jsHeapSizeLimit : null,
    viewport: width > 0 && height > 0 ? `${width}×${height}` : 'Unknown',
    pixelRatio: Number(dpr.toFixed(2)),
    timezone,
    connectionType: conn?.effectiveType ? conn.effectiveType.toUpperCase() : null,
    downlinkMbps: typeof conn?.downlink === 'number' ? Number(conn.downlink.toFixed(1)) : null,
    rttMs: typeof conn?.rtt === 'number' ? Math.round(conn.rtt) : null,
  };
}
