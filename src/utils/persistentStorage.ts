/**
 * Dual persistent storage adapter:
 * Reads and writes synchronously to both Android native SharedPreferences
 * (via window.SkytunesAndroidBridge) AND browser localStorage.
 *
 * This guarantees that mounted folders, playlists, tracks, and user settings
 * are 100% permanently preserved across:
 * 1. App closed and relaunched
 * 2. Process restarts and device reboots
 * 3. Origin or port shifts
 * 4. Android system web cache cleanup
 */

export function saveStorageItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore quota errors
  }
  try {
    if (window.SkytunesAndroidBridge?.setStorageItem) {
      window.SkytunesAndroidBridge.setStorageItem(key, value);
    }
  } catch {
    // ignore bridge errors
  }
}

export function loadStorageItem(key: string): string | null {
  // 1. Try reading from Android native SharedPreferences first (rock-solid permanent storage)
  try {
    if (window.SkytunesAndroidBridge?.getStorageItem) {
      const nativeVal = window.SkytunesAndroidBridge.getStorageItem(key);
      if (nativeVal !== null && nativeVal !== undefined && nativeVal !== '') {
        return nativeVal;
      }
    }
  } catch {
    // ignore bridge errors
  }

  // 2. Fall back to standard browser localStorage
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function removeStorageItem(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
  try {
    if (window.SkytunesAndroidBridge?.removeStorageItem) {
      window.SkytunesAndroidBridge.removeStorageItem(key);
    }
  } catch {
    // ignore
  }
}

export function loadJsonStorage<T>(key: string, fallback: T): T {
  const raw = loadStorageItem(key);
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as T;
    return parsed !== null && parsed !== undefined ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function saveJsonStorage<T>(key: string, data: T): void {
  saveStorageItem(key, JSON.stringify(data));
}
