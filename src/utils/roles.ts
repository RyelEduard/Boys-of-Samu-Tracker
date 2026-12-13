import type { AttendanceRecord, Member, Session } from '../types/attendance';

export const MEMBER_ROLE_OPTIONS = [
  'App Owner',
  'Chairman / BOD',
  'Admin',
  'Official Member',
  'Aspirant',
] as const;

export type MemberRoleOption = (typeof MEMBER_ROLE_OPTIONS)[number];

export const DEFAULT_MEMBER_ROLE: MemberRoleOption = 'Official Member';
export const ASPIRANT_TARGET_TAMBIKES = 2;

export function normalizeMemberRole(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return DEFAULT_MEMBER_ROLE;
  const lower = trimmed.toLowerCase();

  if (lower === 'app owner' || lower === 'owner' || lower === 'founder') {
    return 'App Owner';
  }
  if (
    lower === 'chairman / bod' ||
    lower === 'chairman/bod' ||
    lower === 'chairman' ||
    lower === 'bod'
  ) {
    return 'Chairman / BOD';
  }
  if (lower === 'admin') {
    return 'Admin';
  }
  if (
    lower === 'official member' ||
    lower === 'official' ||
    lower === 'member'
  ) {
    return 'Official Member';
  }
  if (lower === 'aspirant') {
    return 'Aspirant';
  }
  return trimmed;
}

export function getRoleRank(role?: string | null): number {
  const lower = (role ?? '').trim().toLowerCase();
  if (!lower) return 3;
  if (lower === 'app owner' || lower === 'owner' || lower === 'founder') {
    return 0;
  }
  if (
    lower === 'chairman / bod' ||
    lower === 'chairman/bod' ||
    lower.includes('chairman') ||
    lower === 'bod'
  ) {
    return 1;
  }
  if (lower === 'admin' || lower.startsWith('admin ')) {
    return 2;
  }
  if (
    lower === 'official member' ||
    lower === 'official' ||
    lower === 'member'
  ) {
    return 3;
  }
  if (lower === 'aspirant') {
    return 4;
  }
  return 5;
}

export function isAspirantRole(role?: string | null): boolean {
  return (role ?? '').trim().toLowerCase() === 'aspirant';
}

export function sortMembersByHierarchy(members: Member[]): Member[] {
  return [...members].sort((a, b) => {
    const rankDiff = getRoleRank(a.role) - getRoleRank(b.role);
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

export function getAspirantTambikeCount(
  memberId: string,
  sessions: Session[],
  records: AttendanceRecord[]
): number {
  const tambikeSessionIds = new Set(
    sessions.filter((s) => s.eventType === 'tambike').map((s) => s.id)
  );
  const attendedSessionIds = new Set<string>();
  for (const r of records) {
    if (r.memberId === memberId && tambikeSessionIds.has(r.sessionId)) {
      attendedSessionIds.add(r.sessionId);
    }
  }
  return attendedSessionIds.size;
}
