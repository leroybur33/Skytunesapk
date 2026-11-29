export interface PickedDriveItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
}

interface GapiWindow extends Window {
  gapi?: {
    load: (api: string, callback: () => void) => void;
  };
  google?: {
    picker: {
      PickerBuilder: new () => {
        addView: (view: unknown) => unknown;
        enableFeature: (feature: unknown) => unknown;
        setOAuthToken: (token: string) => unknown;
        setCallback: (cb: (data: PickerResponse) => void) => unknown;
        setOrigin: (origin: string) => unknown;
        setTitle: (title: string) => unknown;
        build: () => { setVisible: (visible: boolean) => void };
      };
      DocsView: new (viewId: unknown) => {
        setIncludeFolders: (include: boolean) => unknown;
        setSelectFolderEnabled: (enabled: boolean) => unknown;
        setMimeTypes: (mimeTypes: string) => unknown;
      };
      ViewId: {
        DOCS: unknown;
        FOLDERS: unknown;
      };
      Feature: {
        MULTISELECT_ENABLED: unknown;
      };
      Action: {
        PICKED: string;
        CANCEL: string;
      };
    };
  };
}

interface PickerResponse {
  action: string;
  docs?: Array<{
    id: string;
    name: string;
    mimeType: string;
    sizeBytes?: number;
  }>;
}

function loadGapiScript(): Promise<void> {
  const win = window as GapiWindow;
  if (win.gapi) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://apis.google.com/js/api.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Failed to load Google API script.')),
        { once: true }
      );
      // Poll briefly in case script already loaded before listener attached
      const timer = window.setInterval(() => {
        if ((window as GapiWindow).gapi) {
          window.clearInterval(timer);
          resolve();
        }
      }, 80);
      window.setTimeout(() => window.clearInterval(timer), 8000);
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google API script.'));
    document.head.appendChild(script);
  });
}

async function ensurePickerLoaded(): Promise<NonNullable<GapiWindow['google']>['picker']> {
  await loadGapiScript();
  const win = window as GapiWindow;
  if (win.google?.picker) {
    return win.google.picker;
  }

  await new Promise<void>((resolve, reject) => {
    if (!win.gapi) {
      reject(new Error('Google API client is unavailable.'));
      return;
    }
    win.gapi.load('picker', () => {
      if (win.google?.picker) {
        resolve();
      } else {
        reject(new Error('Google Picker library failed to initialize.'));
      }
    });
  });

  return (window as GapiWindow).google!.picker;
}

function resolvePickerOrigin(): string {
  if (window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0) {
    return window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1];
  }
  return window.location.origin;
}

/**
 * Opens Google Picker without a developer key (per Google Workspace Picker guidance).
 */
export async function openGooglePicker(options: {
  accessToken: string;
  mode: 'folders' | 'audio';
}): Promise<PickedDriveItem[]> {
  const pickerApi = await ensurePickerLoaded();
  const pickerOrigin = resolvePickerOrigin();

  return new Promise<PickedDriveItem[]>((resolve) => {
    const builder = new pickerApi.PickerBuilder();

    if (options.mode === 'folders') {
      const folderView = new pickerApi.DocsView(pickerApi.ViewId.FOLDERS);
      folderView.setIncludeFolders(true);
      folderView.setSelectFolderEnabled(true);
      builder.addView(folderView);
      builder.setTitle('Select Destination Google Drive Folder');
    } else {
      const audioView = new pickerApi.DocsView(pickerApi.ViewId.DOCS);
      audioView.setIncludeFolders(true);
      audioView.setSelectFolderEnabled(true);
      audioView.setMimeTypes(
        'audio/mpeg,audio/mp3,audio/mp4,audio/x-m4a,audio/wav,audio/flac,audio/ogg,audio/aac,application/vnd.google-apps.folder'
      );
      builder.addView(audioView);
      builder.enableFeature(pickerApi.Feature.MULTISELECT_ENABLED);
      builder.setTitle('Pick Audio Files or Folders from Google Drive');
    }

    builder.setOAuthToken(options.accessToken);
    builder.setOrigin(pickerOrigin);
    builder.setCallback((data: PickerResponse) => {
      if (data.action === pickerApi.Action.PICKED && data.docs) {
        resolve(
          data.docs.map((doc) => ({
            id: doc.id,
            name: doc.name,
            mimeType: doc.mimeType,
            sizeBytes: doc.sizeBytes,
          }))
        );
      } else if (data.action === pickerApi.Action.CANCEL) {
        resolve([]);
      }
    });

    const picker = builder.build();
    picker.setVisible(true);
  });
}
