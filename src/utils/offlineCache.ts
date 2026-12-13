import type { Member, Session } from '../types/attendance';

const OFFLINE_SNAPSHOT_KEY = 'bos_offline_snapshot_v1';

export interface OfflineSnapshot {
  approvedEmail: string;
  uid: string;
  groupName: string;
  members: Member[];
  sessions: Session[];
  updatedAt: string;
}

export function loadOfflineSnapshot(): OfflineSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(OFFLINE_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineSnapshot>;
    if (!parsed || typeof parsed.approvedEmail !== 'string') return null;
    return {
      approvedEmail: parsed.approvedEmail.trim().toLowerCase(),
      uid: typeof parsed.uid === 'string' ? parsed.uid : '',
      groupName:
        typeof parsed.groupName === 'string' && parsed.groupName.trim()
          ? parsed.groupName
          : 'Boys of Samu',
      members: Array.isArray(parsed.members) ? parsed.members : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return null;
  }
}

export function saveOfflineSnapshot(snapshot: OfflineSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(
      OFFLINE_SNAPSHOT_KEY,
      JSON.stringify({
        ...snapshot,
        sessions: snapshot.sessions.slice(0, 60),
      })
    );
  } catch {
    // Storage quota fallback
  }
}

export function clearOfflineSnapshot(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(OFFLINE_SNAPSHOT_KEY);
  } catch {
    // ignore storage errors
  }
}
