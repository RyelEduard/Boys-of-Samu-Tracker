import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { AdminAccessStatus } from '../types/attendance';
import {
  registerAdminWithEmail,
  resetAdminPassword,
  signInAdminWithEmail,
} from '../utils/adminAuth';
import { GoogleSignInButton } from './GoogleSignInButton';

const BOS_LOGO_URL = '/assets/aistudio/received_2287619761786372_cf68ca57.jpeg';

interface AdminAuthScreenProps {
  user: User | null;
  authReady: boolean;
  accessStatus: AdminAccessStatus;
  onGoogleSignIn: () => Promise<void>;
  onRecheckAccess: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const AdminAuthScreen: React.FC<AdminAuthScreenProps> = ({
  user,
  authReady,
  accessStatus,
  onGoogleSignIn,
  onRecheckAccess,
  onSignOut,
}) => {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  if (!authReady || (user && accessStatus === 'checking')) {
    return (
      <div className="min-h-screen bg-[#0B0D10] flex items-center justify-center px-4 pt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top,0px))+1rem)] pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))+1rem)]">
        <div className="text-center space-y-4">
          <div className="w-36 h-20 rounded-2xl overflow-hidden bg-black border border-slate-800 mx-auto shadow-lg flex items-center justify-center p-1.5">
            <img
              src={BOS_LOGO_URL}
              alt="Boys of Samu"
              className="w-full h-full object-contain"
            />
          </div>
          <p className="text-sm font-medium text-slate-300">
            {user ? 'Verifying admin access...' : 'Connecting to Boys of Samu Cloud...'}
          </p>
        </div>
      </div>
    );
  }

  if (user && accessStatus === 'unauthorized') {
    return (
      <div className="min-h-screen bg-[#F7F8FA] dark:bg-slate-950 flex items-center justify-center px-4 pt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top,0px))+1rem)] pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))+1rem)]">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
                Admin Access Required
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Signed in as {user.email}
              </p>
            </div>
          </div>

          <div className="rounded-xl p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 leading-relaxed space-y-1.5">
            <p>
              This account is not on the <strong>Boys of Samu Approved Admins</strong> allowlist yet.
            </p>
            <p>
              Ask the App Owner, Chairman / BOD, or an existing approved admin to add{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                {user.email}
              </span>{' '}
              under <strong>Setup → Approved Admins</strong>.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  await onRecheckAccess();
                } finally {
                  setSubmitting(false);
                }
              }}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Recheck Access</span>
            </button>

            <button
              type="button"
              onClick={() => void onSignOut()}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      if (authMode === 'login') {
        await signInAdminWithEmail(email, password);
      } else {
        await registerAdminWithEmail(email, password, displayName);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Authentication failed.';
      if (msg.includes('operation-not-allowed')) {
        setErrorMsg(
          'Email/Password login is not enabled yet in your Firebase Console (Authentication -> Sign-in method -> Email/Password). Enable it there, or use Continue with Google below.'
        );
      } else if (msg.includes('invalid-credential') || msg.includes('wrong-password')) {
        setErrorMsg('Incorrect email or password.');
      } else if (msg.includes('email-already-in-use')) {
        setErrorMsg('An account with this email already exists. Try signing in.');
      } else if (msg.includes('weak-password')) {
        setErrorMsg('Password must be at least 6 characters.');
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!email.trim()) {
      setErrorMsg('Enter your email address above first to receive a reset link.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      await resetAdminPassword(email);
      setInfoMsg(`Password reset email sent to ${email.trim()}.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not send reset email.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleClick = async () => {
    setSubmitting(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      await onGoogleSignIn();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Google sign-in failed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] dark:bg-slate-950 flex items-center justify-center px-4 pt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top,0px))+1rem)] pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))+1rem)]">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="w-16 h-11 rounded-xl overflow-hidden bg-black border border-slate-800 flex items-center justify-center shrink-0 p-1">
            <img
              src={BOS_LOGO_URL}
              alt="Boys of Samu"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white truncate">
              Boys of Samu Admin
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              QR Attendance &amp; Tambike Cloud Tracker
            </p>
          </div>
        </div>

        {/* Mode Toggle */}
        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
          <button
            type="button"
            onClick={() => {
              setAuthMode('login');
              setErrorMsg('');
              setInfoMsg('');
            }}
            className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
              authMode === 'login'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Admin Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthMode('register');
              setErrorMsg('');
              setInfoMsg('');
            }}
            className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
              authMode === 'register'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Create Account
          </button>
        </div>

        {errorMsg && (
          <div className="rounded-xl p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {infoMsg && (
          <div className="rounded-xl p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{infoMsg}</span>
          </div>
        )}

        <form onSubmit={handleEmailSubmit} className="space-y-3.5">
          {authMode === 'register' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Admin Name
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Officer Name"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Email Address
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@example.com"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Password
              </label>
              {authMode === 'login' && (
                <button
                  type="button"
                  onClick={handlePasswordReset}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              )}
            </div>
            <input
              type="password"
              required
              minLength={6}
              autoComplete={
                authMode === 'login' ? 'current-password' : 'new-password'
              }
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>
              {submitting
                ? 'Please wait...'
                : authMode === 'login'
                  ? 'Sign In with Email'
                  : 'Create Admin Account'}
            </span>
          </button>
        </form>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
          <span className="shrink mx-3 text-xs text-slate-400">or</span>
          <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
        </div>

        <div className="flex justify-center">
          <GoogleSignInButton
            onClick={handleGoogleClick}
            disabled={submitting}
            label="Continue with Google"
          />
        </div>
      </div>
    </div>
  );
};
