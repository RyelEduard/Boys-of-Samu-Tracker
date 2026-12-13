import { Capacitor } from '@capacitor/core';

export type PermissionKey = 'camera' | 'location' | 'storage' | 'notifications';

export type PermissionStateValue = 'granted' | 'prompt' | 'denied' | 'unsupported';

export interface PermissionStatuses {
  camera: PermissionStateValue;
  location: PermissionStateValue;
  storage: PermissionStateValue;
  notifications: PermissionStateValue;
}

const PERMISSIONS_ONBOARDED_KEY = 'bos_permissions_onboarded_v1';

interface NativePermissionSnapshot {
  camera?: boolean;
  location?: boolean;
  storage?: boolean;
  notifications?: boolean;
}

export function isNativeCapacitorApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function hasCompletedPermissionsOnboarding(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(PERMISSIONS_ONBOARDED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPermissionsOnboardingDone(done = true): void {
  if (typeof window === 'undefined') return;
  try {
    if (done) {
      localStorage.setItem(PERMISSIONS_ONBOARDED_KEY, '1');
    } else {
      localStorage.removeItem(PERMISSIONS_ONBOARDED_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function readNativePermissionSnapshot(): NativePermissionSnapshot | null {
  if (
    typeof window === 'undefined' ||
    typeof window.BoysOfSamuNative?.getPermissionStatus !== 'function'
  ) {
    return null;
  }
  try {
    const raw = window.BoysOfSamuNative.getPermissionStatus();
    if (!raw) return null;
    return JSON.parse(raw) as NativePermissionSnapshot;
  } catch {
    return null;
  }
}

async function queryBrowserPermission(
  name: 'camera' | 'geolocation' | 'notifications'
): Promise<PermissionStateValue | null> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return null;
  }
  try {
    const res = await navigator.permissions.query({ name: name as PermissionName });
    if (res.state === 'granted' || res.state === 'denied' || res.state === 'prompt') {
      return res.state;
    }
    return 'prompt';
  } catch {
    return null;
  }
}

export async function getAllPermissionStatuses(): Promise<PermissionStatuses> {
  const nativeSnap = readNativePermissionSnapshot();

  let camera: PermissionStateValue = nativeSnap
    ? nativeSnap.camera
      ? 'granted'
      : 'prompt'
    : 'prompt';

  if (!nativeSnap) {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      camera = 'unsupported';
    } else {
      camera = (await queryBrowserPermission('camera')) ?? 'prompt';
    }
  }

  let location: PermissionStateValue = nativeSnap
    ? nativeSnap.location
      ? 'granted'
      : 'prompt'
    : 'prompt';

  if (!nativeSnap) {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      location = 'unsupported';
    } else {
      location = (await queryBrowserPermission('geolocation')) ?? 'prompt';
    }
  }

  let storage: PermissionStateValue = nativeSnap
    ? nativeSnap.storage
      ? 'granted'
      : 'prompt'
    : 'prompt';

  if (!nativeSnap) {
    if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      try {
        const persisted = await navigator.storage.persisted();
        storage = persisted ? 'granted' : 'prompt';
      } catch {
        storage = 'granted';
      }
    } else {
      storage = 'granted';
    }
  }

  let notifications: PermissionStateValue = nativeSnap
    ? nativeSnap.notifications
      ? 'granted'
      : 'prompt'
    : 'unsupported';

  if (!nativeSnap && typeof window !== 'undefined' && 'Notification' in window) {
    if (Notification.permission === 'granted') notifications = 'granted';
    else if (Notification.permission === 'denied') notifications = 'denied';
    else notifications = 'prompt';
  }

  return { camera, location, storage, notifications };
}

export function triggerNativePermissionRequests(): boolean {
  if (
    typeof window !== 'undefined' &&
    typeof window.BoysOfSamuNative?.requestAllPermissions === 'function'
  ) {
    window.BoysOfSamuNative.requestAllPermissions();
    return true;
  }
  return false;
}

export function openNativeAppSettings(): boolean {
  if (
    typeof window !== 'undefined' &&
    typeof window.BoysOfSamuNative?.openAppSettings === 'function'
  ) {
    window.BoysOfSamuNative.openAppSettings();
    return true;
  }
  return false;
}

export function openNativeStorageSettings(): boolean {
  if (
    typeof window !== 'undefined' &&
    typeof window.BoysOfSamuNative?.openStorageSettings === 'function'
  ) {
    window.BoysOfSamuNative.openStorageSettings();
    return true;
  }
  return openNativeAppSettings();
}

export async function requestCameraPermission(): Promise<PermissionStateValue> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unsupported';
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false,
    });
    stream.getTracks().forEach((track) => track.stop());
    return 'granted';
  } catch (err) {
    if (
      err instanceof DOMException &&
      (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
    ) {
      return 'denied';
    }
    return 'denied';
  }
}

export function requestLocationPermission(): Promise<PermissionStateValue> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve('unsupported');
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve('granted'),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve('denied');
        } else {
          // Timeout or position unavailable means permission itself was not denied
          resolve('granted');
        }
      },
      {
        enableHighAccuracy: false,
        timeout: 6000,
        maximumAge: 60000,
      }
    );
  });
}

export async function requestStoragePermission(): Promise<PermissionStateValue> {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      await navigator.storage.persist();
    } catch {
      // ignore if browser decides automatically
    }
  }
  const nativeSnap = readNativePermissionSnapshot();
  if (nativeSnap) {
    return nativeSnap.storage ? 'granted' : 'prompt';
  }
  return 'granted';
}

export async function requestNotificationsPermission(): Promise<PermissionStateValue> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    const nativeSnap = readNativePermissionSnapshot();
    if (nativeSnap) {
      return nativeSnap.notifications ? 'granted' : 'prompt';
    }
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const res = await Notification.requestPermission();
    return res === 'granted' ? 'granted' : res === 'denied' ? 'denied' : 'prompt';
  } catch {
    return 'prompt';
  }
}

export async function requestSinglePermission(
  key: PermissionKey
): Promise<PermissionStateValue> {
  const triggered = triggerNativePermissionRequests();
  if (triggered) {
    await new Promise((resolve) => window.setTimeout(resolve, 450));
  }
  if (key === 'camera') {
    return requestCameraPermission();
  }
  if (key === 'location') {
    return requestLocationPermission();
  }
  if (key === 'storage') {
    return requestStoragePermission();
  }
  return requestNotificationsPermission();
}

export async function requestAllStartupPermissions(): Promise<PermissionStatuses> {
  const triggeredNative = triggerNativePermissionRequests();
  if (triggeredNative) {
    // Allow Android native dialog queue to open and settle briefly before WebView requests
    await new Promise((resolve) => window.setTimeout(resolve, 650));
  }

  await requestCameraPermission();
  await requestLocationPermission();
  await requestStoragePermission();
  await requestNotificationsPermission();

  return getAllPermissionStatuses();
}
