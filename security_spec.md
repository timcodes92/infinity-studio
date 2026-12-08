# InfinityStudio Security Specification

## 1. Data Invariants
1. **Default-Deny Baseline**: Every path not explicitly matched is rejected (`allow read, write: if false`).
2. **PII Isolation**: `/users/{userId}` stores email, displayName, and photoURL. Only the verified owner (`request.auth.uid == userId`) can `get` or write their profile. Blanket `list` or cross-user reads are forbidden.
3. **Master Gate Relational Sync**: `/users/{userId}/projects/{projectId}` requires the parent `/users/{userId}` profile document to exist (`exists(...)` on create) and match `request.auth.uid`.
4. **Immutable Ownership & Timestamps**: `uid`, `ownerId`, `id`, and `createdAt` cannot be modified after creation. `createdAt` and `updatedAt` must equal `request.time`.
5. **Verified Identity**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
6. **Bounded Resource Sizes**: Strings, IDs (`^[a-zA-Z0-9_\-]+$`), numbers, and `tracks` array (`<= 24` items) are strictly type- and size-checked.

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated Profile Read**: `get(/users/alice)` with `auth = null`.
2. **Cross-User PII Snooping**: `get(/users/alice)` signed in as `bob`.
3. **Unverified Email Write**: `setDoc(/users/bob, ...)` with `email_verified: false`.
4. **Profile UID Spoofing**: `setDoc(/users/bob, { uid: "alice", ... })` signed in as `bob`.
5. **Shadow Field Injection on Profile**: `setDoc(/users/bob, { ..., isAdmin: true })`.
6. **Client Timestamp Tampering**: `setDoc(/users/bob/projects/p1, { ..., createdAt: "2020-01-01" })`.
7. **Orphan Project Without Parent User**: `setDoc(/users/bob/projects/p1, ...)` when `/users/bob` does not exist.
8. **ID Poisoning**: `setDoc(/users/bob/projects/bad$id/.., ...)` or 200-char project ID.
9. **Owner Transfer on Update**: `updateDoc(/users/bob/projects/p1, { ownerId: "alice" })`.
10. **Immutable CreatedAt Overwrite**: `updateDoc(/users/bob/projects/p1, { createdAt: serverTimestamp() })`.
11. **Array Exhaustion (Denial of Wallet)**: `setDoc(/users/bob/projects/p1, { tracks: [25+ items] })`.
12. **Cross-User Project List Scraping**: `list(/users/alice/projects)` signed in as `bob`.
