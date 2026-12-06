# Security Specification — PassCheck Firestore Rules

## 1. Data Invariants
1. Only authenticated, email-verified users who are either the bootstrapped admin (`moreno.eduard13@gmail.com`) or explicitly approved in `/admins/{uid}` may read or mutate `/members`, `/sessions`, `/attendance`, `/settings`, and `/admins`.
2. Non-admin verified users may only create and read their own `/adminRequests/{uid}` document with `status == 'pending'`, and cannot self-approve (`status` transitions and `/admins/{uid}` creation require an existing verified admin).
3. An `/attendance/{attendanceId}` record cannot exist without both a valid referenced `/sessions/{sessionId}` and `/members/{memberId}` document, and its document ID must equal `<sessionId>_<memberId>` to guarantee idempotency across concurrent admin scanners.
4. Creator attribution (`createdByUid`, `loggedByUid`), creation timestamps (`createdAt`, `checkedInAt`), and relational foreign keys (`sessionId`, `memberId`) are immutable and strictly validated against `request.auth.uid` and `request.time`.
5. Every string field is strictly bounded with `.size()` and every ID path variable matches `^[a-zA-Z0-9_\-]+$` (`<= 128` chars).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated read on `/attendance`**: `request.auth == null` -> denied by `isAdmin()`.
2. **Unverified email admin spoof**: `request.auth.token.email == 'moreno.eduard13@gmail.com'` with `request.auth.token.email_verified == false` -> denied by `isVerified()`.
3. **Self-assigned admin escalation**: Non-admin user attempts `setDoc('/admins/' + uid, { uid, email, displayName, approvedByUid: uid, createdAt })` -> denied because `isAdmin()` is false.
4. **Auto-approved request hijack**: Non-admin user creates `/adminRequests/{uid}` with `status: 'approved'` -> denied because create requires `status == 'pending'`.
5. **Shadow field injection on `/attendance`**: Admin writes `{ ...validAttendance, isSuperUser: true }` -> denied by `keys().hasOnly(...)`.
6. **Client-forged timestamp on `/attendance`**: Admin writes `checkedInAt: '2020-01-01T00:00:00Z'` instead of `request.time` -> denied by `checkedInAt == request.time`.
7. **Admin identity spoofing on `/attendance`**: Admin A writes `loggedByUid: adminB_uid` -> denied by `loggedByUid == request.auth.uid`.
8. **Orphaned attendance record**: Admin creates `/attendance/sessX_memY` referencing a non-existent `sessionId` or `memberId` -> denied by `exists()` relational gate.
9. **ID poisoning / oversized document ID**: Admin writes `/members/<200-char-string>` -> denied by `isValidId(memberId)`.
10. **Oversized string payload (DoW)**: Admin creates member with `name` of 5,000 characters -> denied by `data.name.size() <= 120`.
11. **PII scrape on `/adminRequests`**: Non-admin user attempts `list` on `/adminRequests` -> denied because `allow list` requires `isAdmin()` (or `resource.data.uid == request.auth.uid`).
12. **Immutable field mutation**: Admin updates `/members/{id}` attempting to overwrite `createdByUid` or `createdAt` -> denied by `affectedKeys().hasOnly(['code', 'name', 'role', 'updatedAt'])`.
