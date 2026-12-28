# Message Me — System Design Document

**Repository:** https://github.com/prasannapandarkar/message-me  
**Status:** Documentation of the current implementation plus a clearly separated roadmap  
**Audience:** Project owner, developers, reviewers and contributors

---

## 1. Product overview

Message Me is a browser-based, one-to-one messaging application. Users authenticate with Google, register a profile, find another registered user by exact email address, open a private conversation, and exchange real-time messages and encrypted file attachments.

The current chat architecture is a **Firebase client-first architecture**: the React application talks directly to Firebase Authentication, Cloud Firestore and Firebase Storage. The separate Spring Boot API exists in the repository but is optional for the current chat flow.

### Current capabilities

- Google sign-in and sign-out.
- User profile registration and display-name editing.
- Exact-email user lookup.
- One-to-one conversations.
- Real-time message updates through Firestore listeners.
- Browser-side encryption and signing for new messages.
- Encrypted file attachments (up to 100 MiB).
- Image, video, audio and PDF previews where supported by the browser.
- Delivery and read receipts.
- Typing indicators.
- Unread-message tracking.
- Clear/hide chat for the current user.
- Browser-device registration, device revocation and trust verification.
- Device safety-code fingerprints.
- Akshay text assistant through a Netlify Function and Gemini.
- Responsive React user interface and light/dark styling.

### Current limitations

- Only one-to-one conversations are supported; groups are future work.
- The UI currently loads up to 100 conversations and the latest 100 messages per conversation; older-history pagination is future work.
- New messages use the encrypted v2 envelope. Legacy messages may remain plaintext.
- The encryption implementation is experimental and has not had an independent cryptographic audit.
- There is no Double Ratchet or forward secrecy.
- A new device cannot automatically decrypt old messages. Clearing browser storage can permanently remove access to that device's private keys.
- Firebase can still see account identifiers, participant membership, device identifiers, message timing and other routing metadata.
- Browser compromise, malicious extensions or compromised JavaScript served by the site can expose plaintext while it is displayed.

---

## 2. High-level architecture

```mermaid
flowchart TB
    U1[User A browser] <-->|HTTPS| HOST[Netlify hosting]
    U2[User B browser] <-->|HTTPS| HOST
    U1 <-->|Google sign-in| AUTH[Firebase Authentication]
    U2 <-->|Google sign-in| AUTH
    U1 <-->|Firestore SDK / realtime listeners| DB[(Cloud Firestore)]
    U2 <-->|Firestore SDK / realtime listeners| DB
    U1 <-->|Encrypted attachment bytes| STORE[(Firebase Storage)]
    U2 <-->|Encrypted attachment bytes| STORE
    DB --> RULES[Firestore Security Rules]
    STORE --> SRULES[Storage Security Rules]
    HOST --> FN[Netlify Function: Akshay]
    FN --> GEM[Gemini API]
    ADMIN[Optional Spring Boot API] <-->|Firebase Admin SDK| AUTH
    ADMIN <-->|Protected server operations| DB
```

### Component responsibilities

| Component | Responsibility |
|---|---|
| React + TypeScript | Screens, interactions, client state and application workflows |
| Vite | Local development server and production build |
| Firebase Authentication | Google identity and Firebase ID tokens |
| Cloud Firestore | Profiles, directory, chats, messages, device records, receipts and typing state |
| Firebase Storage | Encrypted attachment blobs |
| Firestore Rules | Enforce identity, participant membership, allowed fields and write constraints |
| Storage Rules | Restrict attachment access to authenticated chat participants and constrain uploads |
| Web Crypto API | Generate and use browser cryptographic keys; encrypt/decrypt attachments |
| JOSE library | JWE encryption envelope, JWS signature and verification |
| IndexedDB | Persist non-exportable browser private keys |
| Netlify | Host the static frontend and run the Akshay serverless function |
| Gemini API | Generate Akshay assistant responses |
| Spring Boot API | Separate optional Java API; not in the current normal chat-message path |
| Firebase Admin SDK | Server-side Firebase integration for protected backend functions |

---

## 3. Technology and languages

### Frontend

- React 19: component-based user interface.
- TypeScript 5.8: typed application logic and compile-time checks.
- Vite 6: development and production build tool.
- React Router 7: routing dependency.
- Firebase JavaScript SDK 13: authentication, Firestore and Storage.
- JOSE 6: JSON Web Encryption and JSON Web Signature operations.
- CSS and Tailwind CSS 4 tooling: styling.

