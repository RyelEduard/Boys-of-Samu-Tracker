# Security Specification — PassCheck Firestore Rules

## 1. Data Invariants
1. Any authenticated Firebase Auth user (`request.auth != null`) may read or manage `/members`, `/sessions`, `/attendance`, and `/settings`. Unauthenticated users are denied everywhere.
2. An `/attendance/{attendanceId}` record cannot exist without both a valid referenced `/sessions/{sessionId}` and `/members/{memberId}` document, and its document ID must start with `<sessionId>_<memberId>` (exact match for single check-in, or `<sessionId>_<memberId>_<suffix>` when duplicate scans are allowed).
3. Creator attribution (`createdByUid`, `loggedByUid`), creation timestamps (`createdAt`, `checkedInAt`), and relational foreign keys (`sessionId`, `memberId`) are immutable and strictly validated against `request.auth.uid` and `request.time`.
4. Every string field is strictly bounded with `.size()` (including optional `linkedSheetId`, `linkedSheetTitle`, `linkedSheetUrl`, and `appsScriptUrl` on `/settings/{settingId}`, optional `tambikeExemptReason` on `/members/{memberId}`, and optional bounded `locationName`, `latitude`, `longitude`, and `locationAccuracy` on `/sessions/{sessionId}` and `/attendance/{attendanceId}`) and every ID path variable matches `^[a-zA-Z0-9_\-]+$` (`<= 128` chars).

## 2. Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated read on `/attendance`**: `request.auth == null` -> denied by `isSignedIn()`.
2. **Unauthenticated write on `/members`**: `request.auth == null` -> denied by `isSignedIn()`.
3. **Shadow field injection on `/attendance`**: Signed-in user writes `{ ...validAttendance, isSuperUser: true }` -> denied by `keys().hasOnly(...)`.
4. **Client-forged timestamp on `/attendance`**: Signed-in user writes `checkedInAt: '2020-01-01T00:00:00Z'` instead of `request.time` -> denied by `checkedInAt == request.time`.
5. **Identity spoofing on `/attendance`**: User A writes `loggedByUid: userB_uid` -> denied by `loggedByUid == request.auth.uid`.
6. **Orphaned attendance record**: User creates `/attendance/sessX_memY` referencing a non-existent `sessionId` or `memberId` -> denied by `exists()` relational gate.
7. **ID poisoning / oversized document ID**: User writes `/members/<200-char-string>` -> denied by `isValidId(memberId)`.
8. **Oversized string payload (DoW)**: User creates member with `name` of 5,000 characters -> denied by `data.name.size() <= 120`.
9. **Immutable field mutation**: User updates `/members/{id}` attempting to overwrite `createdByUid` or `createdAt` -> denied by `affectedKeys().hasOnly(['code', 'name', 'role', 'updatedAt'])`.
