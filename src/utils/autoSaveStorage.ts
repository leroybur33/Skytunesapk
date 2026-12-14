// Persistent Auto-Save Folder Storage Helper (Android SAF + Web File System Access API via IndexedDB)

const FS_DB_NAME = 'skytunes-fs-handles';
const FS_STORE_NAME = 'handles';
const AUTO_SAVE_KEY = 'autoSaveDirHandle';

export interface AutoSaveDestinationInfo {
  mode: 'android-saf' | 'android-downloads' | 'web-custom-folder' | 'web-downloads';
  isCustom: boolean;
  label: string;
  canPickFolder: boolean;
}

interface AndroidAutoSaveBridge {
  pickAutoSaveFolder?: () => void;
  getAutoSaveFolder?: () => string;
  clearAutoSaveFolder?: () => void;
  canNativeShare?: () => boolean;
  pickLocalAudioFolder?: () => void;
}

function getAndroidBridge(): AndroidAutoSaveBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { SkytunesAndroidBridge?: AndroidAutoSaveBridge })
    .SkytunesAndroidBridge;
}

export function isWebDirectoryPickerSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

export function parseAndroidAutoSaveFolderJson(raw: string | null | undefined): {
  isCustom: boolean;
  label: string;
  treeUri: string;
} {
  if (!raw) {
    return { isCustom: false, label: 'Downloads/Skytunes', treeUri: '' };
  }
  try {
    const parsed = JSON.parse(raw) as {
      isCustom?: boolean;
      label?: string;
      treeUri?: string;
    };
    const treeUri = typeof parsed.treeUri === 'string' ? parsed.treeUri.trim() : '';
    const isCustom = Boolean(parsed.isCustom && treeUri);
    const label =
      typeof parsed.label === 'string' && parsed.label.trim()
        ? parsed.label.trim()
        : isCustom
          ? 'Custom Android Folder'
          : 'Downloads/Skytunes';
    return { isCustom, label, treeUri };
  } catch {
    return { isCustom: false, label: 'Downloads/Skytunes', treeUri: '' };
  }
}

export function resolveAutoSaveDestinationInfo(params: {
  isAndroidNative: boolean;
  androidFolderRaw?: string | null;
  webCustomFolderName?: string | null;
  webPickerSupported?: boolean;
}): AutoSaveDestinationInfo {
  const {
    isAndroidNative,
    androidFolderRaw,
    webCustomFolderName,
    webPickerSupported = false,
  } = params;

  if (isAndroidNative) {
    const androidInfo = parseAndroidAutoSaveFolderJson(androidFolderRaw);
    return {
      mode: androidInfo.isCustom ? 'android-saf' : 'android-downloads',
      isCustom: androidInfo.isCustom,
      label: androidInfo.isCustom ? androidInfo.label : 'Downloads/Skytunes',
      canPickFolder: true,
    };
  }

  const trimmedWebName = (webCustomFolderName || '').trim();
  if (trimmedWebName) {
    return {
      mode: 'web-custom-folder',
      isCustom: true,
      label: trimmedWebName,
      canPickFolder: webPickerSupported,
    };
  }

  return {
    mode: 'web-downloads',
    isCustom: false,
    label: 'Browser Downloads Folder',
    canPickFolder: webPickerSupported,
  };
}

function openHandlesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(FS_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FS_STORE_NAME)) {
        db.createObjectStore(FS_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB error'));
  });
}