### Backend and infrastructure

- Java 21.
- Spring Boot 3.5.3.
- Spring Web, Security, Validation and Actuator.
- Firebase Admin SDK 9.4.3.
- Netlify Functions using JavaScript/Node runtime.
- Gemini API for the Akshay assistant.
- Firestore Rules and Firebase Storage Rules.
- GitHub as source control and Netlify's Git-based deployment source.

### Important architecture note

The presence of a Java backend does not mean every request passes through Java. The current frontend chat service uses the Firebase client SDK directly. Do not route ordinary chat messages through Spring Boot unless a deliberate architecture change is designed, implemented and load-tested.

---

## 4. Database design — Cloud Firestore

Firestore is a NoSQL document database. Data is stored in collections and documents rather than relational tables. A document contains fields; subcollections contain related documents.

### Current logical data model

```text
users/{uid}
  uid
  email
  displayName
  chatReads/{chatId}
    lastReadAt
    lastReadId
  chatDeliveries/{chatId}
    lastDeliveredAt
    lastDeliveredId
  chatClears/{chatId}
    clearedAt
    hidden
  devices/{deviceId}
    encryptionPublic
    signingPublic
    active
    createdAt

directory/{normalizedEmail}
  uid
  email
  displayName

chats/{chatId}
  participants[]
  createdAt
  lastMessageAt
  lastMessage { messageId, senderId }
  messages/{messageId}
    version
    senderId
    senderDeviceId
    sealed
    createdAt
  typing/{uid}
    updatedAt

Firebase Storage:
chats/{chatId}/attachments/{messageId}
  encrypted binary object
```

This is a logical outline of the current code and rules, not a relational schema or a promise that every optional document exists for every user.

### Collection explanations

**users/{uid}**
- One profile document per Firebase user.
- The document ID is the Firebase Authentication UID.
- Current profile fields include UID, email and display name.
- Subcollections keep per-user receipts, chat-clear preferences and device public-key records.

**directory/{normalizedEmail}**
- Supports exact-email user lookup.
- The email is normalized to lowercase.
- The directory is a lookup index, not a public list: rules allow individual document gets but deny listing.
- Email lookup is still a privacy consideration because signed-in users can query exact addresses.

**chats/{chatId}**
- One document represents a direct conversation.
- The two participant UIDs are sorted and joined with a colon to form the deterministic chat ID.
- The chat document stores participants, creation time and a minimal last-message pointer.
- It does not store the plaintext of new message previews.

**chats/{chatId}/messages/{messageId}**
- Each message is a separate document.
- New v2 messages store sender ID, sender device ID, encrypted-and-signed payload and server timestamp.
- The document ID is generated before encryption so the ID can be bound into the cryptographic context.
- Rules reject client updates to existing message documents; only sender deletion is currently permitted.

**users/{uid}/devices/{deviceId}**
- Stores public encryption and signing keys, active status and creation time.
- Private keys are generated and kept in the browser, persisted as non-exportable CryptoKey objects in IndexedDB.
- The public keys are used to encrypt message copies for each active recipient device and verify sender signatures.

**users/{uid}/chatReads and chatDeliveries**
- Store the most recent read and delivered message position for each chat.
- These are per-user state, rather than plaintext message content.

**chats/{chatId}/typing/{uid}**
- A short-lived presence-like signal updated while a user types.
- It is not a durable message history.

**Firebase Storage**
- Stores encrypted file bytes at chats/{chatId}/attachments/{messageId}.
- The filename, MIME type, size and decryption key are carried inside the encrypted message body, rather than as public Storage metadata.

### Why use Firestore?

- Real-time listeners deliver updates without building and maintaining a separate WebSocket server.
- Firebase Authentication integrates with Firestore Rules.
- It scales without managing database servers.
- The document model fits chat conversations and per-user state.
- Trade-offs include document/query limits, read costs, indexes, rule complexity and the need to design pagination and fan-out carefully.

---

## 5. Authentication and authorization flow

1. User opens the Netlify-hosted application over HTTPS.
2. User selects Google sign-in.
3. Firebase Authentication performs the Google sign-in flow.
4. The browser receives a Firebase-authenticated user session and ID token.
5. The frontend registers or loads the user's profile.
6. Firestore Rules verify that the request is authenticated, email is verified and the Firebase sign-in provider is Google.
7. Every protected chat operation is also checked against conversation participant membership.
8. On sign-out, application state and local UI session state are cleared.

