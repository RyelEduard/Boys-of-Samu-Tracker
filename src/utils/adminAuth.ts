import {
  createUserWithEmailAndPassword,
  reload,
  sendEmailVerification,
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
  await sendEmailVerification(cred.user);
  return cred.user;
}

export async function resendVerification(user: User): Promise<void> {
  await sendEmailVerification(user);
}

export async function refreshCurrentUser(): Promise<User | null> {
  if (!auth.currentUser) return null;
  await reload(auth.currentUser);
  await auth.currentUser.getIdToken(true);
  return auth.currentUser;
}

export async function resetAdminPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}
