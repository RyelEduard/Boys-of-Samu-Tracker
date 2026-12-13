import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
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
} from 'firebase/firestore';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type {
  AdminAccessStatus,
  AppSettings,
  ApprovedAdmin,
  AttendanceRecord,
  CheckInMethod,
  DuplicateScanMode,
  EventType,
  LiveLocationState,
  LocationSnapshot,
  Member,
  PendingScanItem,
  Session,
} from '../types/attendance';
import { refreshAdminAuthUser } from '../utils/adminAuth';
import { downloadBlob } from '../utils/downloads';
import { auth, db, handleFirestoreError, OperationType } from '../utils/firebase';
import { clearCachedAccessToken } from '../utils/googleAuth';
import {
  buildFirestoreLocationFields,
  formatLocationLabel,
  getCurrentDeviceLocation,
  reverseGeocodeCoordinates,
} from '../utils/location';
import {
  clearOfflineSnapshot,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
} from '../utils/offlineCache';
import {
  ASPIRANT_TARGET_TAMBIKES,
  DEFAULT_MEMBER_ROLE,
  getAspirantTambikeCount,
  isAspirantRole,
  normalizeMemberRole,
  sortMembersByHierarchy,
} from '../utils/roles';
import { getMemberSessionStatus } from '../utils/sessionStats';

const LEGACY_STORAGE_KEY = 'passcheck_attendance_v1';
const DEVICE_PREFS_KEY = 'passcheck_device_prefs_v1';
const PENDING_SCANS_KEY = 'passcheck_pending_scans_v1';
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const EMAIL_KEY_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const WEAK_SIGNAL_TIMEOUT_MS = 4500;
const LOCATION_CACHE_TTL_MS = 120000;
export const FOUNDING_OWNER_EMAIL = 'moreno.eduard13@gmail.com';

interface DevicePrefs {
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  locationEnabled: boolean;
  theme: 'light' | 'dark';
  duplicateScanMode: DuplicateScanMode;
  scanOnlyWhenOffline: boolean;
  manualScanOnlyMode: boolean;
  linkedSheetId?: string;
  linkedSheetTitle?: string;
  linkedSheetUrl?: string;
  appsScriptUrl?: string;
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

function loadDevicePrefs(): DevicePrefs {
  try {
    const raw = localStorage.getItem(DEVICE_PREFS_KEY);
    if (!raw) {
      return {
        soundEnabled: true,
        vibrationEnabled: true,
        locationEnabled: true,
        theme: 'light',
        duplicateScanMode: 'block-session',
        scanOnlyWhenOffline: true,
        manualScanOnlyMode: false,
      };
    }
    const parsed = JSON.parse(raw) as Partial<DevicePrefs>;
    const duplicateScanMode: DuplicateScanMode =
      parsed.duplicateScanMode === 'allow' ||
      parsed.duplicateScanMode === 'block-day' ||
      parsed.duplicateScanMode === 'block-session'
        ? parsed.duplicateScanMode
        : 'block-session';
    return {
      soundEnabled: parsed.soundEnabled ?? true,
      vibrationEnabled: parsed.vibrationEnabled ?? true,
      locationEnabled: parsed.locationEnabled ?? true,
      theme: parsed.theme === 'dark' ? 'dark' : 'light',
      duplicateScanMode,
      scanOnlyWhenOffline: parsed.scanOnlyWhenOffline ?? true,
      manualScanOnlyMode: parsed.manualScanOnlyMode ?? false,
      linkedSheetId: parsed.linkedSheetId,
      linkedSheetTitle: parsed.linkedSheetTitle,
      linkedSheetUrl: parsed.linkedSheetUrl,
      appsScriptUrl: parsed.appsScriptUrl,
      activeSessionId: parsed.activeSessionId,
    };
  } catch {
    return {
      soundEnabled: true,
      vibrationEnabled: true,
      locationEnabled: true,
      theme: 'light',
      duplicateScanMode: 'block-session',
      scanOnlyWhenOffline: true,
      manualScanOnlyMode: false,
    };
  }
}

function loadPendingScans(): PendingScanItem[] {
  try {
    const raw = localStorage.getItem(PENDING_SCANS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PendingScanItem =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.memberId === 'string' &&
        typeof item.loggedByUid === 'string' &&
        Boolean(item.session) &&
        typeof item.session.id === 'string'
    );
  } catch {
    return [];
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

function isWeakOrOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return true;
  }
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code ?? '').toLowerCase()
      : '';
  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted'
  ) {
    return true;
  }
  const message =
    err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    message.includes('offline') ||
    message.includes('unavailable') ||
    message.includes('network') ||
    message.includes('failed to fetch') ||
    message.includes('weak-signal-timeout') ||
    message.includes('timed out') ||
    message.includes('timeout')
  );
}

