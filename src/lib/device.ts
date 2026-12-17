import type { ClientDeviceInfo, DeviceSession } from '@/src/types/app';
import { BLUEPRINT_LIMITS, sanitizeDeviceName, sanitizeString } from '@/src/lib/validation';

export const DEVICE_HEARTBEAT_INTERVAL_MS = 25_000;
export const DEVICE_ACTIVE_WINDOW_MS = 180_000;
export const DEVICE_DEAD_PRUNE_WINDOW_MS = 24 * 60 * 60 * 1000;

const DEVICE_ID_KEY = 'cadence_device_id';
const DEVICE_NAME_KEY = 'cadence_device_name';
const DEVICE_NAME_CUSTOM_KEY = 'cadence_device_name_custom';
const DEVICE_MODEL_KEY = 'cadence_device_model';
const DEVICE_PLATFORM_VER_KEY = 'cadence_device_platform_ver';

interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
}

interface NavigatorUADataLike {
  platform?: string;
  mobile?: boolean;
  brands?: Array<{ brand: string; version: string }>;
  getHighEntropyValues?: (hints: string[]) => Promise<{
    model?: string;
    platform?: string;
    platformVersion?: string;
  }>;
}

let cachedHighEntropyModel: string | null = loadStoredHint(DEVICE_MODEL_KEY);
let cachedHighEntropyPlatformVer: string | null = loadStoredHint(DEVICE_PLATFORM_VER_KEY);
let highEntropyPromise: Promise<boolean> | null = null;
let memoryFallbackDeviceId: string | null = null;

function loadStoredHint(key: string): string | null {
  try {
    const val = localStorage.getItem(key);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

function saveStoredHint(key: string, value: string | null): void {
  try {
    if (value && value.trim().length > 0) {
      localStorage.setItem(key, value.trim());
    }
  } catch {
    // Ignore storage errors
  }
}

function extractMajorVersion(ua: string, regex: RegExp): string {
  const match = ua.match(regex);
  return match?.[1] ? ` ${match[1]}` : '';
}

function isAndroidEnvironment(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: NavigatorUADataLike };
  const ua = navigator.userAgent || '';
  const uaPlatform = nav.userAgentData?.platform || '';
  const legacyPlatform = navigator.platform || '';

  if (/Android/i.test(ua) || /Android/i.test(uaPlatform)) return true;
  if (cachedHighEntropyPlatformVer || (cachedHighEntropyModel && !/Windows|Mac|iPhone|iPad|CrOS/i.test(uaPlatform + ua))) {
    return true;
  }
  if (nav.userAgentData?.mobile === true && !/iPhone|iPad|iPod|iOS|Windows/i.test(uaPlatform + ua)) {
    return true;
  }
  if (/Linux\s+(?:arm|aarch64)/i.test(legacyPlatform) && navigator.maxTouchPoints > 0) {
    return true;
  }
  return false;
}

function formatAndroidVersion(rawVersion: string | null | undefined): string | null {
  if (!rawVersion) return null;
  const trimmed = rawVersion.trim();
  const majorMatch = trimmed.match(/^(\d{1,2})(?:\.(\d+))?/);
  if (!majorMatch) return null;
  const major = Number(majorMatch[1]);
  if (!Number.isFinite(major) || major < 4 || major > 99) return null;
  return String(major);
}

export function detectAndroidModelFromUA(): string | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  if (!/Android/i.test(ua)) return null;

  // Match classic Android UA segment: (Linux; Android 13; SM-S918B Build/...) or (Linux; U; Android 14; Pixel 8)
  const match = ua.match(/Android\s+[\d.]+;\s*(?:[a-z]{2}(?:-[A-Z]{2})?;\s*)?([^;)]+)/i);
  if (!match?.[1]) return null;

  const candidate = match[1].replace(/\s+Build\/.*$/i, '').replace(/\s+wv$/i, '').trim();
  // Chrome User-Agent Reduction replaces real model with literal "K"
  if (
    !candidate ||
    candidate === 'K' ||
    /^(Mobile|Tablet|Android|wv|Linux|Unknown)$/i.test(candidate)
  ) {
    return null;
  }
  return sanitizeString(candidate, 40) || null;
}

