/**
 * Security rules verification specification for EXALT Firestore collections.
 * Execute against the Firestore Emulator with @firebase/rules-unit-testing in CI.
 */

export const DIRTY_DOZEN_CASES = [
  { name: 'Self-admin escalation denied', collection: 'admins', op: 'create', expect: 'PERMISSION_DENIED' },
  { name: 'Unverified admin email spoof denied', collection: 'games', op: 'update', expect: 'PERMISSION_DENIED' },
  { name: 'Cross-user private PII read denied', collection: 'users/other/private/info', op: 'get', expect: 'PERMISSION_DENIED' },
  { name: 'Cross-user EXALT player profile read denied', collection: 'playerProfiles/other', op: 'get', expect: 'PERMISSION_DENIED' },
  { name: 'Developer self-approval on create denied', collection: 'games', op: 'create', payload: { approvalStatus: 'approved' }, expect: 'PERMISSION_DENIED' },
  { name: 'Shadow field on user profile update denied', collection: 'users', op: 'update', payload: { isVerified: true }, expect: 'PERMISSION_DENIED' },
  { name: 'Blanket libraryItems list denied', collection: 'libraryItems', op: 'list', expect: 'PERMISSION_DENIED' },
  { name: 'Forged refunded order create denied', collection: 'orders', op: 'create', payload: { paymentStatus: 'refunded' }, expect: 'PERMISSION_DENIED' },
  { name: 'Oversized document ID denied', collection: 'gameReviews', op: 'create', docIdLen: 1500, expect: 'PERMISSION_DENIED' },
  { name: 'Client-spoofed createdAt denied', collection: 'gameReviews', op: 'create', payload: { createdAt: '2020-01-01T00:00:00Z' }, expect: 'PERMISSION_DENIED' },
  { name: 'Author UID spoofing on community post denied', collection: 'communityPosts', op: 'create', payload: { authorUid: 'victim' }, expect: 'PERMISSION_DENIED' },
  { name: 'Audit log deletion denied', collection: 'auditLogs', op: 'delete', expect: 'PERMISSION_DENIED' },
  { name: 'Reporter self-resolving report denied', collection: 'reports', op: 'update', payload: { status: 'resolved' }, expect: 'PERMISSION_DENIED' },
] as const;
