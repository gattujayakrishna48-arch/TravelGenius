# Firestore Security Specification

## Data Invariants
1. A user profile at `/users/{userId}` can only be read, created, updated, or deleted by the authenticated owner whose `request.auth.uid == userId`.
2. New user profiles must initialize `planTier` to `"free"`. Clients can never modify `planTier`, `ownerId`, or `createdAt` after creation.
3. A saved trip at `/users/{userId}/trips/{tripId}` cannot exist without an existing parent profile `/users/{userId}` owned by the same user, and `ownerId` must match both `userId` and `request.auth.uid`.
4. All timestamp fields (`createdAt`, `updatedAt`) must equal `request.time` on write.
5. Client writes to `/users/{userId}/payments/{paymentId}` are unconditionally denied so payment records cannot be forged from the browser.
6. All writes require `request.auth.token.email_verified == true`.
7. All document IDs (`userId`, `tripId`, `paymentId`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.

## Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read of `/users/alice`.
2. Authenticated user `bob` reading `/users/alice` (PII isolation).
3. Authenticated user `alice` creating `/users/alice` with `planTier: "pro"` (self-upgrade attempt).
4. Authenticated user `alice` updating `/users/alice` with `planTier: "pro"` (immutable field tamper).
5. Authenticated user `alice` creating `/users/alice` with extra shadow field `isAdmin: true`.
6. Unverified email user creating `/users/alice` (`email_verified: false`).
7. Authenticated user `alice` creating `/users/alice/trips/trip1` with `ownerId: "bob"` (identity spoofing).
8. Authenticated user `alice` creating `/users/alice/trips/trip1` without an existing `/users/alice` parent document.
9. Authenticated user `alice` creating `/users/alice/trips/trip1` with `durationDays: 999` or `highlights` array of 20 items.
10. Authenticated user `alice` creating `/users/alice/trips/bad$id!` (invalid path variable).
11. Authenticated user `alice` creating a forged receipt at `/users/alice/payments/pay1` with `status: "paid"`.
12. Authenticated user `bob` listing `/users/alice/trips` (unauthorized list scraping).
