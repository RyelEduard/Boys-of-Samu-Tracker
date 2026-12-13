# Security Specification — Boys of Samu Tracker Firestore Rules

## 1. Data Invariants
1. Only authenticated Firebase Auth users with an account email (`request.auth.token.email != null`) whose lowercase email is either the founding owner (`moreno.eduard13@gmail.com`) or exists in `/approvedAdmins/{email}` (`isApprovedAdmin()`) may read or manage `/members`, `/sessions`, `/attendance`, `/settings`, and `/approvedAdmins`. Unauthenticated or unapproved users are denied everywhere (except reading their own `/approvedAdmins/{selfEmail}` doc via `get` to show an access-pending screen).
2. The founding owner (`moreno.eduard13@gmail.com`) and the currently signed-in admin cannot be deleted from `/approvedAdmins`, preventing accidental admin lockout.
3. An `/attendance/{attendanceId}` record cannot exist without both a valid referenced `/sessions/{sessionId}` and `/members/{memberId}` document, and its document ID must start with `<sessionId>_<memberId>` (exact match for single check-in, or `<sessionId>_<memberId>_<suffix>` when duplicate scans are allowed).
4. Creator attribution (`createdByUid`, `loggedByUid`, `addedByUid`), creation timestamps (`createdAt`, `checkedInAt`), and relational foreign keys (`sessionId`, `memberId`, `email`) are immutable and strictly validated against `request.auth.uid` and `request.time`.
5. Every string field is strictly bounded with `.size()` (including optional `linkedSheetId`, `linkedSheetTitle`, `linkedSheetUrl`, and `appsScriptUrl` on `/settings/{settingId}`, optional `tambikeExemptReason` on `/members/{memberId}`, and optional bounded `locationName`, `latitude`, `longitude`, and `locationAccuracy` on `/sessions/{sessionId}` and `/attendance/{attendanceId}`), every ID path variable matches `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), and `/approvedAdmins` document IDs match a valid lowercase email key.

## 2. Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated read on `/attendance`**: `request.auth == null` -> denied by `isApprovedAdmin()`.
2. **Unlisted signed-in Google user reading `/members`**: Signed-in user whose email is not in `/approvedAdmins` -> denied by `isApprovedAdmin()`.
3. **Anonymous/missing-email auth reading `/members`**: Signed-in user with `request.auth.token.email == null` -> denied by `hasAuthenticatedEmail()`.
4. **Privilege escalation by unlisted user**: Unlisted user creates `/approvedAdmins/attacker@example.com` -> denied by `isApprovedAdmin()`.
5. **Owner lockout attempt**: Approved admin attempts to delete `/approvedAdmins/moreno.eduard13@gmail.com` or their own admin entry -> denied by delete guard.
6. **Shadow field injection on `/attendance`**: Approved admin writes `{ ...validAttendance, isSuperUser: true }` -> denied by `keys().hasOnly(...)`.
7. **Client-forged timestamp on `/attendance`**: Approved admin writes `checkedInAt: '2020-01-01T00:00:00Z'` instead of `request.time` -> denied by `checkedInAt == request.time`.
8. **Identity spoofing on `/attendance`**: Admin A writes `loggedByUid: userB_uid` -> denied by `loggedByUid == request.auth.uid`.
9. **Orphaned attendance record**: Admin creates `/attendance/sessX_memY` referencing a non-existent `sessionId` or `memberId` -> denied by `exists()` relational gate.
10. **ID poisoning / oversized document ID**: Admin writes `/members/<200-char-string>` -> denied by `isValidId(memberId)`.
11. **Oversized string payload (DoW)**: Admin creates member with `name` of 5,000 characters -> denied by `data.name.size() <= 120`.
12. **Immutable field mutation**: Admin updates `/members/{id}` attempting to overwrite `createdByUid` or `createdAt` -> denied by `affectedKeys().hasOnly(...)`.