export async function getSavedWebDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  if (!isWebDirectoryPickerSupported()) return null;
  try {
    const db = await openHandlesDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(FS_STORE_NAME, 'readonly');
      const req = tx.objectStore(FS_STORE_NAME).get(AUTO_SAVE_KEY);
      req.onsuccess = () => {
        resolve((req.result as FileSystemDirectoryHandle | undefined) || null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveWebDirectoryHandle(
  handle: FileSystemDirectoryHandle | null
): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openHandlesDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(FS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(FS_STORE_NAME);
      if (handle) {
        store.put(handle, AUTO_SAVE_KEY);
      } else {
        store.delete(AUTO_SAVE_KEY);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore storage errors
  }
}

export async function pickWebAutoSaveDirectory(): Promise<{
  ok: boolean;
  folderName?: string;
  cancelled?: boolean;
  error?: string;
}> {
  if (!isWebDirectoryPickerSupported()) {
    return {
      ok: false,
      error:
        'Custom folder picking requires a desktop/Android Chromium browser outside a restricted iframe preview (open in Chrome tab or install the APK).',
    };
  }
  try {
    const picker = (
      window as unknown as {
        showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker;
    const handle = await picker({ mode: 'readwrite' });
    const permHandle = handle as FileSystemDirectoryHandle & {
      queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
      requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
    };
    if (typeof permHandle.queryPermission === 'function') {
      let status = await permHandle.queryPermission({ mode: 'readwrite' });
      if (status !== 'granted' && typeof permHandle.requestPermission === 'function') {
        status = await permHandle.requestPermission({ mode: 'readwrite' });
      }
      if (status !== 'granted') {
        return { ok: false, error: 'Write permission was denied for that folder.' };
      }
    }
    await saveWebDirectoryHandle(handle);
    return { ok: true, folderName: handle.name || 'Custom Music Folder' };
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, cancelled: true };
    }
    return {
      ok: false,
      error:
        err instanceof DOMException && err.name === 'SecurityError'
          ? 'Browser preview frame blocks folder access — open in a standalone tab or Chrome on Android to select a custom folder.'
          : err instanceof Error
            ? err.message
            : 'Could not select folder.',
    };
  }
}

export async function clearWebAutoSaveDirectory(): Promise<void> {
  await saveWebDirectoryHandle(null);
}

export async function readCurrentAutoSaveInfo(): Promise<AutoSaveDestinationInfo> {
  const bridge = getAndroidBridge();
  const isAndroidNative = Boolean(
    bridge?.getAutoSaveFolder || bridge?.canNativeShare?.() || bridge?.pickLocalAudioFolder
  );
  if (isAndroidNative) {
    let raw: string | null = null;
    try {
      raw = bridge?.getAutoSaveFolder?.() || null;
    } catch {
      raw = null;
    }
    return resolveAutoSaveDestinationInfo({
      isAndroidNative: true,
      androidFolderRaw: raw,
    });
  }

  const handle = await getSavedWebDirectoryHandle();
  return resolveAutoSaveDestinationInfo({
    isAndroidNative: false,
    webCustomFolderName: handle?.name || null,
    webPickerSupported: isWebDirectoryPickerSupported(),
  });
}

export async function writeUrlToWebCustomDirectory(
  downloadReadyUrl: string,
  fileName: string
): Promise<{ saved: boolean; folderName?: string }> {
  const handle = await getSavedWebDirectoryHandle();
  if (!handle) return { saved: false };

  try {
    const permHandle = handle as FileSystemDirectoryHandle & {
      queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
      requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
    };
    if (typeof permHandle.queryPermission === 'function') {
      let state = await permHandle.queryPermission({ mode: 'readwrite' });
      if (state !== 'granted' && typeof permHandle.requestPermission === 'function') {
        state = await permHandle.requestPermission({ mode: 'readwrite' });
      }
      if (state !== 'granted') return { saved: false };
    }

    const res = await fetch(downloadReadyUrl, { cache: 'no-store' });
    if (!res.ok) return { saved: false };
    const safeName = fileName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'skytunes-track.mp3';
    const fileHandle = await handle.getFileHandle(safeName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      if (res.body && typeof res.body.pipeTo === 'function') {
        await res.body.pipeTo(writable);
      } else {
        const buf = await res.arrayBuffer();
        await writable.write(buf);
        await writable.close();
      }
    } catch (writeErr) {
      try {
        await writable.abort();
      } catch {
        // ignore abort error
      }
      throw writeErr;
    }
    return { saved: true, folderName: handle.name };
  } catch {
    return { saved: false };
  }
}