Authentication answers: **Who is the user?**

Authorization answers: **What is this user allowed to read or change?**

A successful login alone must never grant access to another user's chat. Firestore and Storage Rules enforce participant-level access.

---

## 6. Private conversation creation

1. User A enters User B's exact email address.
2. The app normalizes the email and reads the matching directory document.
3. The profile result is shown if it exists.
4. User A selects Chat.
5. Both UIDs are sorted consistently.
6. The app joins them to form a deterministic chat ID.
7. The app creates the chat document if it does not already exist.
8. Both participants can listen to that conversation, subject to Firestore Rules.

A deterministic ID prevents the two users from accidentally creating separate direct-chat documents for the same pair.

---

## 7. Message sending and receiving pipeline

### Sending

1. User writes a message in the React composer.
2. Frontend validates the message length and selected conversation.
3. The app creates a message document ID.
4. The browser loads its local device keys from IndexedDB.
5. The app loads active public device records for both participants.
6. The sender's browser checks that devices are active and trusted.
7. JOSE creates a recipient-encrypted JWE using ECDH-ES+A256KW and A256GCM.
8. The encrypted envelope binds the chat ID, message ID, sender ID and sender device ID.
9. The sender signs the envelope using ES256.
10. Firestore receives the v2 ciphertext message document and a minimal chat last-message pointer in a batch.
11. Firestore Rules validate the sender, device, message shape and matching chat summary.
12. The other participant's Firestore listener receives the new document.

### Receiving

1. The recipient browser receives the ciphertext document.
2. It identifies the sender's registered public signing key.
3. It verifies the JWS signature.
4. It checks the signed chat, message, sender and device context.
5. It finds the JWE recipient entry for the current browser device.
6. It decrypts using that device's local private key.
7. The React application renders the plaintext in the conversation.

### Message flow diagram

```mermaid
sequenceDiagram
    participant A as Sender browser
    participant F as Firestore
    participant B as Recipient browser
    A->>A: Validate text and create message ID
    A->>F: Read participant public device keys
    A->>A: Encrypt JWE and sign JWS
    A->>F: Write ciphertext + chat pointer
    F->>F: Evaluate Firestore Rules
    F-->>B: Real-time snapshot with ciphertext
    B->>B: Verify signature and context
    B->>B: Decrypt with local private key
    B->>B: Render plaintext
```

Firestore does not decrypt the message. The browser performs the cryptographic operations.

---

## 8. End-to-end encryption design

### Algorithms in the current implementation

| Purpose | Current implementation |
|---|---|
| Device key agreement | ECDH on P-256 |
| Key wrapping | ECDH-ES+A256KW |
| Message content encryption | AES-256-GCM |
| Message signature | ECDSA P-256 / ES256 |
| Safety-code fingerprint | SHA-256 |
| Attachment encryption | AES-256-GCM |
| Attachment integrity context | Additional authenticated data (AAD) binds chat and message IDs |

### Key lifecycle

- Each browser profile creates a device identity.
- Private encryption and signing keys are non-exportable browser CryptoKeys.
- Private keys are persisted in IndexedDB.
- Corresponding public keys are registered in Firestore.
- A safety code is derived from the account ID, device ID and public keys.
- A first-use trust decision pins a key; it does not independently prove the identity of the contact.
- Users should compare safety codes through a separate trusted channel.
- Additional or changed devices require careful verification; untrusted devices block sending.
- Users can revoke their other devices.

### Security limitations to understand

This is an experimental design, not a security-audited protocol. It does not currently implement a Double Ratchet or forward secrecy. Long-term private-key compromise may expose messages previously encrypted to that device. A new device cannot automatically read the old device's messages. Legacy messages and some earlier chat data may remain plaintext in Firestore. Firebase still sees metadata such as participant IDs, device IDs and message timing.

Before handling sensitive production communications, obtain an independent cryptographic review and plan a reviewed protocol with forward secrecy, safe multi-device enrollment, recovery and key rotation.

---

## 9. Encrypted attachment pipeline