export function detectPlatform(): string {
  if (typeof navigator === 'undefined') return 'Unknown OS';
  const nav = navigator as Navigator & { userAgentData?: NavigatorUADataLike };
  const ua = navigator.userAgent || '';
  const uaPlatform = nav.userAgentData?.platform || '';

  // Prioritize Android check before trusting userAgentData.platform (which can report "Linux" in Desktop site / WebView)
  if (isAndroidEnvironment()) {
    const heVer = formatAndroidVersion(cachedHighEntropyPlatformVer);
    if (heVer) {
      return `Android ${heVer}`;
    }
    // Only read OS version from UA when NOT using Chrome's reduced "Android 10; K" frozen string
    if (!/Android\s+10;\s*K\b/i.test(ua)) {
      const uaVerMatch = ua.match(/Android\s+(\d{1,2})(?:\.\d+)?/i);
      const uaVer = formatAndroidVersion(uaVerMatch?.[1]);
      if (uaVer) return `Android ${uaVer}`;
    }
    return 'Android';
  }

  if (/iPhone|iPad|iPod/i.test(ua) || /iPhone|iPad|iPod|iOS/i.test(uaPlatform)) return 'iOS';
  if (/Mac OS X|Macintosh|macOS|MacIntel/i.test(uaPlatform || ua)) return 'macOS';
  if (/Windows|Win32|Win64/i.test(uaPlatform || ua)) return 'Windows';

  if (uaPlatform) {
    const cleaned = sanitizeString(uaPlatform, BLUEPRINT_LIMITS.DEVICE_PLATFORM_MAX_LEN);
    if (cleaned) return cleaned;
  }

  if (/Linux/i.test(ua)) return 'Linux';
  return 'Unknown OS';
}

export function detectBrowser(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  const nav = navigator as Navigator & {
    userAgentData?: NavigatorUADataLike;
    brave?: { isBrave?: () => Promise<boolean> };
  };

  if (/SamsungBrowser\//i.test(ua)) {
    return `Samsung Internet${extractMajorVersion(ua, /SamsungBrowser\/(\d+)/i)}`;
  }
  if (/EdgA?\//i.test(ua)) {
    return `Edge${extractMajorVersion(ua, /EdgA?\/(\d+)/i)}`;
  }
  if (/EdgiOS\//i.test(ua)) {
    return `Edge${extractMajorVersion(ua, /EdgiOS\/(\d+)/i)}`;
  }
  if (/OPR\/|OPT\//i.test(ua)) {
    return `Opera${extractMajorVersion(ua, /(?:OPR|OPT)\/(\d+)/i)}`;
  }
  if (/DuckDuckGo\//i.test(ua)) {
    return `DuckDuckGo${extractMajorVersion(ua, /DuckDuckGo\/(\d+)/i)}`;
  }
  if (/Vivaldi\//i.test(ua)) {
    return `Vivaldi${extractMajorVersion(ua, /Vivaldi\/(\d+)/i)}`;
  }
  if (/MiuiBrowser\//i.test(ua)) {
    return `Mi Browser${extractMajorVersion(ua, /MiuiBrowser\/(\d+)/i)}`;
  }
  if (/HuaweiBrowser\//i.test(ua)) {
    return `Huawei Browser${extractMajorVersion(ua, /HuaweiBrowser\/(\d+)/i)}`;
  }
  if (/; wv\)/i.test(ua) || (/Android/i.test(ua) && /Version\/\d+\.\d+.*Chrome\//i.test(ua))) {
    return 'Android WebView';
  }
  if (/Firefox\/|FxiOS\//i.test(ua)) {
    return `Firefox${extractMajorVersion(ua, /(?:Firefox|FxiOS)\/(\d+)/i)}`;
  }
  if (nav.userAgentData?.brands?.some((b) => /Brave/i.test(b.brand))) {
    const braveVer = nav.userAgentData.brands.find((b) => /Brave/i.test(b.brand))?.version;
    return braveVer ? `Brave ${braveVer}` : 'Brave';
  }
  if (/Chrome\/|CriOS\//i.test(ua) && !/Chromium/i.test(ua)) {
    return `Chrome${extractMajorVersion(ua, /(?:Chrome|CriOS)\/(\d+)/i)}`;
  }
  if (/Safari\//i.test(ua) && !/Chrome|CriOS/i.test(ua)) {
    return `Safari${extractMajorVersion(ua, /Version\/(\d+(?:\.\d+)?)/i)}`;
  }
  return 'Web Browser';
}

