# REST API Contracts

Base path: `/api`. Production traffic uses HTTPS. Protected routes require `Authorization: Bearer <Firebase ID token>`. The backend verifies the token with Firebase Admin SDK and derives the caller UID from verified claims. Never accept a caller UID as proof of identity.

## Common behavior

- JSON request/response bodies use UTF-8. Unknown or invalid fields receive `400`; request bodies and query page sizes are bounded.
- Errors use `{ "code": "stable_code", "message": "Safe user-facing summary", "requestId": "correlation-id" }`. Do not include stack traces, tokens, OTPs, phone numbers, or Firebase internals.
- `401` means missing, invalid, expired, or revoked identity token. `403` means authenticated but not authorized. Return `404` for inaccessible chat/message identifiers where existence disclosure is undesirable. `429` means rate limited.
- All timestamps are ISO-8601 UTC strings in responses. Firestore writes use server timestamps.
- API response goals (p95 < 500 ms) require validation with a defined load profile; they are not guaranteed by contract.

## Authentication

### `POST /api/auth/verify-token`

Validates the bearer ID token and ensures a user profile exists, creating it on first verified sign-in.

- Auth: Firebase ID token required.
- Body: none.
- `200`: `{ "uid": "verified-uid", "displayName": null, "profileComplete": false }`
- Checks: token validity, revoked-token policy, profile keyed by verified UID. Phone number is taken only from verified token claims.
- Errors: `401`, `429` for abusive verification/login attempts, `503` for Firebase dependency outage.
- Performance: one token verification and at most one profile lookup/write; profile creation must be idempotent.

### `GET /api/auth/me`

Returns verified identity claims needed by the client.

- Auth: required.
- Body: none.
- `200`: `{ "uid": "verified-uid", "phoneNumberVerified": true }`
- Checks: derives all values from verified token; do not return raw token claims wholesale.
- Errors: `401`, `503`.
- Performance: token validation only; no Firestore read required.

### `POST /api/auth/logout`

Signals client logout completion. The client must clear its Firebase session. The backend is stateless and does not maintain an application session.

- Auth: required.
- Body: none.
- `204`: no body. Safe to call repeatedly.
- Checks: validate the token. Do not revoke all refresh tokens on ordinary device logout unless a separate product policy explicitly requires account-wide revocation.
- Errors: `401`.
- Performance: token validation only. Client Firebase sign-out is the session-ending operation.

## Users

### `GET /api/users/me`

Returns the caller's application profile.

- Auth: required.
- Body: none.
- `200`: `{ "uid": "verified-uid", "phoneNumber": "+15551234567", "displayName": "Avery", "profilePhotoPath": null, "createdAt": "2026-12-25T12:00:00Z", "lastSeenAt": null }`
- Checks: profile UID is the verified UID. Phone number is returned only to its owner.
- Errors: `401`, `404` if profile was not initialized, `503`.
- Performance: one document read.

### `PUT /api/users/me`

Updates editable profile fields.

- Auth: required.
- Body: `{ "displayName": "Avery", "profilePhotoPath": null }`; fields optional but at least one required. Phone number, UID, active status, and timestamps are not client-editable.
- `200`: updated profile using the `GET /api/users/me` shape.
- Checks: trim and validate display name (1–80 characters when supplied); validate photo path against the caller's allowed Storage namespace; assign `updatedAt` on the server.
- Errors: `400`, `401`, `413` if oversized, `422` invalid profile value, `503`.
- Performance: one read and one write or a single validated update.

### `GET /api/users/search?q={query}&limit={limit}&cursor={cursor}`

Searches a restricted set of discoverable users.

- Auth: required.
- Query: normalized search string, minimum 3 characters; `limit` defaults to 20 and is capped at 50; opaque cursor optional.
- `200`: `{ "items": [{ "uid": "other-uid", "displayName": "Sam", "profilePhotoPath": null }], "nextCursor": null }`
- Checks: never return caller's private phone number or full profile; apply privacy policy, abuse controls, and per-user/IP rate limits. Avoid unrestricted phone-number enumeration.
- Errors: `400`, `401`, `429`, `503`.
- Performance: bounded page and indexed search strategy only. Final search implementation depends on selected Firestore indexing/search requirements; no collection scan.

## Chats

### `POST /api/chats`

Creates or returns the existing one-to-one chat for the requested other user.

