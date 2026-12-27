# System Design

## Project context

Firebase project: `massage-me-664c8` (display name: massage me). This identifier is safe to document; Firebase Admin credentials and service account keys must never be committed.

## Architecture decisions

- Frontend: React, TypeScript, Vite, React Router, Tailwind CSS, Firebase Client SDK.
- Backend: Java 21, Spring Boot 3, Maven, Spring Security, Firebase Admin SDK. Start as one modular monolith.
- Identity: Firebase Authentication phone OTP. The frontend sends Firebase ID tokens to protected backend routes; the backend verifies them and uses the verified UID.
- Data: Cloud Firestore. Frontend listeners provide real-time updates where rules permit. Backend Admin SDK is reserved for trusted operations that require server enforcement.
- Media: Firebase Storage when media sharing is introduced; do not put blobs in Firestore.
- Hosting: Netlify for the static frontend, a separate Java host for Spring Boot, Firebase managed services for auth and data.

## High-level architecture

```mermaid
flowchart LR
  U[User's browser or mobile web] -->|Phone OTP| FA[Firebase Authentication]
  U -->|HTTPS REST + Firebase ID token| API[Spring Boot modular monolith]
  U -->|Firestore SDK listeners, constrained by rules| FS[(Cloud Firestore)]
  API -->|Verify ID token| FA
  API -->|Firebase Admin SDK trusted reads and writes| FS
  U -. future media .-> ST[(Firebase Storage)]
  GH[GitHub deployment branch] -->|build and deploy on push| NF[Netlify frontend]
  GH -->|build and deploy pipeline| HOST[Java-compatible backend host]
  NF --> U
```

## Low-level backend structure

```mermaid
flowchart TB
  HTTP[HTTPS request] --> CORS[CORS and security filter chain]
  CORS --> AUTH[Firebase ID-token authentication filter]
  AUTH --> CTRL[REST controllers]
  CTRL --> VALID[DTO validation]
  VALID --> SVC[Application services]
  SVC --> POLICY[Identity and chat membership authorization]
  SVC --> REPO[Firestore repository adapters]
  REPO --> ADMIN[Firebase Admin SDK]
  ADMIN --> DB[(Firestore)]
  CTRL --> ERR[Consistent exception mapping]
  SVC --> AUDIT[Security event audit logging]
```

Organize modules around `auth`, `users`, `chats`, and `messages`. Keep controllers thin; services enforce business rules and repositories isolate Firestore access. Do not add WebSocket infrastructure initially: Firestore listeners cover the stated real-time need while REST handles trusted mutations.

## Phone authentication flow

```mermaid
sequenceDiagram
  participant User
  participant Web as React app
  participant Auth as Firebase Authentication
  participant API as Spring Boot API
  participant DB as Firestore
  User->>Web: Enter phone number
  Web->>Auth: Request OTP
  Auth-->>User: Deliver OTP
  User->>Web: Enter OTP
  Web->>Auth: Confirm OTP
  Auth-->>Web: Firebase ID token and verified identity
  Web->>API: POST /api/auth/verify-token with ID token
  API->>Auth: Verify token using Admin SDK
  Auth-->>API: Verified UID and claims
  API->>DB: Create or retrieve user profile by verified UID
  API-->>Web: Application user/session response
```

Do not persist OTPs or passwords. Treat the Firebase ID token as a short-lived bearer credential, transmit it only over HTTPS, and never log it. Logout clears the client Firebase session; backend logout is limited to revocation when that behavior is explicitly needed because the backend is otherwise stateless.

## Message send and receive flow

```mermaid
sequenceDiagram
  participant Sender as Sender app
  participant API as Spring Boot API
  participant DB as Firestore
  participant Receiver as Receiver app
  Sender->>API: POST message with ID token
  API->>API: Verify identity and validate request
  API->>DB: Check chat membership
  API->>DB: Write message and update chat summary with server timestamp
  DB-->>API: Commit result
  API-->>Sender: Message acknowledgement
  DB-->>Receiver: Firestore listener update, if rules authorize membership
  Receiver->>DB: Paginated history query when needed
```

Use a stable message ID for client retry idempotency. Keep the chat summary denormalized for the chat list; paginate message history by descending server timestamp plus document ID. Avoid broad collection listeners and unbounded history reads.

## API communication flow

Protected API calls use `Authorization: Bearer <Firebase ID token>`. Spring Security verifies the token, builds a principal from verified claims, and passes that identity to services. Request DTOs never define the caller's trusted UID. Services check authorization against Firestore membership before returning or mutating chat data. Return generic authentication failures and structured validation/authorization errors without exposing infrastructure details.

## Initial capacity and scaling

A stateless Spring Boot deployment with health checks and horizontal scaling is sufficient as a starting shape for 500 concurrent active users, subject to measured workload and Firestore quotas. Firestore listeners remove the need to maintain one application-server WebSocket per user. Bound request payloads and query page sizes, configure connection and request timeouts, and monitor latency, error rates, listener counts, and Firestore reads/writes. Validate the p95 API target and message sync target with a repeatable load profile before claiming them.

## Security boundaries

- Firebase Auth proves phone-number identity; Admin SDK verifies tokens server-side.
- Firestore rules use `request.auth.uid` and document membership; never trust a client-provided sender ID.
- Backend authorization checks membership on every chat/message operation, including Admin SDK paths that bypass Firestore rules.
- Restrict CORS to known frontend origins in production; require HTTPS at public ingress.
- Keep server secrets in the backend host secret manager. Frontend Vite variables are public and must only contain client configuration.
- Apply validation, request size limits, rate limits to OTP-related and search endpoints, and audit logging that excludes tokens and OTPs.

## Deployment architecture

```mermaid
flowchart LR
  DEV[Developer] -->|push| GH[GitHub]
  GH -->|configured branch build| NF[Netlify: Vite static site]
  GH -->|backend pipeline| JAVA[Java host: Spring Boot]
  NF -->|HTTPS browser traffic| CLIENT[Browser]
  CLIENT -->|HTTPS API calls| JAVA
  CLIENT -->|Firebase SDK| FB[Firebase Auth and Firestore]
  JAVA -->|Admin SDK, secret credentials| FB
```

Netlify must publish only the Vite build output and use an SPA fallback. The Spring Boot service runs separately on a Java-compatible host. Configure production origins, API base URL, Firebase client configuration, and backend secrets in their respective hosting settings. Deployment is not considered complete until repository integration, build, health check, and browser-to-API connectivity are verified.

## Open implementation choices

- Select the backend host and production domain before finalizing CORS and deployment workflow.
- Decide whether all message writes go through Spring Boot (recommended for server-assigned timestamps and consistent authorization) or whether a narrowly scoped direct-client write path is needed. Do not enable client writes until rules and retry semantics are defined.
- Define retention and deletion behavior before launch; Firestore does not automatically provide application-specific retention semantics.
