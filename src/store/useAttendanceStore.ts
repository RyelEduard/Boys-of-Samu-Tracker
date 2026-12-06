import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  getDocs,
} from 'firebase/firestore';
import type {
  AdminRequest,
  AdminUser,
  AppSettings,
  AttendanceRecord,
  CheckInMethod,
  EventType,
  Member,
  Session,
} from '../types/attendance';
import { auth, db, handleFirestoreError, OperationType } from '../utils/firebase';
import { clearCachedAccessToken } from '../utils/googleAuth';

const LEGACY_STORAGE_KEY = 'passcheck_attendance_v1';
const DEVICE_PREFS_KEY = 'passcheck_device_prefs_v1';
const BOOTSTRAPPED_ADMIN_EMAIL = 'moreno.eduard13@gmail.com';
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

interface DevicePrefs {
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  theme: 'light' | 'dark';
  linkedSheetId?: string;
  linkedSheetTitle?: string;
  activeSessionId?: string;
}

interface LegacyStoredState {
  members?: Member[];
  sessions?: Session[];
  records?: AttendanceRecord[];
  activeSessionId?: string;
  settings?: Partial<AppSettings>;
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function formatCode(num: number): string {
  return `MEM-${String(num).padStart(3, '0')}`;
}

function sanitizeId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 100);
  if (VALID_ID_RE.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${generateId()}`;
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date().toISOString();
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatEventLabel(eventType: EventType): string {
  if (eventType === 'long-ride') return 'Long Ride';
  if (eventType === 'tambike') return 'Tambike';
  return 'Custom';
}

function formatReadableDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dateObj = new Date(y, m - 1, d);
  return dateObj.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function defaultEventSessionName(eventType: EventType, isoDate: string): string {
  return `${formatEventLabel(eventType)} · ${formatReadableDate(isoDate)}`;
}

function getNextCodeNumber(members: Member[]): number {
  let maxNum = 0;
  for (const m of members) {
    const match = /^MEM-(\d+)$/i.exec(m.code.trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return Math.max(maxNum + 1, members.length + 1);
}

function loadDevicePrefs(): DevicePrefs {
  try {
    const raw = localStorage.getItem(DEVICE_PREFS_KEY);
    if (!raw) {
      return {
        soundEnabled: true,
        vibrationEnabled: true,
        theme: 'light',
      };
    }
    const parsed = JSON.parse(raw) as Partial<DevicePrefs>;
    return {
      soundEnabled: parsed.soundEnabled ?? true,
      vibrationEnabled: parsed.vibrationEnabled ?? true,
      theme: parsed.theme === 'dark' ? 'dark' : 'light',
      linkedSheetId: parsed.linkedSheetId,
      linkedSheetTitle: parsed.linkedSheetTitle,
      activeSessionId: parsed.activeSessionId,
    };
  } catch {
    return {
      soundEnabled: true,
      vibrationEnabled: true,
      theme: 'light',
    };
  }
}

function hasImportableLegacyLocalData(): boolean {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as LegacyStoredState;
    return (
      (Array.isArray(parsed.members) && parsed.members.length > 0) ||
      (Array.isArray(parsed.records) && parsed.records.length > 0)
    );
  } catch {
    return false;
  }
}

export function useAttendanceStore() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [hasAdminDoc, setHasAdminDoc] = useState(false);
  const [myAdminRequest, setMyAdminRequest] = useState<AdminRequest | null>(null);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [adminRequests, setAdminRequests] = useState<AdminRequest[]>([]);

  const [members, setMembers] = useState<Member[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [cloudGroupName, setCloudGroupName] = useState<string>('My Group');
  const [draftGroupName, setDraftGroupName] = useState<string | null>(null);
  const groupSaveTimerRef = useRef<number | null>(null);

  const [devicePrefs, setDevicePrefs] = useState<DevicePrefs>(() => loadDevicePrefs());
  const [hasLegacyLocalData, setHasLegacyLocalData] = useState<boolean>(() =>
    hasImportableLegacyLocalData()
  );

  // Sync device preferences to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(DEVICE_PREFS_KEY, JSON.stringify(devicePrefs));
    } catch {
      // Storage quota fallback
    }
  }, [devicePrefs]);

  // Apply light/dark theme to documentElement
  useEffect(() => {
    const root = document.documentElement;
    if (devicePrefs.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [devicePrefs.theme]);

  // Listen for Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setHasAdminDoc(false);
        setMyAdminRequest(null);
        setAdmins([]);
        setAdminRequests([]);
        setMembers([]);
        setSessions([]);
        setRecords([]);
      }
    });
    return unsub;
  }, []);

  const isBootstrappedAdmin = Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL
  );

  const isAdminAuthorized = Boolean(
    user && user.emailVerified && (isBootstrappedAdmin || hasAdminDoc)
  );

  // Listen to user's own admin & adminRequest docs when signed in + verified
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setHasAdminDoc(false);
      setMyAdminRequest(null);
      return;
    }

    const adminRef = doc(db, 'admins', user.uid);
    const reqRef = doc(db, 'adminRequests', user.uid);

    const unsubAdmin = onSnapshot(
      adminRef,
      (snap) => {
        setHasAdminDoc(snap.exists());
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `admins/${user.uid}`);
      }
    );

    const unsubReq = onSnapshot(
      reqRef,
      (snap) => {
        if (!snap.exists()) {
          setMyAdminRequest(null);
          return;
        }
        const d = snap.data();
        setMyAdminRequest({
          uid: String(d.uid ?? user.uid),
          email: String(d.email ?? user.email ?? ''),
          displayName: String(d.displayName ?? user.displayName ?? 'Admin'),
          status:
            d.status === 'approved' || d.status === 'rejected'
              ? d.status
              : 'pending',
          createdAt: timestampToIso(d.createdAt),
          updatedAt: timestampToIso(d.updatedAt),
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `adminRequests/${user.uid}`);
      }
    );

    return () => {
      unsubAdmin();
      unsubReq();
    };
  }, [authReady, user]);

  // Attach real-time Firestore listeners only once authenticated & authorized as Admin
  useEffect(() => {
    if (!authReady || !isAdminAuthorized) {
      return;
    }

    const membersQuery = query(
      collection(db, 'members'),
      orderBy('createdAt', 'desc'),
      limit(300)
    );
    const sessionsQuery = query(
      collection(db, 'sessions'),
      orderBy('date', 'desc'),
      limit(100)
    );
    const attendanceQuery = query(
      collection(db, 'attendance'),
      orderBy('checkedInAt', 'desc'),
      limit(500)
    );
    const settingsRef = doc(db, 'settings', 'group');
    const adminsQuery = query(collection(db, 'admins'), limit(100));
    const requestsQuery = query(collection(db, 'adminRequests'), limit(100));

    const unsubMembers = onSnapshot(
      membersQuery,
      (snap) => {
        const list: Member[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data.id ?? d.id),
            code: String(data.code ?? ''),
            name: String(data.name ?? ''),
            role: String(data.role ?? 'Member'),
            createdByUid: data.createdByUid ? String(data.createdByUid) : undefined,
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        setMembers(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'members');
      }
    );

    const unsubSessions = onSnapshot(
      sessionsQuery,
      (snap) => {
        const list: Session[] = snap.docs.map((d) => {
          const data = d.data();
          const ev: EventType =
            data.eventType === 'long-ride' ||
            data.eventType === 'tambike' ||
            data.eventType === 'custom'
              ? data.eventType
              : 'custom';
          return {
            id: String(data.id ?? d.id),
            name: String(data.name ?? 'Session'),
            date: String(data.date ?? todayIsoDate()),
            eventType: ev,
            finalized: Boolean(data.finalized),
            createdByUid: data.createdByUid ? String(data.createdByUid) : undefined,
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        setSessions(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'sessions');
      }
    );

    const unsubAttendance = onSnapshot(
      attendanceQuery,
      (snap) => {
        const list: AttendanceRecord[] = snap.docs.map((d) => {
          const data = d.data();
          const method: CheckInMethod =
            data.method === 'qr-camera' ||
            data.method === 'qr-image' ||
            data.method === 'manual'
              ? data.method
              : 'manual';
          return {
            id: String(data.id ?? d.id),
            sessionId: String(data.sessionId ?? ''),
            memberId: String(data.memberId ?? ''),
            memberCode: String(data.memberCode ?? ''),
            memberName: String(data.memberName ?? ''),
            memberRole: String(data.memberRole ?? 'Member'),
            method,
            loggedByUid: data.loggedByUid ? String(data.loggedByUid) : undefined,
            loggedByEmail: data.loggedByEmail ? String(data.loggedByEmail) : undefined,
            checkedInAt: timestampToIso(data.checkedInAt),
          };
        });
        setRecords(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'attendance');
      }
    );

    const unsubSettings = onSnapshot(
      settingsRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          if (typeof data.groupName === 'string' && data.groupName.trim()) {
            setCloudGroupName(data.groupName);
          }
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'settings/group');
      }
    );

    const unsubAdmins = onSnapshot(
      adminsQuery,
      (snap) => {
        const list: AdminUser[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            uid: String(data.uid ?? d.id),
            email: String(data.email ?? ''),
            displayName: String(data.displayName ?? 'Admin'),
            approvedByUid: String(data.approvedByUid ?? ''),
            createdAt: timestampToIso(data.createdAt),
          };
        });
        setAdmins(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'admins');
      }
    );

    const unsubRequests = onSnapshot(
      requestsQuery,
      (snap) => {
        const list: AdminRequest[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            uid: String(data.uid ?? d.id),
            email: String(data.email ?? ''),
            displayName: String(data.displayName ?? 'Admin'),
            status:
              data.status === 'approved' || data.status === 'rejected'
                ? data.status
                : 'pending',
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        setAdminRequests(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'adminRequests');
      }
    );

    return () => {
      unsubMembers();
      unsubSessions();
      unsubAttendance();
      unsubSettings();
      unsubAdmins();
      unsubRequests();
    };
  }, [authReady, isAdminAuthorized]);

  // Fallback virtual session when Firestore sessions collection is empty
  const fallbackSession = useMemo<Session>(() => {
    const today = todayIsoDate();
    return {
      id: `tambike-${today}`,
      name: defaultEventSessionName('tambike', today),
      date: today,
      eventType: 'tambike',
      finalized: false,
      createdAt: new Date().toISOString(),
    };
  }, []);

  const displaySessions = sessions.length > 0 ? sessions : [fallbackSession];

  const activeSession = useMemo<Session>(() => {
    if (devicePrefs.activeSessionId) {
      const found = displaySessions.find((s) => s.id === devicePrefs.activeSessionId);
      if (found) return found;
    }
    return displaySessions[0];
  }, [devicePrefs.activeSessionId, displaySessions]);

  const settings: AppSettings = useMemo(
    () => ({
      groupName: draftGroupName ?? cloudGroupName,
      soundEnabled: devicePrefs.soundEnabled,
      vibrationEnabled: devicePrefs.vibrationEnabled,
      theme: devicePrefs.theme,
      linkedSheetId: devicePrefs.linkedSheetId,
      linkedSheetTitle: devicePrefs.linkedSheetTitle,
    }),
    [cloudGroupName, devicePrefs, draftGroupName]
  );

  // Ensure a session document exists in Firestore before logging attendance to it
  const ensureSessionInFirestore = useCallback(
    async (targetSession: Session): Promise<void> => {
      if (!user) return;
      const existing = sessions.find((s) => s.id === targetSession.id);
      if (existing) return;

      const sessionRef = doc(db, 'sessions', targetSession.id);
      try {
        const snap = await getDoc(sessionRef);
        if (snap.exists()) return;
        await setDoc(sessionRef, {
          id: targetSession.id,
          name: targetSession.name.slice(0, 160),
          date: targetSession.date,
          eventType: targetSession.eventType,
          finalized: Boolean(targetSession.finalized),
          createdByUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `sessions/${targetSession.id}`);
      }
    },
    [sessions, user]
  );

  const addMember = useCallback(
    async (input: { name: string; role?: string; code?: string }) => {
      const cleanName = input.name.trim().slice(0, 120);
      if (!cleanName || !user) return null;

      const codeNum = getNextCodeNumber(members);
      const cleanCode = (input.code?.trim() || formatCode(codeNum)).slice(0, 40);
      const cleanRole = (input.role?.trim() || 'Member').slice(0, 80);
      const id = generateId();

      try {
        await setDoc(doc(db, 'members', id), {
          id,
          code: cleanCode,
          name: cleanName,
          role: cleanRole,
          createdByUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return {
          id,
          code: cleanCode,
          name: cleanName,
          role: cleanRole,
          createdByUid: user.uid,
          createdAt: new Date().toISOString(),
        } satisfies Member;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `members/${id}`);
      }
    },
    [members, user]
  );

  const bulkAddMembers = useCallback(
    async (rawText: string): Promise<number> => {
      if (!user) return 0;
      const lines = rawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) return 0;

      let nextNum = getNextCodeNumber(members);
      const additions = lines
        .map((line) => {
          const parts = line.split(',').map((p) => p.trim());
          const name = (parts[0] ?? '').slice(0, 120);
          if (!name) return null;
          const role = (parts[1] || 'Member').slice(0, 80);
          const code = (parts[2] || formatCode(nextNum++)).slice(0, 40);
          const id = generateId();
          return { id, code, name, role };
        })
        .filter((x): x is { id: string; code: string; name: string; role: string } => Boolean(x));

      if (additions.length === 0) return 0;

      try {
        for (let i = 0; i < additions.length; i += 400) {
          const batch = writeBatch(db);
          for (const item of additions.slice(i, i + 400)) {
            batch.set(doc(db, 'members', item.id), {
              id: item.id,
              code: item.code,
              name: item.name,
              role: item.role,
              createdByUid: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        }
        return additions.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'members');
      }
    },
    [members, user]
  );

  const updateMember = useCallback(
    async (id: string, patch: Partial<Pick<Member, 'name' | 'role' | 'code'>>) => {
      const existing = members.find((m) => m.id === id);
      if (!existing) return;
      const nextName =
        patch.name !== undefined
          ? (patch.name.trim() || existing.name).slice(0, 120)
          : existing.name;
      const nextRole =
        patch.role !== undefined
          ? (patch.role.trim() || 'Member').slice(0, 80)
          : existing.role;
      const nextCode =
        patch.code !== undefined
          ? (patch.code.trim() || existing.code).slice(0, 40)
          : existing.code;

      try {
        await updateDoc(doc(db, 'members', id), {
          name: nextName,
          role: nextRole,
          code: nextCode,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `members/${id}`);
      }
    },
    [members]
  );

  const deleteMember = useCallback(async (id: string) => {
    try {
      const attSnap = await getDocs(
        query(collection(db, 'attendance'), where('memberId', '==', id), limit(200))
      );
      const batch = writeBatch(db);
      batch.delete(doc(db, 'members', id));
      attSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `members/${id}`);
    }
  }, []);

  const createSession = useCallback(
    async (name: string, date?: string, eventType: EventType = 'custom') => {
      if (!user) return null;
      const targetDate = date || todayIsoDate();
      const cleanName = (
        name.trim() || defaultEventSessionName(eventType, targetDate)
      ).slice(0, 160);
      const id = generateId();

      try {
        await setDoc(doc(db, 'sessions', id), {
          id,
          name: cleanName,
          date: targetDate,
          eventType,
          finalized: false,
          createdByUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setDevicePrefs((prev) => ({ ...prev, activeSessionId: id }));
        return {
          id,
          name: cleanName,
          date: targetDate,
          eventType,
          finalized: false,
          createdByUid: user.uid,
          createdAt: new Date().toISOString(),
        } satisfies Session;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `sessions/${id}`);
      }
    },
    [user]
  );

  const selectOrCreateEventSession = useCallback(
    async (eventType: 'long-ride' | 'tambike', date?: string) => {
      if (!user) return;
      const targetDate = date || todayIsoDate();
      const existing = sessions.find(
        (s) => s.eventType === eventType && s.date === targetDate
      );
      if (existing) {
        setDevicePrefs((prev) => ({ ...prev, activeSessionId: existing.id }));
        return;
      }

      const id = `${eventType}-${targetDate}`;
      try {
        const ref = doc(db, 'sessions', id);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          await setDoc(ref, {
            id,
            name: defaultEventSessionName(eventType, targetDate).slice(0, 160),
            date: targetDate,
            eventType,
            finalized: false,
            createdByUid: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        setDevicePrefs((prev) => ({ ...prev, activeSessionId: id }));
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `sessions/${id}`);
      }
    },
    [sessions, user]
  );

  const toggleSessionFinalized = useCallback(
    async (sessionId: string) => {
      const target = sessions.find((s) => s.id === sessionId);
      if (!target) return;
      try {
        await updateDoc(doc(db, 'sessions', sessionId), {
          finalized: !target.finalized,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `sessions/${sessionId}`);
      }
    },
    [sessions]
  );

  const setActiveSession = useCallback((sessionId: string) => {
    setDevicePrefs((prev) => ({ ...prev, activeSessionId: sessionId }));
  }, []);

  const deleteSession = useCallback(
    async (sessionId: string) => {
      try {
        const attSnap = await getDocs(
          query(
            collection(db, 'attendance'),
            where('sessionId', '==', sessionId),
            limit(400)
          )
        );
        const batch = writeBatch(db);
        batch.delete(doc(db, 'sessions', sessionId));
        attSnap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();

        setDevicePrefs((prev) => {
          if (prev.activeSessionId !== sessionId) return prev;
          const remaining = sessions.filter((s) => s.id !== sessionId);
          return { ...prev, activeSessionId: remaining[0]?.id };
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `sessions/${sessionId}`);
      }
    },
    [sessions]
  );

  const logAttendance = useCallback(
    async (
      member: Member,
      sessionId: string,
      method: CheckInMethod
    ): Promise<{ status: 'success' | 'duplicate'; record: AttendanceRecord }> => {
      if (!user) {
        throw new Error('Admin sign-in is required to log attendance.');
      }

      const targetSession =
        displaySessions.find((s) => s.id === sessionId) ?? activeSession;
      await ensureSessionInFirestore(targetSession);

      const attendanceId = `${targetSession.id}_${member.id}`;
      const localMatch = records.find(
        (r) => r.id === attendanceId || (r.sessionId === targetSession.id && r.memberId === member.id)
      );
      if (localMatch) {
        return { status: 'duplicate', record: localMatch };
      }

      const attRef = doc(db, 'attendance', attendanceId);
      try {
        const snap = await getDoc(attRef);
        if (snap.exists()) {
          const data = snap.data();
          const existingRecord: AttendanceRecord = {
            id: attendanceId,
            sessionId: String(data.sessionId ?? targetSession.id),
            memberId: String(data.memberId ?? member.id),
            memberCode: String(data.memberCode ?? member.code),
            memberName: String(data.memberName ?? member.name),
            memberRole: String(data.memberRole ?? member.role),
            method:
              data.method === 'qr-camera' ||
              data.method === 'qr-image' ||
              data.method === 'manual'
                ? data.method
                : method,
            loggedByUid: data.loggedByUid ? String(data.loggedByUid) : undefined,
            loggedByEmail: data.loggedByEmail ? String(data.loggedByEmail) : undefined,
            checkedInAt: timestampToIso(data.checkedInAt),
          };
          return { status: 'duplicate', record: existingRecord };
        }

        const adminEmail = (user.email || 'admin@passcheck.local').slice(0, 160);
        await setDoc(attRef, {
          id: attendanceId,
          sessionId: targetSession.id,
          memberId: member.id,
          memberCode: member.code.slice(0, 40),
          memberName: member.name.slice(0, 120),
          memberRole: (member.role || 'Member').slice(0, 80),
          method,
          loggedByUid: user.uid,
          loggedByEmail: adminEmail,
          checkedInAt: serverTimestamp(),
        });

        const newRecord: AttendanceRecord = {
          id: attendanceId,
          sessionId: targetSession.id,
          memberId: member.id,
          memberCode: member.code,
          memberName: member.name,
          memberRole: member.role,
          method,
          loggedByUid: user.uid,
          loggedByEmail: adminEmail,
          checkedInAt: new Date().toISOString(),
        };
        return { status: 'success', record: newRecord };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `attendance/${attendanceId}`);
      }
    },
    [activeSession, displaySessions, ensureSessionInFirestore, records, user]
  );

  const removeAttendanceRecord = useCallback(async (recordId: string) => {
    try {
      await deleteDoc(doc(db, 'attendance', recordId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `attendance/${recordId}`);
    }
  }, []);

  const clearSessionLogs = useCallback(async (sessionId: string) => {
    try {
      const attSnap = await getDocs(
        query(
          collection(db, 'attendance'),
          where('sessionId', '==', sessionId),
          limit(400)
        )
      );
      if (attSnap.empty) return;
      const batch = writeBatch(db);
      attSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `attendance`);
    }
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      if (
        patch.soundEnabled !== undefined ||
        patch.vibrationEnabled !== undefined ||
        patch.theme !== undefined ||
        patch.linkedSheetId !== undefined ||
        patch.linkedSheetTitle !== undefined
      ) {
        setDevicePrefs((prev) => ({
          ...prev,
          soundEnabled: patch.soundEnabled ?? prev.soundEnabled,
          vibrationEnabled: patch.vibrationEnabled ?? prev.vibrationEnabled,
          theme: patch.theme ?? prev.theme,
          linkedSheetId:
            patch.linkedSheetId !== undefined ? patch.linkedSheetId : prev.linkedSheetId,
          linkedSheetTitle:
            patch.linkedSheetTitle !== undefined
              ? patch.linkedSheetTitle
              : prev.linkedSheetTitle,
        }));
      }

      if (patch.groupName !== undefined) {
        const raw = patch.groupName;
        setDraftGroupName(raw);

        if (groupSaveTimerRef.current !== null) {
          window.clearTimeout(groupSaveTimerRef.current);
        }

        const trimmed = raw.trim().slice(0, 120);
        if (trimmed.length >= 1 && user && isAdminAuthorized) {
          groupSaveTimerRef.current = window.setTimeout(async () => {
            try {
              await setDoc(doc(db, 'settings', 'group'), {
                groupName: trimmed,
                updatedByUid: user.uid,
                updatedAt: serverTimestamp(),
              });
              setDraftGroupName(null);
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, 'settings/group');
            }
          }, 500);
        }
      }
    },
    [isAdminAuthorized, user]
  );

  const loadSampleGroup = useCallback(async () => {
    if (!user) return;
    const sampleMembers: Array<{ name: string; role: string }> = [
      { name: 'Elena Rostova', role: 'Coordinator' },
      { name: 'Marcus Vance', role: 'Member' },
      { name: 'Priya Nair', role: 'Logistics' },
      { name: 'Devon Brooks', role: 'Member' },
      { name: 'Sofia Alvarez', role: 'Treasurer' },
    ];
    let nextNum = getNextCodeNumber(members);
    const existingNames = new Set(members.map((m) => m.name.toLowerCase()));
    const toCreate = sampleMembers.filter(
      (s) => !existingNames.has(s.name.toLowerCase())
    );
    if (toCreate.length === 0) return;

    try {
      const batch = writeBatch(db);
      for (const s of toCreate) {
        const id = generateId();
        batch.set(doc(db, 'members', id), {
          id,
          code: formatCode(nextNum++),
          name: s.name,
          role: s.role,
          createdByUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'members');
    }
  }, [members, user]);

  // Admin Team Management
  const requestAdminAccess = useCallback(async () => {
    if (!user || !user.emailVerified) return;
    const reqRef = doc(db, 'adminRequests', user.uid);
    try {
      await setDoc(reqRef, {
        uid: user.uid,
        email: (user.email || 'admin@passcheck.local').slice(0, 160),
        displayName: (user.displayName || user.email?.split('@')[0] || 'Admin').slice(
          0,
          120
        ),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `adminRequests/${user.uid}`);
    }
  }, [user]);

  const approveAdminRequest = useCallback(
    async (req: AdminRequest) => {
      if (!user) return;
      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'admins', req.uid), {
          uid: req.uid,
          email: req.email.slice(0, 160),
          displayName: (req.displayName || req.email).slice(0, 120),
          approvedByUid: user.uid,
          createdAt: serverTimestamp(),
        });
        batch.update(doc(db, 'adminRequests', req.uid), {
          status: 'approved',
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `admins/${req.uid}`);
      }
    },
    [user]
  );

  const rejectAdminRequest = useCallback(async (req: AdminRequest) => {
    try {
      await updateDoc(doc(db, 'adminRequests', req.uid), {
        status: 'rejected',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `adminRequests/${req.uid}`);
    }
  }, []);

  const addAdminManually = useCallback(
    async (uid: string, email: string, displayName: string) => {
      if (!user) return;
      const cleanUid = uid.trim();
      const cleanEmail = email.trim().slice(0, 160);
      const cleanName = (displayName.trim() || cleanEmail || 'Admin').slice(0, 120);
      if (!VALID_ID_RE.test(cleanUid)) {
        throw new Error('Invalid Admin UID format.');
      }
      if (cleanEmail.length < 3) {
        throw new Error('Please enter a valid admin email address.');
      }
      try {
        await setDoc(doc(db, 'admins', cleanUid), {
          uid: cleanUid,
          email: cleanEmail,
          displayName: cleanName,
          approvedByUid: user.uid,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `admins/${cleanUid}`);
      }
    },
    [user]
  );

  const removeAdmin = useCallback(
    async (adminUid: string) => {
      if (!user || user.uid === adminUid) return;
      try {
        await deleteDoc(doc(db, 'admins', adminUid));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `admins/${adminUid}`);
      }
    },
    [user]
  );

  const signOutAdmin = useCallback(async () => {
    clearCachedAccessToken();
    await auth.signOut();
  }, []);

  // JSON Backup & Legacy Local-to-Cloud Import
  const exportBackupJson = useCallback(() => {
    const payload = {
      members,
      sessions,
      records,
      activeSessionId: activeSession.id,
      settings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `passcheck-backup-${todayIsoDate()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [activeSession.id, members, records, sessions, settings]);

  const importParsedStateToCloud = useCallback(
    async (parsed: LegacyStoredState): Promise<boolean> => {
      if (!user || !Array.isArray(parsed.members) || !Array.isArray(parsed.sessions)) {
        return false;
      }

      const memberIdMap = new Map<string, string>();
      const sessionIdMap = new Map<string, string>();

      const cleanMembers = parsed.members
        .filter((m) => m && typeof m.name === 'string' && m.name.trim())
        .map((m) => {
          const validId = sanitizeId(String(m.id || ''), 'mem');
          memberIdMap.set(String(m.id), validId);
          return {
            id: validId,
            code: String(m.code || 'MEM-001').slice(0, 40),
            name: m.name.trim().slice(0, 120),
            role: String(m.role || 'Member').slice(0, 80),
          };
        });

      const cleanSessions = parsed.sessions
        .filter((s) => s && typeof s.name === 'string')
        .map((s) => {
          const validId = sanitizeId(String(s.id || ''), 'sess');
          sessionIdMap.set(String(s.id), validId);
          const ev: EventType =
            s.eventType === 'long-ride' ||
            s.eventType === 'tambike' ||
            s.eventType === 'custom'
              ? s.eventType
              : 'custom';
          const date = /^\d{4}-\d{2}-\d{2}$/.test(String(s.date || ''))
            ? String(s.date)
            : todayIsoDate();
          return {
            id: validId,
            name: (s.name || defaultEventSessionName(ev, date)).slice(0, 160),
            date,
            eventType: ev,
            finalized: Boolean(s.finalized),
          };
        });

      const validMemberIds = new Set(cleanMembers.map((m) => m.id));
      const validSessionIds = new Set(cleanSessions.map((s) => s.id));

      const cleanRecords = (Array.isArray(parsed.records) ? parsed.records : [])
        .map((r) => {
          const sId = sessionIdMap.get(String(r.sessionId)) || '';
          const mId = memberIdMap.get(String(r.memberId)) || '';
          if (!validSessionIds.has(sId) || !validMemberIds.has(mId)) return null;
          const attId = `${sId}_${mId}`;
          const method: CheckInMethod =
            r.method === 'qr-camera' ||
            r.method === 'qr-image' ||
            r.method === 'manual'
              ? r.method
              : 'manual';
          return {
            id: attId,
            sessionId: sId,
            memberId: mId,
            memberCode: String(r.memberCode || 'MEM').slice(0, 40),
            memberName: String(r.memberName || 'Member').slice(0, 120),
            memberRole: String(r.memberRole || 'Member').slice(0, 80),
            method,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      try {
        // First write members and sessions so attendance rules referencing exists() pass
        const baseItems: Array<{ type: 'member' | 'session'; data: Record<string, unknown>; id: string }> = [
          ...cleanMembers.map((m) => ({
            type: 'member' as const,
            id: m.id,
            data: {
              ...m,
              createdByUid: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          })),
          ...cleanSessions.map((s) => ({
            type: 'session' as const,
            id: s.id,
            data: {
              ...s,
              createdByUid: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          })),
        ];

        for (let i = 0; i < baseItems.length; i += 400) {
          const batch = writeBatch(db);
          for (const item of baseItems.slice(i, i + 400)) {
            const colName = item.type === 'member' ? 'members' : 'sessions';
            batch.set(doc(db, colName, item.id), item.data);
          }
          await batch.commit();
        }

        const adminEmail = (user.email || 'admin@passcheck.local').slice(0, 160);
        for (let i = 0; i < cleanRecords.length; i += 400) {
          const batch = writeBatch(db);
          for (const rec of cleanRecords.slice(i, i + 400)) {
            batch.set(doc(db, 'attendance', rec.id), {
              ...rec,
              loggedByUid: user.uid,
              loggedByEmail: adminEmail,
              checkedInAt: serverTimestamp(),
            });
          }
          await batch.commit();
        }

        if (parsed.settings?.groupName?.trim()) {
          await setDoc(doc(db, 'settings', 'group'), {
            groupName: parsed.settings.groupName.trim().slice(0, 120),
            updatedByUid: user.uid,
            updatedAt: serverTimestamp(),
          });
        }

        return true;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'backup-import');
      }
    },
    [user]
  );

  const importBackupJson = useCallback(
    async (jsonText: string): Promise<boolean> => {
      try {
        const parsed = JSON.parse(jsonText) as LegacyStoredState;
        return await importParsedStateToCloud(parsed);
      } catch {
        return false;
      }
    },
    [importParsedStateToCloud]
  );

  const migrateLocalDataToCloud = useCallback(async (): Promise<boolean> => {
    try {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as LegacyStoredState;
      const ok = await importParsedStateToCloud(parsed);
      if (ok) {
        localStorage.removeItem(LEGACY_STORAGE_KEY);
        setHasLegacyLocalData(false);
      }
      return ok;
    } catch {
      return false;
    }
  }, [importParsedStateToCloud]);

  const exportSessionCsv = useCallback(
    (sessionId: string) => {
      const session = displaySessions.find((s) => s.id === sessionId);
      const sessionRecords = records.filter((r) => r.sessionId === sessionId);
      const recordByMember = new Map(sessionRecords.map((r) => [r.memberId, r]));

      const escapeCsv = (val: string) =>
        `"${String(val).replace(/"/g, '""')}"`;

      const rows = [
        [
          'Member ID',
          'Name',
          'Role',
          'Status',
          'Check-In Time',
          'Method',
          'Logged By Admin',
          'Event Type',
          'Date',
          'Session',
        ],
        ...members.map((m) => {
          const rec = recordByMember.get(m.id);
          return [
            m.code,
            m.name,
            m.role,
            rec ? 'Present' : 'Absent',
            rec ? new Date(rec.checkedInAt).toLocaleString() : '',
            rec ? rec.method : '',
            rec?.loggedByEmail ?? '',
            session ? formatEventLabel(session.eventType) : '',
            session?.date ?? '',
            session?.name ?? '',
          ];
        }),
      ];

      const csv = rows.map((row) => row.map(escapeCsv).join(',')).join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const slug = (session?.name || 'attendance')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      link.download = `${slug}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [displaySessions, members, records]
  );

  return {
    user,
    setUser,
    authReady,
    isAdminAuthorized,
    isBootstrappedAdmin,
    myAdminRequest,
    admins,
    adminRequests,
    members,
    sessions: displaySessions,
    records,
    activeSession,
    settings,
    hasLegacyLocalData,
    addMember,
    bulkAddMembers,
    updateMember,
    deleteMember,
    createSession,
    selectOrCreateEventSession,
    toggleSessionFinalized,
    setActiveSession,
    deleteSession,
    logAttendance,
    removeAttendanceRecord,
    clearSessionLogs,
    updateSettings,
    loadSampleGroup,
    requestAdminAccess,
    approveAdminRequest,
    rejectAdminRequest,
    addAdminManually,
    removeAdmin,
    signOutAdmin,
    migrateLocalDataToCloud,
    exportBackupJson,
    importBackupJson,
    exportSessionCsv,
  };
}
