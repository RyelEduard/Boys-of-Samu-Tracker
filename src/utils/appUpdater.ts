import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { CapacitorUpdater, type UpdaterEvent } from '@capgo/capacitor-updater';
import { registerSW } from 'virtual:pwa-register';

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'applying'
  | 'error';

export interface AppUpdaterState {
  platform: 'android' | 'ios' | 'web';
  isNative: boolean;
  currentVersion: string;
  activeBundleId: string;
  githubRepo: string;
  status: AppUpdateStatus;
  availableVersion?: string;
  downloadUrl?: string;
  checksum?: string;
  releaseUrl?: string;
  releaseNotes?: string;
  downloadPercent: number;
  lastCheckedAt?: string;
  errorMessage?: string;
  dismissedVersion?: string;
}

const OTA_REPO_STORAGE_KEY = 'passcheck_ota_github_repo_v1';
const AUTO_CHECK_COOLDOWN_MS = 5 * 60 * 1000;

const BUILD_APP_VERSION =
  (import.meta.env.VITE_APP_VERSION as string | undefined)?.trim() || '1.0.0';
const BUILD_GITHUB_REPO =
  (import.meta.env.VITE_GITHUB_REPO as string | undefined)?.trim() || '';

export function normalizeGithubRepo(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(
    /^https?:\/\/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+?)(?:\.git|\/.*)?$/i
  );
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }
  const slugMatch = trimmed.match(/^([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)$/);
  return slugMatch?.[1] ?? '';
}

function readStoredGithubRepo(): string {
  try {
    const saved = localStorage.getItem(OTA_REPO_STORAGE_KEY);
    if (saved) {
      const normalized = normalizeGithubRepo(saved);
      if (normalized) return normalized;
    }
  } catch {
    // ignore storage errors
  }
  return normalizeGithubRepo(BUILD_GITHUB_REPO);
}