- Auth: required.
- Body: `{ "participantUid": "other-verified-user-uid" }`
- `200`: existing chat or `201`: created chat, both with `{ "chatId": "opaque-id", "participants": ["caller-uid", "other-uid"], "createdAt": "...", "lastMessageAt": null, "lastMessage": null }`.
- Checks: caller UID comes from token; target profile must exist and be eligible; reject self-chat; transactionally prevent duplicate participant-pair chats.
- Errors: `400`, `401`, `404` target unavailable, `409` incompatible existing state, `429`, `503`.
- Performance: bounded reads and transactional create; use deterministic pair key or a bounded indexed lookup.

### `GET /api/chats?limit={limit}&cursor={cursor}`

Lists caller's chats, newest activity first.

- Auth: required.
- Query: limit defaults to 20, maximum 50; opaque cursor optional.
- `200`: `{ "items": [{ "chatId": "opaque-id", "participants": ["..."], "lastMessageAt": "...", "lastMessage": { "messageId": "...", "senderId": "...", "messageType": "text", "preview": "..." } }], "nextCursor": null }`
- Checks: query is constrained to chats containing verified caller UID; return only minimal participant summaries.
- Errors: `400`, `401`, `503`.
- Performance: indexed `array-contains` plus `lastMessageAt` ordering; bounded page.

### `GET /api/chats/{chatId}`

Returns one chat summary.

- Auth: required.
- Body: none.
- `200`: chat summary shape from `GET /api/chats`.
- Checks: caller must be a participant; inaccessible and missing chats both return `404`.
- Errors: `401`, `404`, `503`.
- Performance: one chat document read.

## Messages

### `POST /api/chats/{chatId}/messages`

Sends a text message. The backend writes the message and updates the chat summary atomically where supported.

- Auth: required.
- Header: `Idempotency-Key: {opaque-client-request-id}` required, 8–128 characters.
- Body: `{ "messageType": "text", "messageText": "Hello" }`
- `201`: `{ "messageId": "opaque-id", "chatId": "opaque-id", "senderId": "verified-caller-uid", "messageType": "text", "messageText": "Hello", "createdAt": "...", "deliveryStatus": "sent" }`; return the original result for a retry with the same idempotency key.
- Checks: caller is participant; message type is supported; text is non-empty after trimming and bounded (initial cap 4,000 Unicode code points); ignore any supplied sender ID or timestamp.
- Errors: `400`, `401`, `404` inaccessible chat, `413`, `422`, `429`, `503`.
- Performance: membership check plus bounded transactional write and summary update. Avoid fanout writes for one-to-one chats.

### `GET /api/chats/{chatId}/messages?limit={limit}&before={cursor}`

Returns a page of chat history, newest first.

- Auth: required.
- Query: limit defaults to 30, maximum 100; opaque cursor optional.
- `200`: `{ "items": [{ "messageId": "opaque-id", "chatId": "opaque-id", "senderId": "uid", "messageType": "text", "messageText": "Hello", "createdAt": "...", "deliveryStatus": "sent" }], "nextCursor": null }`
- Checks: caller is participant; validate cursor belongs to this chat; do not expose another chat's documents.
- Errors: `400`, `401`, `404`, `503`.
- Performance: one membership check and indexed bounded query ordered by `createdAt desc` plus document ID.

### `PUT /api/messages/{messageId}/status`

Marks a received message as delivered or read. Message path is resolved to its parent chat before authorization.

- Auth: required.
- Body: `{ "status": "delivered" }` or `{ "status": "read" }`.
- `200`: `{ "messageId": "opaque-id", "status": "read", "updatedAt": "..." }`.
- Checks: caller is a participant and is not the sender; status may only move forward (`sent` → `delivered` → `read`); timestamps are server-assigned. If group chats are later added, replace this scalar status with per-recipient state.
- Errors: `400`, `401`, `404`, `409` invalid transition, `503`.
- Performance: resolve parent, authorize, and update only when state advances.

## Endpoint authorization summary

| Endpoint group | Identity source | Authorization |
| --- | --- | --- |
| Auth | Verified Firebase ID token | Token validity; profile keyed by verified UID |
| Own profile | Verified Firebase UID | Caller may read/update own editable profile fields only |
| User search | Verified Firebase UID | Limited discoverable fields, bounded/rate-limited queries |
| Chats | Verified Firebase UID | Caller must be in chat participants |
| Messages | Verified Firebase UID | Caller must be a chat participant; sender/status transition rules apply |
