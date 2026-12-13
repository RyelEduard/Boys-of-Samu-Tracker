import type {
  AttendanceRecord,
  EventType,
  Member,
  Session,
} from '../types/attendance';

export type MemberSessionStatus = 'present' | 'exempt' | 'absent';

export interface SessionAttendanceSummary {
  presentMemberIds: Set<string>;
  presentCount: number;
  presentExemptCount: number;
  absentCount: number;
  exemptCount: number;
  countedPoolSize: number;
  ratePct: number;
}

export function getMemberSessionStatus(
  member: Member,
  hasRecord: boolean,
  eventType?: EventType
): MemberSessionStatus {
  if (hasRecord) return 'present';
  if (eventType === 'tambike' && member.tambikeExempt) return 'exempt';
  return 'absent';
}

export function computeSessionAttendanceSummary(
  members: Member[],
  session: Pick<Session, 'id' | 'eventType'> | undefined,
  records: AttendanceRecord[]
): SessionAttendanceSummary {
  const presentMemberIds = new Set<string>();
  if (session) {
    for (const r of records) {
      if (r.sessionId === session.id) {
        presentMemberIds.add(r.memberId);
      }
    }
  }

  let presentCount = 0;
  let presentExemptCount = 0;
  let absentCount = 0;
  let exemptCount = 0;

  for (const member of members) {
    const status = getMemberSessionStatus(
      member,
      presentMemberIds.has(member.id),
      session?.eventType
    );
    if (status === 'present') {
      presentCount++;
      if (session?.eventType === 'tambike' && member.tambikeExempt) {
        presentExemptCount++;
      }
    } else if (status === 'exempt') {
      exemptCount++;
    } else {
      absentCount++;
    }
  }

  const countedPoolSize = presentCount + absentCount;
  const ratePct =
    countedPoolSize > 0 ? Math.round((presentCount / countedPoolSize) * 100) : 0;

  return {
    presentMemberIds,
    presentCount,
    presentExemptCount,
    absentCount,
    exemptCount,
    countedPoolSize,
    ratePct,
  };
}
