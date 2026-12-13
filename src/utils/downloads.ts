declare global {
  interface Window {
    BoysOfSamuNative?: {
      requestAllPermissions?: () => void;
      getPermissionStatus?: () => string;
      openAppSettings?: () => void;
      openStorageSettings?: () => void;
      saveBase64File?: (base64Data: string, mimeType: string, filename: string) => boolean;
    };
  }
}

export function isNativeAndroidBridgeAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.BoysOfSamuNative?.saveBase64File === 'function'
  );
}

function triggerBrowserDownload(href: string, filename: string, revokeAfter = false): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (revokeAfter) {
    setTimeout(() => URL.revokeObjectURL(href), 1500);
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read blob'));
    reader.readAsDataURL(blob);
  });
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  if (
    typeof window !== 'undefined' &&
    typeof window.BoysOfSamuNative?.saveBase64File === 'function'
  ) {
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
      const [, mimeType, base64Data] = match;
      const saved = window.BoysOfSamuNative.saveBase64File(base64Data, mimeType, filename);
      if (saved) return;
    }
  }
  triggerBrowserDownload(dataUrl, filename, false);
}

export async function downloadBlob(blob: Blob, filename: string): Promise<void> {
  if (
    typeof window !== 'undefined' &&
    typeof window.BoysOfSamuNative?.saveBase64File === 'function'
  ) {
    try {
      const base64Data = await blobToBase64(blob);
      const saved = window.BoysOfSamuNative.saveBase64File(
        base64Data,
        blob.type || 'application/octet-stream',
        filename
      );
      if (saved) return;
    } catch {
      // Fallback to browser link download below
    }
  }
  const url = URL.createObjectURL(blob);
  triggerBrowserDownload(url, filename, true);
}
