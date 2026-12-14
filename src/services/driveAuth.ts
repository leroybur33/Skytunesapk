import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { DriveFolderItem } from '../types/skytunes';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
// Required scopes for Google Picker + uploading extracted tracks to Drive folders
provider.addScope('https://www.googleapis.com/auth/drive.file');
provider.addScope('https://www.googleapis.com/auth/drive.metadata.readonly');

let isSigningIn = false;
// Keep OAuth access token strictly in memory (never in localStorage or sessionStorage).
let cachedAccessToken: string | null = null;

export function initDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthCleared?: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user && cachedAccessToken) {
      onAuthSuccess?.(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onAuthCleared?.();
    }
  });
}

export async function signInWithGoogleDrive(): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive access token.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogleDrive(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

export async function listUserDriveFolders(accessToken: string): Promise<DriveFolderItem[]> {
  const query = encodeURIComponent(
    "mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  );
  const folders: DriveFolderItem[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 20; page++) {
    const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${query}&fields=nextPageToken,files(id,name)&orderBy=modifiedTime desc&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true${tokenParam}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to list Drive folders (${res.status})`);
    }
    const data = (await res.json()) as {
      files?: DriveFolderItem[];
      nextPageToken?: string;
    };
    if (data.files && data.files.length > 0) {
      folders.push(...data.files);
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  return folders;
}

export interface DriveAudioFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
}

export async function listAudioFilesInDriveFolder(
  accessToken: string,
  folderId: string
): Promise<DriveAudioFileMeta[]> {
  const safeId = folderId.replace(/[^a-zA-Z0-9_-]/g, '');
  const query = encodeURIComponent(
    `'${safeId}' in parents and trashed = false and (mimeType contains 'audio/' or name contains '.mp3' or name contains '.m4a' or name contains '.wav' or name contains '.flac' or name contains '.ogg' or name contains '.opus' or name contains '.aac')`
  );

  const allFiles: DriveAudioFileMeta[] = [];
  const seenIds = new Set<string>();
  let pageToken: string | undefined;

  for (let page = 0; page < 50; page++) {
    const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${query}&fields=nextPageToken,files(id,name,mimeType,size)&orderBy=name&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${tokenParam}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to list folder audio files (${res.status})`);
    }
    const data = (await res.json()) as {
      files?: DriveAudioFileMeta[];
      nextPageToken?: string;
    };
    for (const file of data.files ?? []) {
      if (!file?.id || seenIds.has(file.id)) continue;
      seenIds.add(file.id);
      allFiles.push(file);
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  return allFiles;
}

export async function createUserDriveFolder(
  accessToken: string,
  folderName: string
): Promise<DriveFolderItem> {
  const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName.trim() || 'Skytunes Downloads',
      mimeType: 'application/vnd.google-apps.folder',
      appProperties: { skytunesApp: 'true' },
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to create Drive folder (${res.status})`);
  }
  return (await res.json()) as DriveFolderItem;
}

export async function uploadAudioUrlToGoogleDrive(options: {
  sourceUrl: string;
  fileName: string;
  mimeType?: string;
  accessToken: string;
  targetFolderId?: string;
  targetFolderName?: string;
}): Promise<{ id: string; name: string; webViewLink: string }> {
  const fileRes = await fetch(options.sourceUrl);
  if (!fileRes.ok) {
    throw new Error(`Could not read converted audio (${fileRes.status})`);
  }
  const blob = await fileRes.blob();
  const mimeType = options.mimeType || blob.type || 'audio/mp4';

  const doUpload = async (parentId?: string) => {
    const metadata: { name: string; parents?: string[] } = { name: options.fileName };
    if (parentId) {
      metadata.parents = [parentId];
    }
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', blob, options.fileName);
    return fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${options.accessToken}` },
        body: form,
      }
    );
  };

  let res = await doUpload(options.targetFolderId || undefined);
  if (!res.ok && options.targetFolderId && (res.status === 403 || res.status === 404)) {
    const fallbackFolder = await createUserDriveFolder(
      options.accessToken,
      options.targetFolderName || 'Skytunes Downloads'
    ).catch(() => null);
    if (fallbackFolder?.id) {
      res = await doUpload(fallbackFolder.id);
    }
    if (!res.ok && (res.status === 403 || res.status === 404)) {
      res = await doUpload(undefined);
    }
  }

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Google Drive upload failed (${res.status}): ${txt.slice(0, 160)}`);
  }

  const data = (await res.json()) as { id: string; name: string; webViewLink?: string };
  return {
    id: data.id,
    name: data.name || options.fileName,
    webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
  };
}