1. User selects a file.
2. The browser checks the 100 MiB size limit.
3. A fresh AES-256-GCM key and random 12-byte IV are generated.
4. The browser encrypts the file locally.
5. The chat ID and message ID are bound as authenticated additional data.
6. Ciphertext is uploaded to Firebase Storage as application/octet-stream.
7. The file key, IV, filename, MIME type and original size are placed in a small attachment descriptor.
8. That descriptor is encrypted and signed using the normal message pipeline.
9. The recipient decrypts the message descriptor, downloads ciphertext and decrypts the file locally.
10. The browser creates a Blob for preview or download.

Storage Rules restrict access to conversation participants and limit uploads to the configured size. The browser must still treat untrusted file types carefully; decryption does not make a file safe to open.

---

## 10. Real-time presence, receipts and unread state

**Typing indicator**
- A user writes an updatedAt timestamp to chats/{chatId}/typing/{uid}.
- The other participant listens to that document.
- The client clears its typing state when typing stops or the chat changes.

**Delivery receipt**
- The receiving browser identifies the latest incoming message.
- It updates its own users/{uid}/chatDeliveries/{chatId} record.
- The stored message ID and timestamp identify the delivered position.

**Read receipt**
- When the conversation is visible and the latest message has been decrypted, the client updates users/{uid}/chatReads/{chatId}.
- The sender listens to the peer's receipt and can show read state.

**Unread state**
- The frontend combines message positions, delivery/read markers and the current chat-clear timestamp to determine unread messages.
- These markers are metadata, not message contents.

---

## 11. Security rules and data protection

### Firestore Rules currently enforce

- Verified Google sign-in.
- User profile ownership.
- Chat participant membership.
- Two-person direct chat structure.
- Restricted collection listing.
- Allowed field names and field types.
- Sender and registered-device checks for message creation.
- A ciphertext envelope shape and size limit.
- Chat summary consistency with the message being created.
- No message updates.
- Sender-only message deletion.
- Per-user receipt and chat-clear ownership.
- Public device key registration and owner-controlled device revocation.

### Storage Rules currently enforce

- Chat participant access to attachment objects.
- Attachment upload size limit.
- application/octet-stream ciphertext content type.
- No overwrite or delete through the Storage client rules.

Rules are essential: frontend checks improve user experience, but are not a security boundary. A malicious client can bypass frontend validation and call Firebase APIs directly. Rules and server-side validation must therefore enforce all important constraints.

### Further production hardening

- Enable Firebase App Check and monitor enforcement.
- Add abuse prevention and durable rate limits.
- Review exact-email directory enumeration/privacy risk.
- Define retention, deletion and backup policies.
- Review Storage download and upload quotas.
- Add monitoring and alerting for permission failures and unusual traffic.
- Run Firestore and Storage Rules tests in CI.
- Obtain independent cryptographic and application security reviews.
- Keep API secrets only in server-side environment variables.
- Never commit Firebase service-account credentials or Gemini API keys.

---

## 12. Akshay AI assistant architecture

Akshay is a separate text-only assistant.

1. User explicitly opens Akshay and submits a prompt.
2. Frontend sends the prompt to the Netlify Function endpoint.
3. The function verifies the Firebase ID token.
4. The function validates request size and applies best-effort per-instance rate limiting.
5. It calls the Gemini API using a server-side API key.
6. It returns the assistant response to the browser.

Private chat messages are not automatically sent to Akshay. Its history is held in the current browser session and is cleared on sign-out or reload. Gemini usage may incur charges, and provider data handling depends on the selected Google AI plan and settings.

---

## 13. Java Spring Boot API

The repository contains a separate Java 21 / Spring Boot 3.5.3 service with dependencies for:

- Spring Web
- Spring Security
- Spring Validation
- Spring Actuator
- Firebase Admin SDK
- Spring Boot tests

This service is optional for the normal chat flow described above. Its existence should not be confused with the direct Firebase client path used by the frontend. Protected API operations require Firebase Admin credentials configured securely through Application Default Credentials or the hosting platform's secret mechanism. Never commit a service-account JSON file.

Before making the Java API a mandatory chat gateway, define the API contract, authentication middleware, authorization checks, scaling model and failure handling, then update the frontend deliberately.

---

## 14. Deployment and CI/CD pipeline

### Current frontend deployment

```mermaid
flowchart LR
    DEV[Developer changes code] --> GIT[Git commit and push]
    GIT --> GH[GitHub main branch]
    GH --> N[Netlify detects new commit]
    N --> INSTALL[npm install / npm ci]
    INSTALL --> CHECK[TypeScript: tsc -b]
    CHECK --> BUILD[Vite production build]
    BUILD --> DEPLOY[Publish frontend/dist]
    DEPLOY --> LIVE[Live website]
```

