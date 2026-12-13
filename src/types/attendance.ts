export type CheckInMethod = 'qr-camera' | 'qr-image' | 'manual';

export type EventType = 'long-ride' | 'tambike' | 'custom';

export type DuplicateScanMode = 'block-session' | 'block-day' | 'allow';

export interface LocationSnapshot {
  latitude: number;
  longitude: number;
  locationAccuracy?: number;
  locationName?: string;
}

export interface LiveLocationState {
  status: 'idle' | 'locating' | 'ready' | 'denied' | 'unavailable';
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  locationName?: string;
  updatedAt?: number;
  errorMessage?: string;
}

export interface Member {
  id: string;
  code: string;
  name: string;
  role: string;
  createdByUid?: string;
  createdAt: string;
  updatedAt?: string;
  tambikeExempt?: boolean;
  tambikeExemptReason?: string;
  tambikeExemptedByUid?: string;
  tambikeExemptedAt?: string;
}

export interface Session {
  id: string;
  name: string;
  date: string;
  eventType: EventType;
  finalized?: boolean;
  locationName?: string;
  latitude?: number;
  longitude?: number;
  locationAccuracy?: number;
  createdByUid?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AttendanceRecord {
  id: string;
  sessionId: string;
  memberId: string;
  memberCode: string;
  memberName: string;
  memberRole: string;
  checkedInAt: string;
  method: CheckInMethod;
  locationName?: string;
  latitude?: number;
  longitude?: number;
  locationAccuracy?: number;
  loggedByUid?: string;
  loggedByEmail?: string;
  pendingOffline?: boolean;
}

export interface PendingScanItem {
  id: string;
  session: Session;
  memberId: string;
  memberCode: string;
  memberName: string;
  memberRole: string;
  method: CheckInMethod;
  locationName?: string;
  latitude?: number;
  longitude?: number;
  locationAccuracy?: number;
  loggedByUid: string;
  loggedByEmail: string;
  queuedAt: string;
}

export interface AppSettings {
  groupName: string;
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
}

export interface ApprovedAdmin {
  email: string;
  name: string;
  role: 'App Owner' | 'Chairman / BOD' | 'Admin';
  addedByUid?: string;
  createdAt: string;
  updatedAt?: string;
}

export type AdminAccessStatus =
  | 'checking'
  | 'approved'
  | 'unauthorized';

export interface ScanFeedback {
  status: 'success' | 'duplicate' | 'unknown';
  title: string;
  subtitle: string;
  timestamp: string;
  member?: Member;
  recordId?: string;
  sessionId?: string;
  sessionDate?: string;
  sessionEventType?: EventType;
  method?: CheckInMethod;
  queuedOffline?: boolean;
  promotedToOfficial?: boolean;
  locationLabel?: string;
}
