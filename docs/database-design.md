# Firestore Database Design

Firebase project: `massage-me-664c8`.

## Collections and document shapes

### `users/{uid}`

```json
{
  "uid": "Firebase Auth UID",
  "phoneNumber": "+15551234567",
  "displayName": "Avery",
  "profilePhotoPath": null,
  "createdAt": "Firestore Timestamp",
  "updatedAt": "Firestore Timestamp",
  "lastSeenAt": null,
  "isActive": true
}
```

`uid` is the document ID and must match the UID from a verified Firebase token. The backend creates the profile on first verified login and assigns server timestamps. Phone number is private; expose it only through an explicitly authorized endpoint. Profile image URLs should be short-lived or derived from Storage paths, not treated as authorization.

### `chats/{chatId}`

```json
{
  "participants": ["uidA", "uidB"],
  "participantCount": 2,
  "createdAt": "Firestore Timestamp",
  "updatedAt": "Firestore Timestamp",
  "lastMessageAt": "Firestore Timestamp",
  "lastMessage": {
    "messageId": "opaque-id",
    "senderId": "uidA",
    "messageType": "text",
    "preview": "Short bounded preview"
  }
}
```

Use a deterministic participant-pair key or backend-enforced duplicate lookup to prevent duplicate one-to-one chats. Keep `participants` small and bounded. Do not store an unbounded message list in the chat document.

### `chats/{chatId}/messages/{messageId}`

```json
{
  "chatId": "chat-id",
  "senderId": "uidA",
  "messageType": "text",
  "messageText": "Hello",
  "createdAt": "Firestore Timestamp",
  "deliveryStatus": "sent",
  "clientRequestId": "opaque-id"
}
```

For initial text messaging, validate message text length and supported type in the backend. `createdAt` is always assigned using a server timestamp. Use `clientRequestId` as an idempotency key scoped to sender and chat; do not accept it as identity. Keep media metadata in a later version and store file bytes in Firebase Storage.

## Query patterns and indexes

- User's chat list: query `chats` where `participants array-contains uid`, ordered by `lastMessageAt desc`, with a bounded page size and cursor.
- Chat history: query `chats/{chatId}/messages` ordered by `createdAt desc` and document ID, with a bounded page size and cursor.
- User search: use a backend-controlled, privacy-reviewed search strategy. Do not expose an unrestricted scan of phone numbers or users; rate-limit and return minimal profile fields.
- Realtime: listen to one authorized chat document/query and a limited recent-message window. Page older history on demand. Remove listeners when leaving a chat.

The composite chat-list index is declared in `firebase/firestore.indexes.json`. Firestore may request additional indexes for future query shapes; add only indexes tied to a documented query and deploy them with the Firebase CLI.

## Access control

Clients may read their own user document and chat/message documents only when their verified Firebase UID is listed in the chat participants. All writes are denied to clients. Spring Boot uses the Admin SDK for server-controlled writes, so the backend must repeat the same membership checks explicitly; Admin SDK access bypasses Firestore rules.

## Retention and cost controls

Set product retention and deletion policy before launch. Avoid unbounded listeners and reads, page history, bound text and page sizes, and avoid writing `lastSeenAt` on every foreground event. Use Storage for media. Track reads, writes, listener counts, and storage usage against the chosen Firebase plan.
