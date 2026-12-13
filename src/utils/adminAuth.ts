import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth } from './firebase';
import { clearCachedAccessToken } from './googleAuth';

export async function signInAdminWithEmail(
  email: string,
  password: string
): Promise<User> {
  clearCachedAccessToken();
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function registerAdminWithEmail(
  email: string,
  password: string,
  displayName: string
): Promise<User> {
  clearCachedAccessToken();
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const cleanName = displayName.trim() || email.split('@')[0];
  await updateProfile(cred.user, { displayName: cleanName });
  return cred.user;
}

export async function resetAdminPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function refreshAdminAuthUser(): Promise<User | null> {
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  return auth.currentUser;
}
