# Message Me

Message Me is a Google sign-in chat app. Signed-in users can find another registered user by their exact email address and exchange text messages in real time.

## Local setup

1. Install Node.js 20 or newer. Java 21 is needed for the Firestore emulator and Spring Boot API.
2. Copy `frontend/.env.example` to `frontend/.env.local` and enter the Firebase web app configuration.
3. In the Firebase console, enable **Google** under Authentication → Sign-in method. Check that your frontend domain is in Authentication → Settings → Authorized domains.
4. Create a Firestore database in the same project if one does not exist.
5. Install and deploy the chat security rules from the `firebase` directory. This changes the rules for the selected Firebase project, so review `firestore.rules` first.

   ```sh
   npm ci --legacy-peer-deps
   npx firebase login
   npx firebase deploy --only firestore:rules --project massage-me-664c8
   ```

   Use your own project ID if it differs from the example.
6. Start the frontend from `frontend`.

   ```sh
   npm ci
   npm run dev
   ```

## Akshay AI assistant

Akshay is a separate, text-only assistant powered by Gemini 3.1 Flash-Lite. It receives only prompts entered in its panel and recent Akshay replies. Private conversations are never sent automatically. Assistant history stays in the current browser session and is cleared on sign-out or reload.

1. Create an API key in [Google AI Studio](https://aistudio.google.com/api-keys). Free-tier availability and limits depend on the project and region. Google may use free-tier content to improve its products, so avoid sensitive information.
2. For local development, put `GEMINI_API_KEY=your-key` in `frontend/.env.local`, then restart `npm run dev` from `frontend`. Keep the key private and never use a `VITE_` prefix for it.
3. For Netlify, set `GEMINI_API_KEY` in the site's environment variables with Functions access and redeploy. Set `FIREBASE_PROJECT_ID` if your Firebase project differs from `massage-me-664c8`.
4. Sign in with Google, select **Akshay** in the sidebar, and send a prompt.

The endpoint verifies Firebase ID tokens and limits request size and output. Netlify configures a limit of 10 requests
per minute per IP and domain. Enforcement can take up to 10 seconds. Also set provider quotas and budget alerts before public use. Gemini usage can incur charges on a paid project.

Run the assistant's mocked tests with `node --test test/akshay.test.mjs` from `frontend`.

Akshay gives each signed-in user 20 credits per UTC calendar month. Each accepted
message costs 4 credits, for up to five messages per month. Credits are deducted
before calling Gemini, so an accepted request can still cost credits if the
provider fails. The panel shows the remaining balance. Local and Netlify endpoints
share the balance when configured for the same Firebase project.

The credit endpoint requires the updated Firestore rules. After reviewing
`firebase/firestore.rules`, deploy them from `firebase` with
`npx firebase deploy --only firestore:rules --project YOUR_PROJECT_ID` and deploy
the frontend. Set `FIREBASE_PROJECT_ID` on Netlify to the same project used by
the frontend. Run credit and API tests from `frontend` with
`node --test test/akshay.test.mjs test/akshay-credits.test.mjs`.

## Limits and cleanup

The security rules limit each account to one send or edit per second, 1,000
combined per day, and 50 uploads or 500 MiB per day. Cloud Functions delete attachments of
deleted messages, delete expired messages and remove abandoned uploads. They need
the Blaze plan. Copy `firebase/functions/.env.example` to
`firebase/functions/.env`, set the region, then from `firebase`:

```sh
npm ci --legacy-peer-deps
npm --prefix functions install
npx firebase deploy --only firestore,storage,functions --project YOUR_PROJECT_ID
gcloud firestore fields ttls list --project YOUR_PROJECT_ID
```

The last command should show `expiresAt` on `messages` as ACTIVE. Deploy the
rules and the frontend together: older frontends cannot send under these rules.

## Test a conversation

1. Open the frontend URL in two separate browser profiles or a regular and private window.
2. Sign in with a different Google account in each window. Both accounts must sign in once to create their searchable profiles.
3. In the first window, enter the second account’s full email and select **Find**, then **Chat**.
4. Send a message. The second window should show the conversation and the message automatically.

## Security and scope

Chat actions include encrypted replies and text edits, groups of 3–8 members,
and optional expiring text messages. Group members accept invitations before
joining. Admins can invite and promote members, and anyone can leave. The last
admin leaving transfers admin status to a remaining member.
Groups share the existing 20-device encryption limit across all members. Search
filters decrypted messages already loaded in the browser. Scroll to the top
to load earlier pages. Online sharing is opt-in in the top-left Settings menu and publishes a recent activity
timestamp to signed-in users while enabled.

The chat options menu sets the disappearing-text timer for future messages in
that chat. The selection is saved in the current browser. Options include off,
1 hour, 1 day, 7 days, and 30 days.

For these features, deploy both Firestore rules and indexes from `firebase`.
Review any proposed index changes before confirming the deployment.

```powershell
npx firebase deploy --only firestore:rules,firestore:indexes --project YOUR_PROJECT_ID
```

The index configuration enables Firestore TTL on `messages.expiresAt`. The app
hides expired text locally at the selected time. Firestore deletion is asynchronous
and can occur later. Expiry currently applies to text messages, and recipients may
retain copies. TTL deletion can incur charges. Group names, membership, reactions,
and presence are visible metadata.

The frontend uses Firebase Authentication and Firestore directly for chat. Firestore rules require a verified Google identity, limit chat and message access to participants, validate writes, and prevent directory listing. Exact-email lookups are available to signed-in users.

New messages use experimental end-to-end encryption in the browser. Compare device safety codes over a trusted channel and mark devices verified before sending. See [Encryption design and limitations](docs/encryption.md). Older messages remain unencrypted in Firestore.

The current interface supports one-to-one text chats and displays the most recent 100 messages and up to 100 conversations. Attachments now support arbitrary file types up to 100 MiB, encrypted in the browser with AES-256-GCM before upload to Firebase Storage. Image, video, audio, and PDF files can be previewed where the browser supports them; other formats can be downloaded after local decryption. Filenames, MIME types, sizes, and per-file keys are included only in the encrypted message envelope. Configure and deploy `firebase/storage.rules` with `firebase deploy --only storage --config firebase/firebase.json --project YOUR_PROJECT_ID` and ensure Firebase Storage is enabled for the project. Older image messages stored in Firestore remain readable. Groups and older-history pagination remain future work. Production deployment should also include abuse prevention, App Check, monitoring, a retention policy, and an independent cryptographic review.

## Checks

Run `npm run build` in `frontend`. Run `node --experimental-strip-types --test tests/sealed.test.mjs` there with Node 22.6 or newer to check encryption. Run `npm test` in `firebase` to check the security rules with the local Firestore emulator. The first run downloads the emulator.

The separate Spring Boot API in `backend` still provides health and token verification endpoints. It is optional for the current Firestore chat flow. Enable Firebase Admin with Application Default Credentials before using protected API functionality. Never commit a service account key.

The `docs` directory contains the original API and architecture designs. The current chat implementation uses the direct Firestore model described above.
