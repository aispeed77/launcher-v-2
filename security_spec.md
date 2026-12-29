# EXALT Security Specification

## 1. Data Invariants
1. **Admin Authority**: Only verified `aispeed907@gmail.com` or UIDs registered under `/admins/{uid}` may approve/reject games, approve developers, resolve reports, process refunds, manage promotions, post announcements, or read/create audit logs.
2. **PII Isolation**: User email addresses and preferred billing currencies reside strictly in `/users/{userId}/private/{docId}` and are readable only by `userId` or admin. Public `/users/{userId}` profiles expose zero PII.
3. **Developer Approval Gate**: New `/games` submissions created by developers must enter with `approvalStatus: 'pending'` and `featured: false`. Only admins can transition a game to `approved`, `rejected`, or `suspended`.
4. **Public Listing Enforcement**: Unauthenticated and standard users may only `get`/`list` games where `approvalStatus == 'approved'`.
5. **Library & Order Isolation**: `/libraryItems` and `/orders` are strictly scoped to `resource.data.userId == request.auth.uid` (or admin). Orders cannot spoof terminal `refunded` status during creation.
6. **Immutable Ownership & Timestamps**: `createdAt`, `userId`, `ownerUid`, `developerUid`, `authorUid`, and `reporterUid` are immutable after creation. All write timestamps require `request.time`.
7. **Audit Log Immutability**: `/auditLogs` records can only be created and read by admins; updates and deletes are permanently denied.
8. **External URL Validation**: Backend `/api/verify-link` enforces HTTPS/HTTP-only schemes, blocks loopback/private/link-local/metadata IP ranges, limits redirect hops, and distinguishes downloadable packages from ordinary webpages.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Admin Escalation**: Creating `/admins/{myUid}` as a non-admin user -> `PERMISSION_DENIED`.
2. **Spoofed Unverified Admin Email**: Claiming `email == 'aispeed907@gmail.com'` with `email_verified == false` -> `PERMISSION_DENIED`.
3. **Direct PII Scrape**: Reading `/users/{otherUid}/private/info` as a different user -> `PERMISSION_DENIED`.
4. **Game Self-Approval**: Developer creating `/games/my-game` with `approvalStatus: 'approved'` -> `PERMISSION_DENIED`.
5. **Shadow Field Injection**: Updating `/users/{myUid}` with an extra field `{ isVerified: true }` -> `PERMISSION_DENIED`.
6. **Cross-User Library Theft**: Listing `/libraryItems` without filtering to `userId == request.auth.uid` -> `PERMISSION_DENIED`.
7. **Forged Order Refund**: Creating `/orders/fake` with `paymentStatus: 'refunded'` -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Creating `/gameReviews/` with a 1500-character document ID -> `PERMISSION_DENIED`.
9. **Fake Backdated Timestamp**: Creating `/gameReviews/r1` with client-supplied `createdAt: "2020-01-01T00:00:00Z"` -> `PERMISSION_DENIED`.
10. **Author Spoofing**: Creating `/communityPosts/p1` with `authorUid: 'someoneElse'` -> `PERMISSION_DENIED`.
11. **Audit Log Tampering**: Updating or deleting an existing `/auditLogs/{id}` document -> `PERMISSION_DENIED`.
12. **Report Status Override**: Reporter updating their own `/reports/{id}` to `status: 'resolved'` -> `PERMISSION_DENIED`.
