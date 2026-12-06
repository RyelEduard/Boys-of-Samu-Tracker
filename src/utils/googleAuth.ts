import {
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth } from './firebase';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
];

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));
provider.setCustomParameters({ prompt: 'consent' });

let isSigningIn = false;
let cachedAccessToken: string | null = null;

interface GisTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }) => GisTokenClient;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

function getFirebaseErrorCode(err: unknown): string {
  if (
    err &&
    typeof err === 'object' &&
    'code' in err &&
    typeof (err as { code: unknown }).code === 'string'
  ) {
    return (err as { code: string }).code;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const match = /\((auth\/[a-z0-9-]+)\)/i.exec(msg);
  return match ? match[1] : '';
}

function isEmbeddedWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /; wv\)/i.test(navigator.userAgent);
}

export function formatGoogleAuthError(err: unknown): string {
  const code = getFirebaseErrorCode(err);
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was cancelled before finishing.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in popup was already open. Please try again.';
    case 'auth/popup-blocked':
      return isEmbeddedWebView()
        ? 'Google sign-in popups are blocked inside the Android app WebView. Use CSV export here, or open the web app in Chrome to sync directly to Google Sheets.'
        : 'Sign-in pop-up was blocked by your browser. Please allow pop-ups for this site and try again.';
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is not enabled in Firebase Console (Authentication → Sign-in method → Google). Enable it there to connect Google Sheets.';
    case 'auth/unauthorized-domain':
      return `Domain "${host}" is not listed under Firebase Console → Authentication → Settings → Authorized domains.`;
    case 'auth/operation-not-supported-in-this-environment':
    case 'auth/internal-error':
      return isEmbeddedWebView()
        ? 'Google blocks OAuth pop-ups inside Android WebView. Use CSV export in the APK, or open PassCheck in Chrome to sync directly to Google Sheets.'
        : 'Your browser blocked the Google sign-in window. Try opening in Chrome/Safari with pop-ups and cookies enabled.';
    case 'auth/account-exists-with-different-credential':
      return 'This Google email is already linked to a different login method. Try signing in with that Google account on the main login screen.';
    default:
      return err instanceof Error
        ? err.message
        : 'Google sign-in failed. Please try again.';
  }
}

let gisScriptPromise: Promise<void> | null = null;

function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser environment required.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Failed to load Google Sign-In script.')),
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('Failed to load Google Sign-In script.'));
    };
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

async function requestWorkspaceTokenWithGis(): Promise<string> {
  const clientId = firebaseConfig.oAuthClientId;
  if (!clientId) {
    throw new Error('Google OAuth client ID is not configured.');
  }

  await loadGisScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google OAuth client failed to initialize.');
  }

  return new Promise<string>((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES.join(' '),
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description ||
                response.error ||
                'Google authorization was cancelled.'
            )
          );
          return;
        }
        resolve(response.access_token);
      },
      error_callback: (error) => {
        reject(
          new Error(
            error?.message ||
              'Google sign-in popup could not be opened.'
          )
        );
      },
    });

    tokenClient.requestAccessToken({ prompt: 'consent' });
  });
}

export function initAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (user: User | null) => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.(user);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.(null);
    }
  });
}

async function obtainFirebaseGoogleToken(): Promise<{
  user: User;
  accessToken: string;
}> {
  const current = auth.currentUser;
  let result;

  if (!current) {
    result = await signInWithPopup(auth, provider);
  } else {
    const hasGoogleProvider = current.providerData.some(
      (p) => p.providerId === 'google.com'
    );

    if (hasGoogleProvider) {
      try {
        result = await reauthenticateWithPopup(current, provider);
      } catch (err) {
        const code = getFirebaseErrorCode(err);
        if (code === 'auth/user-mismatch') {
          result = await signInWithPopup(auth, provider);
        } else {
          throw err;
        }
      }
    } else {
      try {
        result = await linkWithPopup(current, provider);
      } catch (err) {
        const code = getFirebaseErrorCode(err);
        if (
          code === 'auth/credential-already-in-use' ||
          code === 'auth/email-already-in-use' ||
          code === 'auth/provider-already-linked'
        ) {
          result = await signInWithPopup(auth, provider);
        } else {
          throw err;
        }
      }
    }
  }

  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Failed to get Google Workspace access token');
  }
  return { user: result.user, accessToken: credential.accessToken };
}

export async function googleSignIn(): Promise<{
  user: User;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    const { user, accessToken } = await obtainFirebaseGoogleToken();
    cachedAccessToken = accessToken;
    return { user, accessToken };
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    const current = auth.currentUser;

    // If the admin is already signed in to Firebase (e.g. Email/Password)
    // and Firebase Google popup fails due to provider/domain/credential config,
    // try obtaining only the Google Workspace OAuth token via GIS.
    if (
      current &&
      firebaseConfig.oAuthClientId &&
      (code === 'auth/operation-not-allowed' ||
        code === 'auth/unauthorized-domain' ||
        code === 'auth/account-exists-with-different-credential' ||
        code === 'auth/internal-error')
    ) {
      try {
        const accessToken = await requestWorkspaceTokenWithGis();
        cachedAccessToken = accessToken;
        return { user: current, accessToken };
      } catch {
        // Fall through to report the clearer Firebase/environment message
      }
    }

    throw new Error(formatGoogleAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

export async function getAccessToken(): Promise<string | null> {
  return cachedAccessToken;
}

export function clearCachedAccessToken(): void {
  cachedAccessToken = null;
}

export async function logoutGoogle(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}