export function compareSemver(a: string, b: string): number {
  const cleanA = a.trim().replace(/^v/i, '').split(/[-+]/)[0] || '0';
  const cleanB = b.trim().replace(/^v/i, '').split(/[-+]/)[0] || '0';
  const partsA = cleanA.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const partsB = cleanB.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(partsA.length, partsB.length, 3);
  for (let i = 0; i < len; i++) {
    const va = partsA[i] ?? 0;
    const vb = partsB[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

const nativePlatform = Capacitor.isNativePlatform();
const rawPlatform = Capacitor.getPlatform();
const detectedPlatform: 'android' | 'ios' | 'web' =
  rawPlatform === 'android' || rawPlatform === 'ios' ? rawPlatform : 'web';

let state: AppUpdaterState = {
  platform: detectedPlatform,
  isNative: nativePlatform,
  currentVersion: BUILD_APP_VERSION,
  activeBundleId: nativePlatform ? 'builtin' : 'pwa',
  githubRepo: typeof window !== 'undefined' ? readStoredGithubRepo() : '',
  status: 'idle',
  downloadPercent: 0,
};

const listeners = new Set<() => void>();
let initialized = false;
let lastAutoCheckMs = 0;
let swRegistration: ServiceWorkerRegistration | undefined;
let updateSWFn: ((reloadPage?: boolean) => Promise<void>) | undefined;
let activeUpdaterListener: PluginListenerHandle | null = null;

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function setState(patch: Partial<AppUpdaterState>) {
  state = { ...state, ...patch };
  emit();
}

export function getAppUpdaterSnapshot(): AppUpdaterState {
  return state;
}

export function subscribeAppUpdater(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setOtaGithubRepo(repoInput: string): string {
  const normalized = normalizeGithubRepo(repoInput);
  try {
    if (normalized) {
      localStorage.setItem(OTA_REPO_STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(OTA_REPO_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  setState({
    githubRepo: normalized || normalizeGithubRepo(BUILD_GITHUB_REPO),
    errorMessage: undefined,
    status: state.status === 'error' ? 'idle' : state.status,
  });
  return state.githubRepo;
}

export function dismissAvailableUpdate(): void {
  setState({
    dismissedVersion: state.availableVersion || 'pwa-refresh',
  });
}

async function syncNativeBundleInfo() {
  if (!nativePlatform) return;
  try {
    const info = await CapacitorUpdater.current();
    const bundleVersion = info.bundle?.version;
    const resolvedVersion =
      bundleVersion &&
      bundleVersion !== 'builtin' &&
      compareSemver(bundleVersion, BUILD_APP_VERSION) >= 0
        ? bundleVersion
        : BUILD_APP_VERSION;

    setState({
      currentVersion: resolvedVersion,
      activeBundleId: info.bundle?.id || 'builtin',
    });
  } catch {
    // keep build version fallback
  }
}

export function initAppUpdater(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (nativePlatform) {
    // Must be called immediately on startup so CapacitorUpdater does not roll back a newly applied OTA bundle.
    void CapacitorUpdater.notifyAppReady().catch(() => {
      // ignore if called outside native bridge
    });
    void syncNativeBundleInfo();
  } else {
    updateSWFn = registerSW({
      immediate: true,
      onNeedRefresh() {
        setState({
          status: 'available',
          availableVersion: 'Latest Web Update',
          dismissedVersion: undefined,
          errorMessage: undefined,
        });
      },
      onRegisteredSW(_swUrl, registration) {
        swRegistration = registration;
      },
    });
  }

  const runSilentAutoCheck = () => {
    if (!navigator.onLine) return;
    if (state.status === 'downloading' || state.status === 'applying') return;
    const now = Date.now();
    if (now - lastAutoCheckMs < AUTO_CHECK_COOLDOWN_MS) return;
    lastAutoCheckMs = now;
    void checkForAppUpdate(false);
  };

  window.setTimeout(runSilentAutoCheck, 2500);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      runSilentAutoCheck();
    }
  });
}

interface GitHubReleaseAsset {
  name?: string;
  digest?: string;
  browser_download_url?: string;
}

interface GitHubReleasePayload {
  tag_name?: string;
  body?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

function extractSha256Hex(raw?: string): string | undefined {
  if (!raw) return undefined;
  const match = raw.trim().match(/(?:^|sha-?256[:\s`]+)([a-f0-9]{64})\b/i);
  if (match?.[1]) return match[1].toLowerCase();
  const plain = raw.trim().match(/^([a-f0-9]{64})$/i);
  return plain?.[1]?.toLowerCase();
}

async function resolveReleaseBundleChecksum(
  release: GitHubReleasePayload,
  bundleAsset: GitHubReleaseAsset
): Promise<string | undefined> {
  const fromDigest = extractSha256Hex(bundleAsset.digest);
  if (fromDigest) return fromDigest;

  const fromNotes = extractSha256Hex(release.body);
  if (fromNotes) return fromNotes;

  const shaAsset = release.assets?.find(
    (asset) =>
      asset.name === 'dist.zip.sha256' &&
      typeof asset.browser_download_url === 'string'
  );
  if (shaAsset?.browser_download_url) {
    try {
      const res = await fetch(shaAsset.browser_download_url, { cache: 'no-store' });
      if (res.ok) {
        const text = await res.text();
        const parsed = extractSha256Hex(text);
        if (parsed) return parsed;
      }
    } catch {
      // ignore fallback checksum fetch errors
    }
  }

  return undefined;
}

export async function checkForAppUpdate(manual = true): Promise<void> {
  if (state.status === 'checking' || state.status === 'downloading' || state.status === 'applying') {
    return;
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    if (manual) {
      setState({
        status: 'error',
        errorMessage: 'You are offline. Connect to the internet to check for updates.',
      });
    }
    return;
  }

  setState({
    status: 'checking',
    errorMessage: undefined,
  });

  if (!nativePlatform) {
    try {
      if (!swRegistration && 'serviceWorker' in navigator) {
        swRegistration = await navigator.serviceWorker.getRegistration();
      }
      if (swRegistration) {
        await swRegistration.update();
        if (swRegistration.waiting) {
          setState({
            status: 'available',
            availableVersion: 'Latest Web Update',
            dismissedVersion: undefined,
            lastCheckedAt: new Date().toISOString(),
          });
          return;
        }
      }
      setState({
        status: manual ? 'up-to-date' : 'idle',
        lastCheckedAt: new Date().toISOString(),
      });
    } catch (err) {
      setState({
        status: manual ? 'error' : 'idle',
        errorMessage:
          manual && err instanceof Error
            ? err.message
            : 'Unable to check for web updates.',
        lastCheckedAt: new Date().toISOString(),
      });
    }
    return;
  }

  const repo = state.githubRepo;
  if (!repo) {
    setState({
      status: manual ? 'error' : 'idle',
      errorMessage: manual
        ? 'Enter your GitHub repository (owner/repo) below to check for APK in-app updates.'
        : undefined,
      lastCheckedAt: new Date().toISOString(),
    });
    return;
  }

  try {
    const response = await fetch(
      `https://api.github.com/repos/${repo}/releases/latest`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
        },
        cache: 'no-store',
      }
    );

    if (response.status === 404) {
      setState({
        status: manual ? 'up-to-date' : 'idle',
        errorMessage: manual
          ? 'No published GitHub OTA releases found yet (or repository is private).'
          : undefined,
        lastCheckedAt: new Date().toISOString(),
      });
      return;
    }

    if (!response.ok) {
      throw new Error(`Update check returned HTTP ${response.status}`);
    }

    const release = (await response.json()) as GitHubReleasePayload;
    const rawTag = (release.tag_name || '').trim();
    const latestVersion = rawTag.replace(/^v/i, '');
    const bundleAsset = release.assets?.find(
      (asset) =>
        asset.name === 'dist.zip' &&
        typeof asset.browser_download_url === 'string'
    );

    if (!latestVersion || !bundleAsset?.browser_download_url) {
      setState({
        status: manual ? 'up-to-date' : 'idle',
        lastCheckedAt: new Date().toISOString(),
      });
      return;
    }

    await syncNativeBundleInfo();
    const isNewer = compareSemver(latestVersion, state.currentVersion) > 0;

    if (isNewer) {
      const checksum = await resolveReleaseBundleChecksum(release, bundleAsset);
      setState({
        status: 'available',
        availableVersion: latestVersion,
        downloadUrl: bundleAsset.browser_download_url,
        checksum,
        releaseUrl: release.html_url,
        releaseNotes: release.body?.trim() || undefined,
        dismissedVersion: undefined,
        lastCheckedAt: new Date().toISOString(),
      });
    } else {
      setState({
        status: manual ? 'up-to-date' : 'idle',
        availableVersion: undefined,
        downloadUrl: undefined,
        checksum: undefined,
        lastCheckedAt: new Date().toISOString(),
      });
    }
  } catch (err) {
    setState({
      status: manual ? 'error' : 'idle',
      errorMessage:
        manual
          ? err instanceof Error
            ? err.message
            : 'Failed to reach GitHub Releases.'
          : undefined,
      lastCheckedAt: new Date().toISOString(),
    });
  }
}

export async function installAppUpdate(): Promise<void> {
  if (!nativePlatform) {
    setState({ status: 'applying', errorMessage: undefined });
    try {
      if (updateSWFn) {
        await updateSWFn(true);
      } else {
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
    return;
  }

  if (!state.downloadUrl || !state.availableVersion) {
    await checkForAppUpdate(true);
    return;
  }

  setState({
    status: 'downloading',
    downloadPercent: 0,
    errorMessage: undefined,
  });

  if (activeUpdaterListener) {
    await activeUpdaterListener.remove().catch(() => {});
    activeUpdaterListener = null;
  }

  try {
    activeUpdaterListener = await CapacitorUpdater.addListener(
      'updaterEvent',
      (event: UpdaterEvent) => {
        if (event.type === 'download') {
          setState({ downloadPercent: Math.round(event.data.percent) });
        } else if (event.type === 'downloadFailed') {
          setState({
            status: 'error',
            errorMessage: 'Bundle download failed. Please check your connection and try again.',
          });
        }
      }
    );

    if (!state.checksum) {
      await checkForAppUpdate(true);
    }

    if (!state.downloadUrl || !state.availableVersion || !state.checksum) {
      throw new Error(
        'Missing SHA-256 verification checksum for this release. Install the APK directly from GitHub Releases.'
      );
    }

    const bundle = await CapacitorUpdater.download({
      url: state.downloadUrl,
      version: state.availableVersion,
      checksum: state.checksum,
    });

    setState({ status: 'applying', downloadPercent: 100 });
    await CapacitorUpdater.set({ id: bundle.id });
  } catch (err) {
    setState({
      status: 'error',
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Could not download or apply the in-app update.',
    });
  } finally {
    if (activeUpdaterListener) {
      await activeUpdaterListener.remove().catch(() => {});
      activeUpdaterListener = null;
    }
  }
}

export async function revertToBuiltinBundle(): Promise<void> {
  if (!nativePlatform) return;
  setState({ status: 'applying', errorMessage: undefined });
  try {
    await CapacitorUpdater.reset({ toLastSuccessful: false });
  } catch (err) {
    setState({
      status: 'error',
      errorMessage:
        err instanceof Error ? err.message : 'Unable to revert to built-in bundle.',
    });
  }
}