function withWeakSignalTimeout<T>(
  promise: Promise<T>,
  ms = WEAK_SIGNAL_TIMEOUT_MS
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error('weak-signal-timeout'));
    }, ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function useAttendanceStore() {
  const isOnline = useOnlineStatus();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [accessStatus, setAccessStatus] = useState<AdminAccessStatus>('checking');
  const [authRefreshNonce, setAuthRefreshNonce] = useState(0);
  const [approvedAdmins, setApprovedAdmins] = useState<ApprovedAdmin[]>([]);

  const [rawMembers, setRawMembers] = useState<Member[]>([]);
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [firestoreSessions, setFirestoreSessions] = useState<Session[]>([]);
  const [firestoreRecords, setFirestoreRecords] = useState<AttendanceRecord[]>([]);
  const [attendanceLoaded, setAttendanceLoaded] = useState(false);
  const [draftSession, setDraftSession] = useState<Session | null>(null);
  const [pendingScans, setPendingScans] = useState<PendingScanItem[]>(() =>
    loadPendingScans()
  );
  const [isFlushingQueue, setIsFlushingQueue] = useState(false);
  const [queueSyncError, setQueueSyncError] = useState('');

  const [cloudGroupName, setCloudGroupName] = useState<string>('Boys of Samu');
  const [cloudSheetSettings, setCloudSheetSettings] = useState<{
    linkedSheetId?: string;
    linkedSheetTitle?: string;
    linkedSheetUrl?: string;
    appsScriptUrl?: string;
  }>({});
  const [draftGroupName, setDraftGroupName] = useState<string | null>(null);
  const groupSaveTimerRef = useRef<number | null>(null);
  const flushingRef = useRef(false);
  const inFlightPromoRef = useRef<Set<string>>(new Set());
  const completedPromoRef = useRef<Set<string>>(new Set());

  const [devicePrefs, setDevicePrefs] = useState<DevicePrefs>(() => loadDevicePrefs());
  const [liveLocation, setLiveLocation] = useState<LiveLocationState>({
    status: 'idle',
  });
  const liveLocationRef = useRef<LiveLocationState>({ status: 'idle' });
  const locationPromiseRef = useRef<Promise<LocationSnapshot | null> | null>(null);
  const [hasLegacyLocalData, setHasLegacyLocalData] = useState<boolean>(() =>
    hasImportableLegacyLocalData()
  );

  useEffect(() => {
    liveLocationRef.current = liveLocation;
  }, [liveLocation]);

  // Sync device preferences to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(DEVICE_PREFS_KEY, JSON.stringify(devicePrefs));
    } catch {
      // Storage quota fallback
    }
  }, [devicePrefs]);

  // Persist pending offline scan queue to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(PENDING_SCANS_KEY, JSON.stringify(pendingScans));
    } catch {
      // Storage quota fallback
    }
  }, [pendingScans]);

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
        setAccessStatus('unauthorized');
        setApprovedAdmins([]);
        setRawMembers([]);
        setMembersLoaded(false);
        setFirestoreSessions([]);
        setFirestoreRecords([]);
        setAttendanceLoaded(false);
        setDraftSession(null);
      } else {
        setAccessStatus('checking');
      }
    });
    return unsub;
  }, []);

  // Verify Approved Admins allowlist status (with offline cache fallback when mobile data is off)
  useEffect(() => {
    if (!authReady || !user) return;

    const emailLower = (user.email ?? '').trim().toLowerCase();
    if (!emailLower) {
      setAccessStatus('unauthorized');
      setRawMembers([]);
      setMembersLoaded(false);
      setFirestoreSessions([]);
      setFirestoreRecords([]);
      setAttendanceLoaded(false);
      setApprovedAdmins([]);
      return;
    }

    const offlineSnap = loadOfflineSnapshot();
    if (offlineSnap && offlineSnap.approvedEmail === emailLower) {
      setRawMembers((prev) => (prev.length > 0 ? prev : offlineSnap.members));
      setFirestoreSessions((prev) =>
        prev.length > 0 ? prev : offlineSnap.sessions
      );
      if (offlineSnap.groupName) {
        setCloudGroupName(offlineSnap.groupName);
      }
      if (offlineSnap.members.length > 0) {
        setMembersLoaded(true);
      }
    }

    if (emailLower === FOUNDING_OWNER_EMAIL) {
      setAccessStatus('approved');
      return;
    }

    if (!isOnline) {
      if (offlineSnap && offlineSnap.approvedEmail === emailLower) {
        setAccessStatus('approved');
      } else {
        setAccessStatus('unauthorized');
      }
      return;
    }

    setAccessStatus('checking');
    const selfRef = doc(db, 'approvedAdmins', emailLower);
    const unsubSelf = onSnapshot(
      selfRef,
      (snap) => {
        if (snap.exists()) {
          setAccessStatus('approved');
        } else if (!isOnline && offlineSnap && offlineSnap.approvedEmail === emailLower) {
          setAccessStatus('approved');
        } else {
          setAccessStatus('unauthorized');
          setRawMembers([]);
          setMembersLoaded(false);
          setFirestoreSessions([]);
          setFirestoreRecords([]);
          setAttendanceLoaded(false);
          setApprovedAdmins([]);
        }
      },
      () => {
        if (!isOnline && offlineSnap && offlineSnap.approvedEmail === emailLower) {
          setAccessStatus('approved');
        } else {
          setAccessStatus('unauthorized');
        }
      }
    );

    return () => unsubSelf();
  }, [authReady, user, authRefreshNonce, isOnline]);

  // Attach real-time Firestore listeners once authenticated, approved, and online
  useEffect(() => {
    if (!authReady || !user || accessStatus !== 'approved' || !isOnline) {
      return;
    }

    const emailLower = (user.email ?? '').trim().toLowerCase();
    if (emailLower === FOUNDING_OWNER_EMAIL && isOnline) {
      const ownerDocRef = doc(db, 'approvedAdmins', FOUNDING_OWNER_EMAIL);
      getDoc(ownerDocRef)
        .then((snap) => {
          const ownerLabel = user.displayName?.trim() || 'App Owner';
          if (!snap.exists()) {
            return setDoc(ownerDocRef, {
              email: FOUNDING_OWNER_EMAIL,
              name: ownerLabel,
              role: 'App Owner',
              addedByUid: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          const existingData = snap.data();
          if (
            existingData?.role !== 'App Owner' ||
            existingData?.name === 'Chairman / Owner'
          ) {
            return updateDoc(ownerDocRef, {
              name:
                existingData?.name && existingData.name !== 'Chairman / Owner'
                  ? existingData.name
                  : ownerLabel,
              role: 'App Owner',
              updatedAt: serverTimestamp(),
            });
          }
          return undefined;
        })
        .catch(() => {
          // Ignore silent background owner seed error
        });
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

    const unsubMembers = onSnapshot(
      membersQuery,
      (snap) => {
        const list: Member[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data.id ?? d.id),
            code: String(data.code ?? ''),
            name: String(data.name ?? ''),
            role: normalizeMemberRole(
              typeof data.role === 'string' ? data.role : DEFAULT_MEMBER_ROLE
            ),
            createdByUid: data.createdByUid ? String(data.createdByUid) : undefined,
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
            tambikeExempt: Boolean(data.tambikeExempt),
            tambikeExemptReason:
              typeof data.tambikeExemptReason === 'string'
                ? data.tambikeExemptReason
                : undefined,
            tambikeExemptedByUid:
              typeof data.tambikeExemptedByUid === 'string'
                ? data.tambikeExemptedByUid
                : undefined,
            tambikeExemptedAt: data.tambikeExemptedAt
              ? timestampToIso(data.tambikeExemptedAt)
              : undefined,
          };
        });
        setRawMembers(list);
        setMembersLoaded(true);
      },
      (err) => {
        if (!isWeakOrOfflineError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'members');
        }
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
            locationName:
              typeof data.locationName === 'string' && data.locationName.trim()
                ? data.locationName
                : undefined,
            latitude: typeof data.latitude === 'number' ? data.latitude : undefined,
            longitude: typeof data.longitude === 'number' ? data.longitude : undefined,
            locationAccuracy:
              typeof data.locationAccuracy === 'number'
                ? data.locationAccuracy
                : undefined,
            createdByUid: data.createdByUid ? String(data.createdByUid) : undefined,
            createdAt: timestampToIso(data.createdAt),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        setFirestoreSessions(list);
      },
      (err) => {
        if (!isWeakOrOfflineError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'sessions');
        }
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
            memberRole: normalizeMemberRole(
              typeof data.memberRole === 'string'
                ? data.memberRole
                : DEFAULT_MEMBER_ROLE
            ),
            method,
            locationName:
              typeof data.locationName === 'string' && data.locationName.trim()
                ? data.locationName
                : undefined,
            latitude: typeof data.latitude === 'number' ? data.latitude : undefined,
            longitude: typeof data.longitude === 'number' ? data.longitude : undefined,
            locationAccuracy:
              typeof data.locationAccuracy === 'number'
                ? data.locationAccuracy
                : undefined,
            loggedByUid: data.loggedByUid ? String(data.loggedByUid) : undefined,
            loggedByEmail: data.loggedByEmail ? String(data.loggedByEmail) : undefined,
            checkedInAt: timestampToIso(data.checkedInAt),
          };
        });
        setFirestoreRecords(list);
        setAttendanceLoaded(true);
      },
      (err) => {
        if (!isWeakOrOfflineError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'attendance');
        }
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
          setCloudSheetSettings({
            linkedSheetId:
              typeof data.linkedSheetId === 'string' ? data.linkedSheetId : undefined,
            linkedSheetTitle:
              typeof data.linkedSheetTitle === 'string' ? data.linkedSheetTitle : undefined,
            linkedSheetUrl:
              typeof data.linkedSheetUrl === 'string' ? data.linkedSheetUrl : undefined,
            appsScriptUrl:
              typeof data.appsScriptUrl === 'string' ? data.appsScriptUrl : undefined,
          });
        }
      },
      (err) => {
        if (!isWeakOrOfflineError(err)) {
          handleFirestoreError(err, OperationType.GET, 'settings/group');
        }
      }
    );

    const approvedAdminsQuery = query(
      collection(db, 'approvedAdmins'),
      orderBy('createdAt', 'asc'),
      limit(100)
    );

    const unsubAdmins = onSnapshot(
      approvedAdminsQuery,
      (snap) => {
        const list: ApprovedAdmin[] = snap.docs.map((d) => {
          const data = d.data();
          const docEmail = String(data.email ?? d.id).toLowerCase();
          const role: ApprovedAdmin['role'] =
            docEmail === FOUNDING_OWNER_EMAIL || data.role === 'App Owner'
              ? 'App Owner'
              : data.role === 'Chairman / BOD'
                ? 'Chairman / BOD'
                : 'Admin';
          return {
            email: docEmail,
            name: String(data.name ?? d.id),
            role,
            addedByUid: data.addedByUid ? String(data.addedByUid) : undefined,
            createdAt: timestampToIso(data.createdAt),
            updatedAt: data.updatedAt ? timestampToIso(data.updatedAt) : undefined,
          };
        });
        setApprovedAdmins(list);
      },
      (err) => {
        if (!isWeakOrOfflineError(err)) {
          handleFirestoreError(err, OperationType.LIST, 'approvedAdmins');
        }
      }
    );

    return () => {
      unsubMembers();
      unsubSessions();
      unsubAttendance();
      unsubSettings();
      unsubAdmins();
    };
  }, [accessStatus, authReady, isOnline, user]);

  // Persist lightweight offline snapshot whenever roster/sessions sync so Scan-Only Mode works without mobile data
  useEffect(() => {
    if (!user || accessStatus !== 'approved' || !membersLoaded) return;
    const emailLower = (user.email ?? '').trim().toLowerCase();
    if (!emailLower) return;
    saveOfflineSnapshot({
      approvedEmail: emailLower,
      uid: user.uid,
      groupName: cloudGroupName,
      members: rawMembers,
      sessions: firestoreSessions,
      updatedAt: new Date().toISOString(),
    });
  }, [
    accessStatus,
    cloudGroupName,
    firestoreSessions,
    membersLoaded,
    rawMembers,
    user,
  ]);

  // Hierarchy-sorted member roster: Chairman/BOD -> Admin -> Official Member -> Aspirant
  const members = useMemo(
    () => sortMembersByHierarchy(rawMembers),
    [rawMembers]
  );

  const userPendingScans = useMemo(() => {
    if (!user) return [];
    return pendingScans.filter((item) => item.loggedByUid === user.uid);
  }, [pendingScans, user]);

  // Merge Firestore sessions with any sessions held locally by queued offline scans
  const allKnownSessions = useMemo(() => {
    const byId = new Map<string, Session>();
    for (const s of firestoreSessions) {
      byId.set(s.id, s);
    }
    for (const p of userPendingScans) {
      if (!byId.has(p.session.id)) {
        byId.set(p.session.id, p.session);
      }
    }
    return Array.from(byId.values()).sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [firestoreSessions, userPendingScans]);

  // Merge Firestore records + pending offline queued scans
  const records = useMemo<AttendanceRecord[]>(() => {
    const existingIds = new Set(firestoreRecords.map((r) => r.id));
    const queuedRecords: AttendanceRecord[] = userPendingScans
      .filter((p) => !existingIds.has(p.id))
      .map((p) => ({
        id: p.id,
        sessionId: p.session.id,
        memberId: p.memberId,
        memberCode: p.memberCode,
        memberName: p.memberName,
        memberRole: p.memberRole,
        method: p.method,
        locationName: p.locationName,
        latitude: p.latitude,
        longitude: p.longitude,
        locationAccuracy: p.locationAccuracy,
        loggedByUid: p.loggedByUid,
        loggedByEmail: p.loggedByEmail,
        checkedInAt: p.queuedAt,
        pendingOffline: true,
      }));
    if (queuedRecords.length === 0) return firestoreRecords;
    return [...queuedRecords, ...firestoreRecords].sort((a, b) =>
      b.checkedInAt.localeCompare(a.checkedInAt)
    );
  }, [firestoreRecords, userPendingScans]);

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

  const recordedSessions = useMemo(() => {
    if (!attendanceLoaded && userPendingScans.length === 0) return allKnownSessions;
    const withRecords = new Set(records.map((r) => r.sessionId));
    return allKnownSessions.filter((s) => withRecords.has(s.id));
  }, [allKnownSessions, attendanceLoaded, records, userPendingScans.length]);

  const activeSession = useMemo<Session>(() => {
    if (draftSession) {
      const savedMatch = recordedSessions.find((s) => s.id === draftSession.id);
      if (savedMatch) return savedMatch;
      if (!devicePrefs.activeSessionId || devicePrefs.activeSessionId === draftSession.id) {
        return draftSession;
      }
    }
    if (devicePrefs.activeSessionId) {
      const found = recordedSessions.find((s) => s.id === devicePrefs.activeSessionId);
      if (found) return found;
    }
    return recordedSessions[0] ?? fallbackSession;
  }, [devicePrefs.activeSessionId, draftSession, fallbackSession, recordedSessions]);

  const displaySessions = useMemo(() => {
    if (draftSession && !recordedSessions.some((s) => s.id === draftSession.id)) {
      return [draftSession, ...recordedSessions];
    }
    return recordedSessions.length > 0 ? recordedSessions : [fallbackSession];
  }, [draftSession, fallbackSession, recordedSessions]);

  const settings: AppSettings = useMemo(
    () => ({
      groupName: draftGroupName ?? cloudGroupName,
      soundEnabled: devicePrefs.soundEnabled,
      vibrationEnabled: devicePrefs.vibrationEnabled,
      locationEnabled: devicePrefs.locationEnabled,
      theme: devicePrefs.theme,
      duplicateScanMode: devicePrefs.duplicateScanMode,
      scanOnlyWhenOffline: devicePrefs.scanOnlyWhenOffline,
      manualScanOnlyMode: devicePrefs.manualScanOnlyMode,
      linkedSheetId:
        cloudSheetSettings.linkedSheetId !== undefined
          ? cloudSheetSettings.linkedSheetId
          : devicePrefs.linkedSheetId,
      linkedSheetTitle:
        cloudSheetSettings.linkedSheetTitle !== undefined
          ? cloudSheetSettings.linkedSheetTitle
          : devicePrefs.linkedSheetTitle,
      linkedSheetUrl:
        cloudSheetSettings.linkedSheetUrl !== undefined
          ? cloudSheetSettings.linkedSheetUrl
          : devicePrefs.linkedSheetUrl,
      appsScriptUrl:
        cloudSheetSettings.appsScriptUrl !== undefined
          ? cloudSheetSettings.appsScriptUrl
          : devicePrefs.appsScriptUrl,
    }),
    [cloudGroupName, cloudSheetSettings, devicePrefs, draftGroupName]
  );

  const refreshCurrentLocation = useCallback(
    async (force = false): Promise<LocationSnapshot | null> => {
      if (!devicePrefs.locationEnabled) {
        const idle: LiveLocationState = { status: 'idle' };
        liveLocationRef.current = idle;
        setLiveLocation(idle);
        return null;
      }

      const cached = liveLocationRef.current;
      if (
        !force &&
        cached.status === 'ready' &&
        typeof cached.latitude === 'number' &&
        typeof cached.longitude === 'number' &&
        cached.updatedAt &&
        Date.now() - cached.updatedAt < LOCATION_CACHE_TTL_MS
      ) {
        if (!cached.locationName && isOnline) {
          const resolved = await reverseGeocodeCoordinates(
            cached.latitude,
            cached.longitude
          );
          if (resolved) {
            const enriched: LiveLocationState = {
              ...cached,
              locationName: resolved,
            };
            liveLocationRef.current = enriched;
            setLiveLocation(enriched);
            return {
              latitude: cached.latitude,
              longitude: cached.longitude,
              locationAccuracy: cached.accuracy,
              locationName: resolved,
            };
          }
        }
        return {
          latitude: cached.latitude,
          longitude: cached.longitude,
          locationAccuracy: cached.accuracy,
          locationName: cached.locationName,
        };
      }

      if (!force && locationPromiseRef.current) {
        return locationPromiseRef.current;
      }

      const task = (async (): Promise<LocationSnapshot | null> => {
        setLiveLocation((prev) => ({
          ...prev,
          status: 'locating',
          errorMessage: undefined,
        }));

        const res = await getCurrentDeviceLocation(5500);
        if (res.status !== 'ready' || !res.snapshot) {
          const failedState: LiveLocationState = {
            status: res.status,
            errorMessage: res.errorMessage,
            updatedAt: Date.now(),
          };
          liveLocationRef.current = failedState;
          setLiveLocation(failedState);
          return null;
        }

        const baseSnapshot = res.snapshot;
        let placeName: string | undefined;
        if (typeof navigator === 'undefined' || navigator.onLine) {
          const geocoded = await Promise.race([
            reverseGeocodeCoordinates(baseSnapshot.latitude, baseSnapshot.longitude),
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2200)),
          ]);
          if (geocoded) {
            placeName = geocoded;
          }
        }

        const nextState: LiveLocationState = {
          status: 'ready',
          latitude: baseSnapshot.latitude,
          longitude: baseSnapshot.longitude,
          accuracy: baseSnapshot.locationAccuracy,
          locationName: placeName,
          updatedAt: Date.now(),
        };
        liveLocationRef.current = nextState;
        setLiveLocation(nextState);

        return {
          ...baseSnapshot,
          locationName: placeName,
        };
      })();

      locationPromiseRef.current = task;
      try {
        return await task;
      } finally {
        if (locationPromiseRef.current === task) {
          locationPromiseRef.current = null;
        }
      }
    },
    [devicePrefs.locationEnabled, isOnline]
  );

  // Auto-promote Aspirants to Official Member once they attend 2 distinct Tambikes
  useEffect(() => {
    if (!user || accessStatus !== 'approved' || !attendanceLoaded || !isOnline) return;

    for (const member of members) {
      if (!isAspirantRole(member.role)) {
        inFlightPromoRef.current.delete(member.id);
        completedPromoRef.current.delete(member.id);
        continue;
      }

      if (
        inFlightPromoRef.current.has(member.id) ||
        completedPromoRef.current.has(member.id)
      ) {
        continue;
      }

      const attendedTambikes = getAspirantTambikeCount(
        member.id,
        displaySessions,
        records
      );
      if (attendedTambikes >= ASPIRANT_TARGET_TAMBIKES) {
        inFlightPromoRef.current.add(member.id);
        updateDoc(doc(db, 'members', member.id), {
          role: DEFAULT_MEMBER_ROLE,
          updatedAt: serverTimestamp(),
        })
          .then(() => {
            inFlightPromoRef.current.delete(member.id);
            completedPromoRef.current.add(member.id);
          })
          .catch((err) => {
            inFlightPromoRef.current.delete(member.id);
            if (!isWeakOrOfflineError(err)) {
              handleFirestoreError(err, OperationType.UPDATE, `members/${member.id}`);
            }
          });
      }
    }
  }, [attendanceLoaded, displaySessions, isOnline, members, records, user]);

  // Ensure a session document exists in Firestore before logging attendance to it
  const ensureSessionDocument = useCallback(
    async (
      targetSession: Session,
      ownerUid: string,
      locationSnapshot?: LocationSnapshot | null
    ): Promise<void> => {
      const mergedLocation: LocationSnapshot | undefined = locationSnapshot
        ? locationSnapshot
        : typeof targetSession.latitude === 'number' &&
            typeof targetSession.longitude === 'number'
          ? {
              latitude: targetSession.latitude,
              longitude: targetSession.longitude,
              locationAccuracy: targetSession.locationAccuracy,
              locationName: targetSession.locationName,
            }
          : targetSession.locationName
            ? {
                latitude: 0,
                longitude: 0,
                locationName: targetSession.locationName,
              }
            : undefined;

      const locFields =
        mergedLocation &&
        (typeof mergedLocation.latitude === 'number' &&
        typeof mergedLocation.longitude === 'number' &&
        (locationSnapshot ||
          typeof targetSession.latitude === 'number'))
          ? buildFirestoreLocationFields(mergedLocation)
          : targetSession.locationName
            ? { locationName: targetSession.locationName.slice(0, 200) }
            : {};

      const existing = firestoreSessions.find((s) => s.id === targetSession.id);
      const sessionRef = doc(db, 'sessions', targetSession.id);

      if (existing) {
        const needsCoords =
          existing.latitude === undefined &&
          typeof locFields.latitude === 'number';
        const needsName =
          !existing.locationName &&
          typeof locFields.locationName === 'string';
        if (needsCoords || needsName) {
          await updateDoc(sessionRef, {
            ...locFields,
            updatedAt: serverTimestamp(),
          });
        }
        return;
      }

      const snap = await getDoc(sessionRef);
      if (snap.exists()) {
        const data = snap.data();
        const needsCoords =
          data.latitude === undefined && typeof locFields.latitude === 'number';
        const needsName =
          !data.locationName && typeof locFields.locationName === 'string';
        if (needsCoords || needsName) {
          await updateDoc(sessionRef, {
            ...locFields,
            updatedAt: serverTimestamp(),
          });
        }
        return;
      }

      await setDoc(sessionRef, {
        id: targetSession.id,
        name: targetSession.name.slice(0, 160),
        date: targetSession.date,
        eventType: targetSession.eventType,
        finalized: Boolean(targetSession.finalized),
        ...locFields,
        createdByUid: ownerUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    },
    [firestoreSessions]
  );

  // Flush locally queued offline scans to Firestore
  const flushPendingScans = useCallback(async (): Promise<number> => {
    if (!user || flushingRef.current) return 0;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;

    const toFlush = pendingScans.filter((item) => item.loggedByUid === user.uid);
    if (toFlush.length === 0) return 0;

    flushingRef.current = true;
    setIsFlushingQueue(true);
    setQueueSyncError('');

    let syncedCount = 0;

    try {
      for (const item of toFlush) {
        // Skip if member was deleted while offline
        if (membersLoaded && !rawMembers.some((m) => m.id === item.memberId)) {
          setPendingScans((prev) => prev.filter((p) => p.id !== item.id));
          continue;
        }

        try {
          let resolvedLocationName = item.locationName;
          if (
            !resolvedLocationName &&
            typeof item.latitude === 'number' &&
            typeof item.longitude === 'number'
          ) {
            const geocoded = await reverseGeocodeCoordinates(
              item.latitude,
              item.longitude
            );
            if (geocoded) {
              resolvedLocationName = geocoded;
            }
          }

          const itemLocation: LocationSnapshot | null =
            typeof item.latitude === 'number' &&
            typeof item.longitude === 'number'
              ? {
                  latitude: item.latitude,
                  longitude: item.longitude,
                  locationAccuracy: item.locationAccuracy,
                  locationName: resolvedLocationName,
                }
              : null;

          await withWeakSignalTimeout(
            (async () => {
              await ensureSessionDocument(item.session, user.uid, itemLocation);
              const attRef = doc(db, 'attendance', item.id);
              const existingSnap = await getDoc(attRef);
              if (!existingSnap.exists()) {
                await setDoc(attRef, {
                  id: item.id,
                  sessionId: item.session.id,
                  memberId: item.memberId,
                  memberCode: item.memberCode.slice(0, 40),
                  memberName: item.memberName.slice(0, 120),
                  memberRole: normalizeMemberRole(item.memberRole).slice(0, 80),
                  method: item.method,
                  ...buildFirestoreLocationFields(itemLocation ?? undefined),
                  loggedByUid: user.uid,
                  loggedByEmail: (user.email || item.loggedByEmail).slice(0, 160),
                  checkedInAt: serverTimestamp(),
                });
              }
            })(),
            6500
          );

          syncedCount++;
          setPendingScans((prev) => prev.filter((p) => p.id !== item.id));
        } catch (err) {
          if (isWeakOrOfflineError(err)) {
            setQueueSyncError(
              'Signal is still weak — remaining queued scans will sync automatically when stable.'
            );
            break;
          }
          handleFirestoreError(err, OperationType.CREATE, `attendance/${item.id}`);
        }
      }
      return syncedCount;
    } finally {
      flushingRef.current = false;
      setIsFlushingQueue(false);
    }
  }, [ensureSessionDocument, membersLoaded, pendingScans, rawMembers, user]);

  // Auto-flush queued scans when returning online or signing in online
  useEffect(() => {
    if (!user || !isOnline || userPendingScans.length === 0) return;
    flushPendingScans();
  }, [flushPendingScans, isOnline, user, userPendingScans.length]);

  const addMember = useCallback(
    async (input: {
      name: string;
      role?: string;
      code?: string;
      tambikeExempt?: boolean;
      tambikeExemptReason?: string;
    }) => {
      const cleanName = input.name.trim().slice(0, 120);
      if (!cleanName || !user) return null;

      const id = generateId();
      const cleanCode = (input.code?.trim() || id).slice(0, 40);
      const cleanRole = normalizeMemberRole(input.role).slice(0, 80);
      const isExempt = Boolean(input.tambikeExempt);
      const cleanExemptReason = isExempt
        ? (input.tambikeExemptReason?.trim() || 'Excused').slice(0, 160)
        : '';

      const docPayload: Record<string, unknown> = {
        id,
        code: cleanCode,
        name: cleanName,
        role: cleanRole,
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (isExempt) {
        docPayload.tambikeExempt = true;
        docPayload.tambikeExemptReason = cleanExemptReason;
        docPayload.tambikeExemptedByUid = user.uid;
        docPayload.tambikeExemptedAt = serverTimestamp();
      }

      try {
        await setDoc(doc(db, 'members', id), docPayload);
        return {
          id,
          code: cleanCode,
          name: cleanName,
          role: cleanRole,
          createdByUid: user.uid,
          createdAt: new Date().toISOString(),
          ...(isExempt
            ? {
                tambikeExempt: true,
                tambikeExemptReason: cleanExemptReason,
                tambikeExemptedByUid: user.uid,
              }
            : {}),
        } satisfies Member;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `members/${id}`);
      }
    },
    [user]
  );

  const bulkAddMembers = useCallback(
    async (rawText: string): Promise<number> => {
      if (!user) return 0;
      const lines = rawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) return 0;

      const additions = lines
        .map((line) => {
          const parts = line.split(',').map((p) => p.trim());
          const name = (parts[0] ?? '').slice(0, 120);
          if (!name) return null;
          const role = normalizeMemberRole(parts[1]).slice(0, 80);
          const id = generateId();
          const code = (parts[2] || id).slice(0, 40);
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
    [user]
  );

  const updateMember = useCallback(
    async (
      id: string,
      patch: Partial<
        Pick<
          Member,
          'name' | 'role' | 'code' | 'tambikeExempt' | 'tambikeExemptReason'
        >
      >
    ) => {
      const existing = rawMembers.find((m) => m.id === id);
      if (!existing) return;
      const nextName =
        patch.name !== undefined
          ? (patch.name.trim() || existing.name).slice(0, 120)
          : existing.name;
      const nextRole =
        patch.role !== undefined
          ? normalizeMemberRole(patch.role).slice(0, 80)
          : existing.role;
      const nextCode =
        patch.code !== undefined
          ? (patch.code.trim() || existing.code).slice(0, 40)
          : existing.code;

      const updatePayload: Record<string, unknown> = {
        name: nextName,
        role: nextRole,
        code: nextCode,
        updatedAt: serverTimestamp(),
      };

      const exemptFieldProvided =
        patch.tambikeExempt !== undefined ||
        patch.tambikeExemptReason !== undefined;
      if (exemptFieldProvided && user) {
        const nextExempt =
          patch.tambikeExempt !== undefined
            ? Boolean(patch.tambikeExempt)
            : Boolean(existing.tambikeExempt);
        const nextReason = nextExempt
          ? (
              patch.tambikeExemptReason ??
              existing.tambikeExemptReason ??
              ''
            )
              .trim()
              .slice(0, 160) || 'Excused'
          : '';
        const prevExempt = Boolean(existing.tambikeExempt);
        const prevReason = (existing.tambikeExemptReason ?? '').trim();

        if (nextExempt !== prevExempt || nextReason !== prevReason) {
          updatePayload.tambikeExempt = nextExempt;
          updatePayload.tambikeExemptReason = nextReason;
          updatePayload.tambikeExemptedByUid = user.uid;
          updatePayload.tambikeExemptedAt = serverTimestamp();
        }
      }

      try {
        await updateDoc(doc(db, 'members', id), updatePayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `members/${id}`);
      }
    },
    [rawMembers, user]
  );

  const setMemberTambikeExempt = useCallback(
    async (memberId: string, exempt: boolean, reason?: string) => {
      if (!user) return;
      const cleanReason = exempt
        ? (reason?.trim() || 'Excused').slice(0, 160)
        : '';
      try {
        await updateDoc(doc(db, 'members', memberId), {
          tambikeExempt: exempt,
          tambikeExemptReason: cleanReason,
          tambikeExemptedByUid: user.uid,
          tambikeExemptedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `members/${memberId}`);
      }
    },
    [user]
  );

  const deleteMember = useCallback(async (id: string) => {
    setPendingScans((prev) => prev.filter((p) => p.memberId !== id));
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

      const newDraft: Session = {
        id,
        name: cleanName,
        date: targetDate,
        eventType,
        finalized: false,
        createdByUid: user.uid,
        createdAt: new Date().toISOString(),
      };
      setDraftSession(newDraft);
      setDevicePrefs((prev) => ({ ...prev, activeSessionId: id }));
      return newDraft;
    },
    [user]
  );

  const selectOrCreateEventSession = useCallback(
    async (eventType: 'long-ride' | 'tambike', date?: string) => {
      if (!user) return;
      const targetDate = date || todayIsoDate();
      const existing = recordedSessions.find(
        (s) => s.eventType === eventType && s.date === targetDate
      );
      if (existing) {
        setDraftSession(null);
        setDevicePrefs((prev) => ({ ...prev, activeSessionId: existing.id }));
        return;
      }

      const id = `${eventType}-${targetDate}`;
      setDraftSession({
        id,
        name: defaultEventSessionName(eventType, targetDate).slice(0, 160),
        date: targetDate,
        eventType,
        finalized: false,
        createdByUid: user.uid,
        createdAt: new Date().toISOString(),
      });
      setDevicePrefs((prev) => ({ ...prev, activeSessionId: id }));
    },
    [recordedSessions, user]
  );

  const toggleSessionFinalized = useCallback(
    async (sessionId: string) => {
      const target = firestoreSessions.find((s) => s.id === sessionId);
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
    [firestoreSessions]
  );

  const setActiveSession = useCallback((sessionId: string) => {
    setDraftSession(null);
    setDevicePrefs((prev) => ({ ...prev, activeSessionId: sessionId }));
  }, []);

  const deleteSession = useCallback(
    async (sessionId: string) => {
      setPendingScans((prev) => prev.filter((p) => p.session.id !== sessionId));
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

        setDraftSession((prev) => (prev?.id === sessionId ? null : prev));
        setDevicePrefs((prev) => {
          if (prev.activeSessionId !== sessionId) return prev;
          const remaining = recordedSessions.filter((s) => s.id !== sessionId);
          return { ...prev, activeSessionId: remaining[0]?.id };
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `sessions/${sessionId}`);
      }
    },
    [recordedSessions]
  );

  const logAttendance = useCallback(
    async (
      member: Member,
      sessionId: string,
      method: CheckInMethod,
      overrideSession?: Session
    ): Promise<{
      status: 'success' | 'duplicate';
      record: AttendanceRecord;
      scanCount?: number;
      duplicateScope?: 'session' | 'day';
      duplicateSessionName?: string;
      queuedOffline?: boolean;
      promotedToOfficial?: boolean;
    }> => {
      if (!user) {
        throw new Error('Admin sign-in is required to log attendance.');
      }

      const targetSession =
        overrideSession ??
        displaySessions.find((s) => s.id === sessionId) ??
        activeSession;

      const scanMode = devicePrefs.duplicateScanMode;
      const existingSessionRecords = records.filter(
        (r) => r.sessionId === targetSession.id && r.memberId === member.id
      );

      if (scanMode === 'block-day') {
        const sessionDateById = new Map(displaySessions.map((s) => [s.id, s.date]));
        const sessionNameById = new Map(displaySessions.map((s) => [s.id, s.name]));
        const sameDayMatch = records.find(
          (r) =>
            r.memberId === member.id &&
            sessionDateById.get(r.sessionId) === targetSession.date
        );
        if (sameDayMatch) {
          return {
            status: 'duplicate',
            record: sameDayMatch,
            duplicateScope:
              sameDayMatch.sessionId === targetSession.id ? 'session' : 'day',
            duplicateSessionName: sessionNameById.get(sameDayMatch.sessionId),
          };
        }
      }

      const baseAttendanceId = `${targetSession.id}_${member.id}`.slice(0, 128);
      if (scanMode !== 'allow' && existingSessionRecords.length > 0) {
        return {
          status: 'duplicate',
          record: existingSessionRecords[0],
          duplicateScope: 'session',
        };
      }

      let attendanceId = baseAttendanceId;
      if (scanMode === 'allow' && existingSessionRecords.length > 0) {
        const suffix = `${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 6)}`;
        attendanceId = `${baseAttendanceId}_${suffix}`.slice(0, 128);
      }

      const adminEmail = (user.email || 'admin@passcheck.local').slice(0, 160);
      const memberRole = normalizeMemberRole(member.role).slice(0, 80);

      // Determine whether this Tambike check-in promotes an Aspirant to Official Member
      let promotedToOfficial = false;
      if (isAspirantRole(member.role) && targetSession.eventType === 'tambike') {
        const prevTambikeCount = getAspirantTambikeCount(
          member.id,
          displaySessions,
          records
        );
        const alreadyAttendedThisSession = existingSessionRecords.length > 0;
        const nextTambikeCount = alreadyAttendedThisSession
          ? prevTambikeCount
          : prevTambikeCount + 1;
        if (nextTambikeCount >= ASPIRANT_TARGET_TAMBIKES) {
          promotedToOfficial = true;
        }
      }

      // Capture GPS location automatically when enabled
      let locationSnapshot: LocationSnapshot | null = null;
      if (devicePrefs.locationEnabled) {
        const cachedLoc = liveLocationRef.current;
        if (
          cachedLoc.status === 'ready' &&
          typeof cachedLoc.latitude === 'number' &&
          typeof cachedLoc.longitude === 'number' &&
          cachedLoc.updatedAt &&
          Date.now() - cachedLoc.updatedAt < LOCATION_CACHE_TTL_MS
        ) {
          locationSnapshot = {
            latitude: cachedLoc.latitude,
            longitude: cachedLoc.longitude,
            locationAccuracy: cachedLoc.accuracy,
            locationName: cachedLoc.locationName,
          };
        } else if (cachedLoc.status !== 'denied') {
          locationSnapshot = await Promise.race([
            refreshCurrentLocation(false),
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2600)),
          ]);
        }
      }

      const locFields = buildFirestoreLocationFields(locationSnapshot ?? undefined);

      const queueLocally = (): {
        status: 'success';
        record: AttendanceRecord;
        scanCount: number;
        queuedOffline: true;
        promotedToOfficial: boolean;
      } => {
        const nowIso = new Date().toISOString();
        const sessionWithLocation: Session = {
          ...targetSession,
          createdByUid: targetSession.createdByUid || user.uid,
          ...(targetSession.latitude === undefined && locationSnapshot
            ? {
                latitude: locationSnapshot.latitude,
                longitude: locationSnapshot.longitude,
                locationAccuracy: locationSnapshot.locationAccuracy,
              }
            : {}),
          ...(!targetSession.locationName && locationSnapshot?.locationName
            ? { locationName: locationSnapshot.locationName }
            : {}),
        };
        const item: PendingScanItem = {
          id: attendanceId,
          session: sessionWithLocation,
          memberId: member.id,
          memberCode: member.code.slice(0, 40),
          memberName: member.name.slice(0, 120),
          memberRole,
          method,
          ...(locationSnapshot
            ? {
                latitude: locationSnapshot.latitude,
                longitude: locationSnapshot.longitude,
                locationAccuracy: locationSnapshot.locationAccuracy,
                locationName: locationSnapshot.locationName,
              }
            : {}),
          loggedByUid: user.uid,
          loggedByEmail: adminEmail,
          queuedAt: nowIso,
        };
        setPendingScans((prev) => {
          if (prev.some((p) => p.id === item.id)) return prev;
          return [item, ...prev];
        });
        setDraftSession((prev) => (prev?.id === targetSession.id ? null : prev));

        return {
          status: 'success',
          record: {
            id: attendanceId,
            sessionId: targetSession.id,
            memberId: member.id,
            memberCode: member.code,
            memberName: member.name,
            memberRole,
            method,
            ...(locationSnapshot
              ? {
                  latitude: locationSnapshot.latitude,
                  longitude: locationSnapshot.longitude,
                  locationAccuracy: locationSnapshot.locationAccuracy,
                  locationName: locationSnapshot.locationName,
                }
              : {}),
            loggedByUid: user.uid,
            loggedByEmail: adminEmail,
            checkedInAt: nowIso,
            pendingOffline: true,
          },
          scanCount: existingSessionRecords.length + 1,
          queuedOffline: true,
          promotedToOfficial,
        };
      };

      // Immediately queue locally when device is offline
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return queueLocally();
      }

      const attRef = doc(db, 'attendance', attendanceId);
      try {
        const result = await withWeakSignalTimeout(
          (async () => {
            await ensureSessionDocument(targetSession, user.uid, locationSnapshot);

            if (scanMode !== 'allow') {
              const snap = await getDoc(attRef);
              if (snap.exists()) {
                const data = snap.data();
                const existingRecord: AttendanceRecord = {
                  id: attendanceId,
                  sessionId: String(data.sessionId ?? targetSession.id),
                  memberId: String(data.memberId ?? member.id),
                  memberCode: String(data.memberCode ?? member.code),
                  memberName: String(data.memberName ?? member.name),
                  memberRole: normalizeMemberRole(
                    typeof data.memberRole === 'string'
                      ? data.memberRole
                      : member.role
                  ),
                  method:
                    data.method === 'qr-camera' ||
                    data.method === 'qr-image' ||
                    data.method === 'manual'
                      ? data.method
                      : method,
                  locationName:
                    typeof data.locationName === 'string'
                      ? data.locationName
                      : undefined,
                  latitude:
                    typeof data.latitude === 'number' ? data.latitude : undefined,
                  longitude:
                    typeof data.longitude === 'number' ? data.longitude : undefined,
                  locationAccuracy:
                    typeof data.locationAccuracy === 'number'
                      ? data.locationAccuracy
                      : undefined,
                  loggedByUid: data.loggedByUid ? String(data.loggedByUid) : undefined,
                  loggedByEmail: data.loggedByEmail
                    ? String(data.loggedByEmail)
                    : undefined,
                  checkedInAt: timestampToIso(data.checkedInAt),
                };
                return {
                  status: 'duplicate' as const,
                  record: existingRecord,
                  duplicateScope: 'session' as const,
                };
              }
            }

            await setDoc(attRef, {
              id: attendanceId,
              sessionId: targetSession.id,
              memberId: member.id,
              memberCode: member.code.slice(0, 40),
              memberName: member.name.slice(0, 120),
              memberRole,
              method,
              ...locFields,
              loggedByUid: user.uid,
              loggedByEmail: adminEmail,
              checkedInAt: serverTimestamp(),
            });

            if (promotedToOfficial) {
              inFlightPromoRef.current.add(member.id);
              try {
                await updateDoc(doc(db, 'members', member.id), {
                  role: DEFAULT_MEMBER_ROLE,
                  updatedAt: serverTimestamp(),
                });
                completedPromoRef.current.add(member.id);
              } finally {
                inFlightPromoRef.current.delete(member.id);
              }
            }

            setDraftSession((prev) => (prev?.id === targetSession.id ? null : prev));

            const newRecord: AttendanceRecord = {
              id: attendanceId,
              sessionId: targetSession.id,
              memberId: member.id,
              memberCode: member.code,
              memberName: member.name,
              memberRole,
              method,
              ...(locationSnapshot
                ? {
                    latitude: locationSnapshot.latitude,
                    longitude: locationSnapshot.longitude,
                    locationAccuracy: locationSnapshot.locationAccuracy,
                    locationName: locationSnapshot.locationName,
                  }
                : {}),
              loggedByUid: user.uid,
              loggedByEmail: adminEmail,
              checkedInAt: new Date().toISOString(),
            };
            return {
              status: 'success' as const,
              record: newRecord,
              scanCount: existingSessionRecords.length + 1,
              promotedToOfficial,
            };
          })()
        );
        return result;
      } catch (err) {
        if (isWeakOrOfflineError(err)) {
          return queueLocally();
        }
        handleFirestoreError(err, OperationType.CREATE, `attendance/${attendanceId}`);
      }
    },
    [
      activeSession,
      devicePrefs.duplicateScanMode,
      devicePrefs.locationEnabled,
      displaySessions,
      ensureSessionDocument,
      records,
      refreshCurrentLocation,
      user,
    ]
  );

  const removeAttendanceRecord = useCallback(
    async (recordId: string) => {
      const targetPending = pendingScans.find((p) => p.id === recordId);
      if (targetPending) {
        setPendingScans((prev) => prev.filter((p) => p.id !== recordId));
        const remainingForSession = records.some(
          (r) => r.sessionId === targetPending.session.id && r.id !== recordId
        );
        if (!remainingForSession && activeSession.id === targetPending.session.id) {
          setDraftSession(targetPending.session);
        }
        return;
      }

      const targetRec = firestoreRecords.find((r) => r.id === recordId);
      try {
        await deleteDoc(doc(db, 'attendance', recordId));
        if (targetRec) {
          const remainingForSession = records.some(
            (r) => r.sessionId === targetRec.sessionId && r.id !== recordId
          );
          if (!remainingForSession) {
            const emptySess = firestoreSessions.find(
              (s) => s.id === targetRec.sessionId
            );
            if (emptySess && activeSession.id === emptySess.id) {
              setDraftSession(emptySess);
            }
            await deleteDoc(doc(db, 'sessions', targetRec.sessionId));
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `attendance/${recordId}`);
      }
    },
    [activeSession.id, firestoreRecords, firestoreSessions, pendingScans, records]
  );

  const switchAttendanceEvent = useCallback(
    async (input: {
      recordId: string;
      member: Member;
      toEventType: 'long-ride' | 'tambike';
      date: string;
      method: CheckInMethod;
    }) => {
      if (!user) return null;
      const targetId = `${input.toEventType}-${input.date}`;
      const existingTarget = recordedSessions.find(
        (s) => s.eventType === input.toEventType && s.date === input.date
      );
      const targetSession: Session = existingTarget ?? {
        id: targetId,
        name: defaultEventSessionName(input.toEventType, input.date).slice(0, 160),
        date: input.date,
        eventType: input.toEventType,
        finalized: false,
        createdByUid: user.uid,
        createdAt: new Date().toISOString(),
      };

      await removeAttendanceRecord(input.recordId);
      setDraftSession(existingTarget ? null : targetSession);
      setDevicePrefs((prev) => ({ ...prev, activeSessionId: targetSession.id }));
      return logAttendance(input.member, targetSession.id, input.method, targetSession);
    },
    [logAttendance, recordedSessions, removeAttendanceRecord, user]
  );

  const clearSessionLogs = useCallback(
    async (sessionId: string) => {
      setPendingScans((prev) => prev.filter((p) => p.session.id !== sessionId));
      try {
        const attSnap = await getDocs(
          query(
            collection(db, 'attendance'),
            where('sessionId', '==', sessionId),
            limit(400)
          )
        );
        const batch = writeBatch(db);
        attSnap.docs.forEach((d) => batch.delete(d.ref));
        batch.delete(doc(db, 'sessions', sessionId));
        await batch.commit();

        const clearedSess = firestoreSessions.find((s) => s.id === sessionId);
        if (clearedSess && activeSession.id === sessionId) {
          setDraftSession(clearedSess);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `attendance`);
      }
    },
    [activeSession.id, firestoreSessions]
  );

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      const hasLocalOrSheetPatch =
        patch.soundEnabled !== undefined ||
        patch.vibrationEnabled !== undefined ||
        patch.locationEnabled !== undefined ||
        patch.theme !== undefined ||
        patch.duplicateScanMode !== undefined ||
        patch.scanOnlyWhenOffline !== undefined ||
        patch.manualScanOnlyMode !== undefined ||
        patch.linkedSheetId !== undefined ||
        patch.linkedSheetTitle !== undefined ||
        patch.linkedSheetUrl !== undefined ||
        patch.appsScriptUrl !== undefined;

      if (hasLocalOrSheetPatch) {
        setDevicePrefs((prev) => ({
          ...prev,
          soundEnabled: patch.soundEnabled ?? prev.soundEnabled,
          vibrationEnabled: patch.vibrationEnabled ?? prev.vibrationEnabled,
          locationEnabled: patch.locationEnabled ?? prev.locationEnabled,
          theme: patch.theme ?? prev.theme,
          duplicateScanMode: patch.duplicateScanMode ?? prev.duplicateScanMode,
          scanOnlyWhenOffline:
            patch.scanOnlyWhenOffline ?? prev.scanOnlyWhenOffline,
          manualScanOnlyMode:
            patch.manualScanOnlyMode ?? prev.manualScanOnlyMode,
          linkedSheetId:
            patch.linkedSheetId !== undefined ? patch.linkedSheetId : prev.linkedSheetId,
          linkedSheetTitle:
            patch.linkedSheetTitle !== undefined
              ? patch.linkedSheetTitle
              : prev.linkedSheetTitle,
          linkedSheetUrl:
            patch.linkedSheetUrl !== undefined ? patch.linkedSheetUrl : prev.linkedSheetUrl,
          appsScriptUrl:
            patch.appsScriptUrl !== undefined ? patch.appsScriptUrl : prev.appsScriptUrl,
        }));
      }

      const hasCloudSheetPatch =
        patch.linkedSheetId !== undefined ||
        patch.linkedSheetTitle !== undefined ||
        patch.linkedSheetUrl !== undefined ||
        patch.appsScriptUrl !== undefined;

      if (hasCloudSheetPatch && user) {
        const nextSheetState = {
          linkedSheetId: (
            patch.linkedSheetId !== undefined
              ? patch.linkedSheetId
              : cloudSheetSettings.linkedSheetId ?? devicePrefs.linkedSheetId ?? ''
          ).slice(0, 200),
          linkedSheetTitle: (
            patch.linkedSheetTitle !== undefined
              ? patch.linkedSheetTitle
              : cloudSheetSettings.linkedSheetTitle ?? devicePrefs.linkedSheetTitle ?? ''
          ).slice(0, 200),
          linkedSheetUrl: (
            patch.linkedSheetUrl !== undefined
              ? patch.linkedSheetUrl
              : cloudSheetSettings.linkedSheetUrl ?? devicePrefs.linkedSheetUrl ?? ''
          ).slice(0, 500),
          appsScriptUrl: (
            patch.appsScriptUrl !== undefined
              ? patch.appsScriptUrl
              : cloudSheetSettings.appsScriptUrl ?? devicePrefs.appsScriptUrl ?? ''
          ).slice(0, 500),
        };
        setCloudSheetSettings(nextSheetState);
        const safeGroupName =
          (draftGroupName ?? cloudGroupName).trim().slice(0, 120) || 'Boys of Samu';

        setDoc(
          doc(db, 'settings', 'group'),
          {
            groupName: safeGroupName,
            ...nextSheetState,
            updatedByUid: user.uid,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch((err) => {
          handleFirestoreError(err, OperationType.WRITE, 'settings/group');
        });
      }

      if (patch.groupName !== undefined) {
        const raw = patch.groupName;
        setDraftGroupName(raw);

        if (groupSaveTimerRef.current !== null) {
          window.clearTimeout(groupSaveTimerRef.current);
        }

        const trimmed = raw.trim().slice(0, 120);
        if (trimmed.length >= 1 && user) {
          groupSaveTimerRef.current = window.setTimeout(async () => {
            try {
              await setDoc(
                doc(db, 'settings', 'group'),
                {
                  groupName: trimmed,
                  updatedByUid: user.uid,
                  updatedAt: serverTimestamp(),
                },
                { merge: true }
              );
              setDraftGroupName(null);
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, 'settings/group');
            }
          }, 500);
        }
      }
    },
    [
      cloudGroupName,
      cloudSheetSettings.appsScriptUrl,
      cloudSheetSettings.linkedSheetId,
      cloudSheetSettings.linkedSheetTitle,
      cloudSheetSettings.linkedSheetUrl,
      devicePrefs.appsScriptUrl,
      devicePrefs.linkedSheetId,
      devicePrefs.linkedSheetTitle,
      devicePrefs.linkedSheetUrl,
      draftGroupName,
      user,
    ]
  );

  const loadSampleGroup = useCallback(async () => {
    if (!user) return;
    const sampleMembers: Array<{ name: string; role: string }> = [
      { name: 'Elena Rostova', role: 'Chairman / BOD' },
      { name: 'Marcus Vance', role: 'Admin' },
      { name: 'Priya Nair', role: 'Official Member' },
      { name: 'Devon Brooks', role: 'Official Member' },
      { name: 'Sofia Alvarez', role: 'Aspirant' },
    ];
    const existingNames = new Set(rawMembers.map((m) => m.name.toLowerCase()));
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
          code: id.slice(0, 40),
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
  }, [rawMembers, user]);

  const signOutAdmin = useCallback(async () => {
    clearCachedAccessToken();
    clearOfflineSnapshot();
    setDevicePrefs((prev) => ({ ...prev, manualScanOnlyMode: false }));
    await auth.signOut();
  }, []);

  const recheckAdminAccess = useCallback(async () => {
    const refreshed = await refreshAdminAuthUser();
    if (refreshed) {
      setUser(refreshed);
      setAuthRefreshNonce((n) => n + 1);
    }
  }, []);

  const addApprovedAdmin = useCallback(
    async (input: {
      email: string;
      name: string;
      role: 'App Owner' | 'Chairman / BOD' | 'Admin';
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!user) return { ok: false, error: 'Sign in required.' };
      const cleanEmail = input.email.trim().toLowerCase();
      if (!EMAIL_KEY_RE.test(cleanEmail) || cleanEmail.length > 160) {
        return { ok: false, error: 'Enter a valid email address.' };
      }
      const cleanName = (input.name.trim() || cleanEmail.split('@')[0]).slice(0, 120);
      try {
        const ref = doc(db, 'approvedAdmins', cleanEmail);
        const existingSnap = await getDoc(ref);
        if (existingSnap.exists()) {
          await updateDoc(ref, {
            name: cleanName,
            role: input.role,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            email: cleanEmail,
            name: cleanName,
            role: input.role,
            addedByUid: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to save approved admin.',
        };
      }
    },
    [user]
  );

  const removeApprovedAdmin = useCallback(
    async (email: string): Promise<{ ok: boolean; error?: string }> => {
      if (!user) return { ok: false, error: 'Sign in required.' };
      const cleanEmail = email.trim().toLowerCase();
      if (cleanEmail === FOUNDING_OWNER_EMAIL) {
        return { ok: false, error: 'The founding owner account cannot be removed.' };
      }
      if (cleanEmail === (user.email ?? '').trim().toLowerCase()) {
        return { ok: false, error: 'You cannot remove your own currently signed-in account.' };
      }
      try {
        await deleteDoc(doc(db, 'approvedAdmins', cleanEmail));
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to remove admin.',
        };
      }
    },
    [user]
  );

  // JSON Backup & Legacy Local-to-Cloud Import
  const exportBackupJson = useCallback(() => {
    const payload = {
      members,
      sessions: allKnownSessions,
      records,
      activeSessionId: activeSession.id,
      settings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    void downloadBlob(blob, `passcheck-backup-${todayIsoDate()}.json`);
  }, [activeSession.id, allKnownSessions, members, records, settings]);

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
            code: String(m.code || validId).slice(0, 40),
            name: m.name.trim().slice(0, 120),
            role: normalizeMemberRole(m.role).slice(0, 80),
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
            memberRole: normalizeMemberRole(r.memberRole).slice(0, 80),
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

      const sessionLocationFallback = formatLocationLabel(session);
      const rows = [
        [
          'Name',
          'Role',
          'Status',
          'Check-In Time',
          'Method',
          'Location',
          'Logged By Admin',
          'Event Type',
          'Date',
          'Session',
        ],
        ...members.map((m) => {
          const rec = recordByMember.get(m.id);
          const status = getMemberSessionStatus(
            m,
            Boolean(rec),
            session?.eventType
          );
          const recLocation = rec
            ? formatLocationLabel(rec) || sessionLocationFallback
            : '';
          return [
            m.name,
            m.role,
            status === 'present'
              ? 'Present'
              : status === 'exempt'
                ? 'Exempt'
                : 'Absent',
            rec
              ? new Date(rec.checkedInAt).toLocaleString()
              : status === 'exempt'
                ? m.tambikeExemptReason || 'Exempt'
                : '',
            rec ? rec.method : '',
            recLocation,
            rec?.loggedByEmail ?? '',
            session ? formatEventLabel(session.eventType) : '',
            session?.date ?? '',
            session?.name ?? '',
          ];
        }),
      ];

      const csv = rows.map((row) => row.map(escapeCsv).join(',')).join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const slug = (session?.name || 'attendance')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      void downloadBlob(blob, `${slug}.csv`);
    },
    [displaySessions, members, records]
  );

  return {
    user,
    setUser,
    isOnline,
    authReady,
    accessStatus,
    approvedAdmins,
    recheckAdminAccess,
    addApprovedAdmin,
    removeApprovedAdmin,
    members,
    sessions: recordedSessions,
    allSessions: displaySessions,
    records,
    activeSession,
    settings,
    liveLocation,
    refreshCurrentLocation,
    hasLegacyLocalData,
    pendingScans: userPendingScans,
    isFlushingQueue,
    queueSyncError,
    flushPendingScans,
    addMember,
    bulkAddMembers,
    updateMember,
    setMemberTambikeExempt,
    deleteMember,
    createSession,
    selectOrCreateEventSession,
    toggleSessionFinalized,
    setActiveSession,
    deleteSession,
    logAttendance,
    switchAttendanceEvent,
    removeAttendanceRecord,
    clearSessionLogs,
    updateSettings,
    loadSampleGroup,
    signOutAdmin,
    migrateLocalDataToCloud,
    exportBackupJson,
    importBackupJson,
    exportSessionCsv,
  };
}