The Netlify configuration currently sets:
- Build base directory: frontend
- Build command: npm run build
- Publish directory: dist
- Redirect for /api/akshay to the Netlify Function
- SPA fallback redirect to /index.html

The frontend build script runs TypeScript project build followed by Vite production build. A successful Git push does not itself prove that the Netlify build succeeded; check the Netlify deploy log and published deploy.

### Firebase deployment

Firebase rules are deployed separately from the Netlify frontend. The repository's Firebase configuration points to:
- firebase/firestore.rules
- firebase/storage.rules
- firebase/firestore.indexes.json

Example commands from the repository root:

```bash
firebase deploy --only firestore:rules --config firebase/firebase.json --project YOUR_PROJECT_ID
firebase deploy --only storage --config firebase/firebase.json --project YOUR_PROJECT_ID
```

Install and use the Firebase CLI (firebase-tools), authenticate with the correct Google account and confirm the project ID before deploying. Do not assume a frontend Netlify deployment also deploys Firebase rules.

### Recommended quality pipeline

1. Developer creates a feature branch.
2. Run frontend TypeScript build.
3. Run unit tests for cryptographic helpers and application services.
4. Run Firestore Rules tests using the Firebase Emulator.
5. Run Storage Rules tests where supported.
6. Review security-sensitive changes.
7. Open a pull request and review the diff.
8. Merge to main.
9. Netlify builds and deploys the frontend.
10. Deploy Firebase Rules/indexes separately when changed.
11. Verify sign-in, two-user messaging, attachments, permissions and logs in a staging environment.
12. Promote to production.

---

## 15. Performance and scaling considerations

The project README describes a target of approximately 500 concurrent users. That is a design target, not a measured capacity guarantee.

Important workload factors include:
- Number of active browser sessions.
- Number of simultaneous listeners per user.
- Number of conversations and messages read.
- Message and attachment size.
- Number of active devices per account.
- Frequency of typing and receipt updates.
- Firestore read/write volume and billing.
- Storage egress and download traffic.
- Netlify Function concurrency and Gemini quotas.

### Existing limits in the application

- Up to 100 conversations loaded for a user.
- Latest 100 messages loaded for a conversation.
- Up to 20 recipient devices accepted by the encryption helper.
- Attachment size limit of 100 MiB.
- Text messages limited to 4,000 characters.
- Akshay's per-instance rate limit is best effort, not a durable global quota.

### Recommended scaling work

- Implement cursor-based pagination for older messages.
- Keep real-time listeners scoped to the selected chat and necessary metadata.
- Avoid frequent writes for typing; throttle and expire stale typing records.
- Measure Firestore reads/writes and Storage egress.
- Add durable server-side rate limits and abuse controls.
- Test with realistic concurrent clients using a staging Firebase project.
- Set budget alerts and provider quotas.
- Define an explicit retention strategy for large attachments and old messages.

Do not claim 500 concurrent users are supported until load tests and cost measurements demonstrate it.

---

## 16. Roadmap: five essential messaging features

These are proposed changes, not existing functionality. They must be implemented without weakening the encryption model or current security rules.

### A. Emoji reactions

**User experience:** A participant chooses an emoji on a message. Both users see reaction totals and who reacted, subject to the chosen privacy model.

**Design decision:** Store reaction state separately from the immutable message document. A possible structure is:

```text
chats/{chatId}/messages/{messageId}/reactions/{uid}
  emoji
  updatedAt
```

Rules must require chat participation, restrict the write to the authenticated user's own reaction document, validate a small allowed emoji set and verify that the target message exists. Decide whether each user can have one reaction per message or multiple reactions. Avoid allowing a user to overwrite another user's reaction.

**Encryption consideration:** Emoji reactions are metadata visible to Firebase in this proposed design. If reaction privacy must be end-to-end encrypted, reaction payloads need a separate encrypted design and more complex aggregation.

### B. Reply to a message

**User experience:** A reply shows a small quoted preview and links to the original message.

**Design:** Put the reply reference inside the encrypted message body, for example a versioned object containing text and a referenced message ID. The client resolves the referenced message from the already loaded chat history. Avoid copying plaintext quoted content into Firestore metadata.

**Encryption consideration:** The reply reference and quoted text should be encrypted inside the message envelope. Validate that the referenced message belongs to the same chat before rendering.