function buildDefaultDeviceName(): string {
  const browserBase = detectBrowser().replace(/\s+\d+(?:\.\d+)?$/, '');
  const platform = detectPlatform();
  const model = cachedHighEntropyModel || detectAndroidModelFromUA();

  if (/Android/i.test(platform) && model) {
    return sanitizeDeviceName(`${model} (${browserBase})`);
  }
  return sanitizeDeviceName(`${browserBase} on ${platform}`);
}

export function hydrateHighEntropyDeviceInfo(): Promise<boolean> {
  if (highEntropyPromise) return highEntropyPromise;
  if (typeof navigator === 'undefined') {
    highEntropyPromise = Promise.resolve(false);
    return highEntropyPromise;
  }

  const nav = navigator as Navigator & { userAgentData?: NavigatorUADataLike };
  if (!nav.userAgentData?.getHighEntropyValues) {
    highEntropyPromise = Promise.resolve(false);
    return highEntropyPromise;
  }

  highEntropyPromise = (async () => {
    try {
      const hintsPromise = nav.userAgentData!.getHighEntropyValues!(['model', 'platform', 'platformVersion']);
      const timeoutPromise = new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), 1500);
      });
      const hints = await Promise.race([hintsPromise, timeoutPromise]);
      if (!hints) return false;

      let changed = false;
      const isAndroidHint = /Android/i.test(hints.platform || '') || isAndroidEnvironment();

      const cleanModel = hints.model ? sanitizeString(hints.model, 40) : '';
      if (isAndroidHint && cleanModel && cleanModel !== 'K' && cleanModel !== cachedHighEntropyModel) {
        cachedHighEntropyModel = cleanModel;
        saveStoredHint(DEVICE_MODEL_KEY, cleanModel);
        changed = true;
      }

      const cleanVer = formatAndroidVersion(hints.platformVersion);
      if (cleanVer && isAndroidHint && cleanVer !== cachedHighEntropyPlatformVer) {
        cachedHighEntropyPlatformVer = cleanVer;
        saveStoredHint(DEVICE_PLATFORM_VER_KEY, cleanVer);
        changed = true;
      }

      if (changed) {
        const isCustom = localStorage.getItem(DEVICE_NAME_CUSTOM_KEY) === 'true';
        if (!isCustom) {
          localStorage.setItem(DEVICE_NAME_KEY, buildDefaultDeviceName());
        }
      }
      return changed;
    } catch {
      return false;
    }
  })();

  return highEntropyPromise;
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && BLUEPRINT_LIMITS.ID_PATTERN.test(existing) && existing.length <= BLUEPRINT_LIMITS.ID_MAX_LEN) {
      memoryFallbackDeviceId = existing;
      return existing;
    }
    const generated =
      memoryFallbackDeviceId ??
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `dev_${crypto.randomUUID()}`
        : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
    memoryFallbackDeviceId = generated;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    if (!memoryFallbackDeviceId) {
      memoryFallbackDeviceId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `dev_${crypto.randomUUID()}`
          : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    return memoryFallbackDeviceId;
  }
}

