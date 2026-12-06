export type CheckInMethod = 'qr-camera' | 'qr-image' | 'manual';

export type EventType = 'long-ride' | 'tambike' | 'custom';

export interface Member {
  id: string;
  code: string;
  name: string;
  role: string;
  createdByUid?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Session {
  id: string;
  name: string;
  date: string;
  eventType: EventType;
  finalized?: boolean;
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
  loggedByUid?: string;
  loggedByEmail?: string;
}

export interface AdminUser {
  uid: string;
  email: string;
  displayName: string;
  approvedByUid: string;
  createdAt: string;
}

export interface AdminRequest {
  uid: string;
  email: string;
  displayName: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  updatedAt: string;
}

export interface AppSettings {
  groupName: string;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  theme: 'light' | 'dark';
  linkedSheetId?: string;
  linkedSheetTitle?: string;
}

export interface ScanFeedback {
  status: 'success' | 'duplicate' | 'unknown';
  title: string;
  subtitle: string;
  timestamp: string;
  member?: Member;
}