### C. Search messages

**User experience:** Search terms locate matching messages in a conversation.

**Design:** Initially search only the decrypted messages already loaded in the browser. Add pagination and local indexing later if needed.

**Encryption consideration:** A normal Firestore full-text index cannot search ciphertext. Uploading plaintext search indexes would undermine end-to-end encryption. A local-only index protects message text from Firebase but is limited to the data available on that device.

### D. Voice messages

**User experience:** Record, preview, cancel and send an audio clip; recipients can play it in the chat.

**Design:** Use browser MediaRecorder after requesting microphone permission. Validate duration and size, then treat the recording as a File/Blob and pass it through the existing encrypted attachment pipeline. The current attachment UI already supports audio previews; recording and lifecycle handling are the missing capabilities.

**Security and UX:** Show clear recording state, stop tracks after recording, handle denied permissions, cap duration/size, and never upload plaintext audio.

### E. Edit and pin messages

**Edit design:** Current message documents are immutable under Firestore Rules. Do not simply enable arbitrary message updates. A safer design is append-only edit events or versioned encrypted message records, with sender-only authorization, timestamp checks, edit-window policy and tamper-resistant history semantics.

**Pin design:** Store pin metadata separately from the immutable message. For a direct chat, define who may pin/unpin and whether the pin is visible to both participants. A possible structure is:

```text
chats/{chatId}/pins/{messageId}
  messageId
  pinnedBy
  pinnedAt
```

Rules must validate participant membership, the referenced message and the intended pin permissions.

### Suggested implementation order

1. Reply to messages — establishes a safe structured encrypted message body.
2. Emoji reactions — separate participant-owned reaction records.
3. Voice recording — reuses encrypted attachments.
4. Pin messages — separate pin metadata and rules.
5. Message editing — more complex because existing message immutability and signature verification must be preserved.
6. Search — improve after pagination and decide local-only search scope.

---

## 17. Testing strategy

Before each release:

- Frontend: `npm run build` from the frontend directory.
- Encryption helpers: run the repository's sealed-message tests.
- Firestore Rules: run the Firebase Emulator tests from the firebase directory.
- Two-user integration: test with two separate Google accounts/browser profiles.
- Device security: test first-use, verified, untrusted, revoked and changed-key cases.
- Attachments: test supported formats, wrong keys, corrupted ciphertext, maximum size and permission denial.
- Deployment: inspect Netlify build logs and verify the published deployment.
- Regression: confirm read receipts, delivery receipts, typing, clear-chat behavior and old-message compatibility.

A green frontend build alone does not prove that Firebase Rules, encryption or end-to-end behavior are correct.

---

## 18. Glossary for beginners

| Term | Simple meaning |
|---|---|
| Frontend | The screens and controls users see |
| Backend | Server-side logic and protected operations |
| Database | Where application data is stored |
| NoSQL | A database style based on documents rather than relational tables |
| Authentication | Proving who you are |
| Authorization | Checking what you are allowed to do |
| API | A defined way for software components to communicate |
| SDK | A library that makes it easier to use a service |
| Real-time listener | A subscription that notifies the app when data changes |
| Encryption | Converting readable information into unreadable ciphertext |
| Decryption | Turning ciphertext back into readable information using a key |
| End-to-end encryption | Encrypting at the sender and decrypting at the intended recipient |
| Public key | A key that can be shared to support encryption or signature verification |
| Private key | A secret key kept by its owner |
| Firestore Rules | Server-enforced access policies for database requests |
| CI/CD | Automated checking, building and deployment of code |
| Build | Turning source code into deployable application files |
| Deploy | Publishing a build or configuration to an environment |
| Pagination | Loading data in smaller pages instead of all at once |
| Rate limit | A cap on how frequently a user or client can make requests |

---

## 19. Key takeaways

1. React and TypeScript create the application interface.
2. Firebase Authentication handles Google sign-in.
3. Firestore stores chat data and distributes real-time changes.
4. Firebase Storage stores encrypted attachment bytes.
5. New message encryption and decryption happen in users' browsers.
6. Firestore and Storage Rules enforce access; frontend checks alone are not security.
7. Netlify hosts the frontend and runs the Akshay function.
8. The Java Spring Boot API is separate and optional in the current chat path.
9. Firebase rules deployment is separate from frontend deployment.
10. The five essential messaging features are roadmap work and require careful database and encryption design before implementation.