export function getSavedDeviceName(): string {
  const fallback = buildDefaultDeviceName();
  try {
    const isCustom = localStorage.getItem(DEVICE_NAME_CUSTOM_KEY) === 'true';
    const saved = localStorage.getItem(DEVICE_NAME_KEY);
    if (saved && saved.trim().length > 0) {
      const cleanSaved = sanitizeDeviceName(saved);
      // Automatically repair previously misdetected auto-names on Android (e.g., "Chrome on Linux") unless user renamed it
      if (!isCustom && isAndroidEnvironment() && /(?:on\s+Linux|Unknown)/i.test(cleanSaved) && cleanSaved !== fallback) {
        localStorage.setItem(DEVICE_NAME_KEY, fallback);
        return fallback;
      }
      return cleanSaved;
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
    localStorage.setItem(DEVICE_NAME_CUSTOM_KEY, 'true');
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

  const width = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? Math.max(0, Math.round(window.innerWidth)) : 0;
  const height = typeof window !== 'undefined' && Number.isFinite(window.innerHeight) ? Math.max(0, Math.round(window.innerHeight)) : 0;
  const dpr = typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) ? Math.max(0.5, window.devicePixelRatio) : 1;

  const rawCores = typeof navigator.hardwareConcurrency === 'number' && Number.isFinite(navigator.hardwareConcurrency)
    ? Math.round(navigator.hardwareConcurrency)
    : 0;
  const rawMemory = typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
    ? nav.deviceMemory
    : 0;

  return {
    deviceId: getOrCreateDeviceId(),
    deviceName: getSavedDeviceName(),
    platform: sanitizeString(detectPlatform(), BLUEPRINT_LIMITS.DEVICE_PLATFORM_MAX_LEN) || 'Unknown OS',
    browser: sanitizeString(detectBrowser(), BLUEPRINT_LIMITS.DEVICE_BROWSER_MAX_LEN) || 'Web Browser',
    cpuCores: Math.min(1024, Math.max(0, rawCores)),
    memoryGB: Math.min(4096, Math.max(0, rawMemory)),
    online: navigator.onLine,
    jsHeapUsedBytes: perf.memory ? perf.memory.usedJSHeapSize : null,
    jsHeapLimitBytes: perf.memory ? perf.memory.jsHeapSizeLimit : null,
    viewport: width > 0 && height > 0 ? `${width}×${height}` : 'Unknown',
    pixelRatio: Number(dpr.toFixed(2)),
    timezone,
    connectionType: conn?.effectiveType ? conn.effectiveType.toUpperCase() : null,
    downlinkMbps: typeof conn?.downlink === 'number' && Number.isFinite(conn.downlink) ? Number(conn.downlink.toFixed(1)) : null,
    rttMs: typeof conn?.rtt === 'number' && Number.isFinite(conn.rtt) ? Math.round(conn.rtt) : null,
  };
}

const ANDROID_MODEL_OR_HINT_RE =
  /\b(?:Android|EdgA|SamsungBrowser|Samsung Internet|Galaxy\s*[SMZAF]|SM-[A-Z]\d+[A-Z0-9]*|Pixel(?:\s+\d+)?|OnePlus|Xiaomi|Redmi|POCO|Oppo|Vivo|Realme|Nothing Phone|Xperia)\b/i;

export function isAndroidDeviceMeta(platform: string, browser = '', deviceName = ''): boolean {
  const combined = `${platform} ${browser} ${deviceName}`;
  if (/Android/i.test(platform) || ANDROID_MODEL_OR_HINT_RE.test(combined)) {
    return true;
  }
  if (/Linux\s+(?:arm|aarch64)/i.test(platform) && !/Ubuntu|Debian|Fedora|Arch|Raspberry|CrOS/i.test(combined)) {
    return true;
  }
  return false;
}

export function normalizeDeviceRecord(data: Record<string, unknown>): {
  deviceName: string;
  platform: string;
  browser: string;
} {
  const rawName = String(data.deviceName || data.name || data.model || data.deviceModel || '').trim();
  const rawPlatform = String(data.platform || data.os || data.osName || '').trim();
  const rawOsVer = String(data.osVersion || data.androidVersion || '').trim();
  const rawBrowser = String(data.browser || data.client || data.appName || '').trim();
  const rawModel = String(data.model || data.deviceModel || '').trim();
  const rawDeviceType = String(data.deviceType || data.formFactor || '').trim();

  const isAndroid =
    isAndroidDeviceMeta(rawPlatform, rawBrowser, `${rawName} ${rawModel} ${rawDeviceType}`) ||
    /android/i.test(rawOsVer);

  let platform = rawPlatform || 'Unknown';
  if (isAndroid) {
    const verMatch = rawPlatform.match(/Android\s+(\d{1,2})/i) || rawOsVer.match(/^(\d{1,2})/);
    platform = verMatch?.[1] ? `Android ${verMatch[1]}` : 'Android';
  } else if (/^(?:ios|iphone|ipad|ipados)$/i.test(rawPlatform)) {
    platform = 'iOS';
  }

  let browser = rawBrowser;
  if (!browser) {
    browser = isAndroid ? 'Android App' : 'Browser';
  } else if (isAndroid && /^(?:browser|web browser)$/i.test(browser) && rawModel) {
    browser = 'Android App';
  }

  let deviceName = rawName;
  if (!deviceName || (isAndroid && /^(?:web browser|unknown)$/i.test(deviceName))) {
    if (rawModel) {
      deviceName = `${rawModel}${browser ? ` (${browser.replace(/\s+\d+(?:\.\d+)?$/, '')})` : ''}`;
    } else if (isAndroid) {
      deviceName = `${browser.replace(/\s+\d+(?:\.\d+)?$/, '')} on ${platform}`;
    } else {
      deviceName = 'Web Browser';
    }
  } else if (isAndroid && /^(?:Chrome|Edge|Firefox|Opera|Brave)\s+on\s+Linux$/i.test(deviceName)) {
    deviceName = deviceName.replace(/\son\s+Linux$/i, ` on ${platform}`);
  }

  return { deviceName, platform, browser };
}

export function isDeviceFunctional(device: DeviceSession): boolean {
  if (!device.id || !BLUEPRINT_LIMITS.ID_PATTERN.test(device.id) || device.id.length > BLUEPRINT_LIMITS.ID_MAX_LEN) {
    return false;
  }
  if (!device.ownerId || !BLUEPRINT_LIMITS.ID_PATTERN.test(device.ownerId) || device.ownerId.length > BLUEPRINT_LIMITS.ID_MAX_LEN) {
    return false;
  }
  const name = device.deviceName.trim();
  const platform = device.platform.trim();
  const browser = device.browser.trim();
  if (!name || name.length > BLUEPRINT_LIMITS.DEVICE_NAME_MAX_LEN) {
    return false;
  }
  if (!platform || /^Unknown$/i.test(platform) || platform.length > BLUEPRINT_LIMITS.DEVICE_PLATFORM_MAX_LEN) {
    return false;
  }
  if (!browser || browser.length > BLUEPRINT_LIMITS.DEVICE_BROWSER_MAX_LEN) {
    return false;
  }
  if (!Number.isFinite(device.cpuCores) || device.cpuCores < 0 || device.cpuCores > 1024) {
    return false;
  }
  if (!Number.isFinite(device.memoryGB) || device.memoryGB < 0 || device.memoryGB > 4096) {
    return false;
  }
  return true;
}

export function isDeviceActiveAndFunctional(
  device: DeviceSession,
  currentDeviceId: string,
  clientOnline: boolean,
  nowMs: number = Date.now(),
): boolean {
  if (!isDeviceFunctional(device)) {
    return false;
  }
  if (device.id === currentDeviceId) {
    return clientOnline;
  }
  if (!device.isOnline) {
    return false;
  }
  if (!device.lastActiveAt) {
    return false;
  }
  const ageMs = nowMs - device.lastActiveAt.getTime();
  return ageMs <= DEVICE_ACTIVE_WINDOW_MS;
}

export function sortActiveDevices(
  devices: DeviceSession[],
  currentDeviceId: string,
): DeviceSession[] {
  return [...devices].sort((a, b) => {
    const aCurrent = a.id === currentDeviceId;
    const bCurrent = b.id === currentDeviceId;
    if (aCurrent !== bCurrent) return aCurrent ? -1 : 1;
    const ta = a.lastActiveAt ? a.lastActiveAt.getTime() : 0;
    const tb = b.lastActiveAt ? b.lastActiveAt.getTime() : 0;
    return tb - ta;
  });
}

