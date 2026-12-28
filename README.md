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

The endpoint verifies Firebase ID tokens and limits request size and output. Its per-instance rate limit is best effort. Configure provider quotas and durable abuse controls before public use. Gemini usage can incur charges on a paid project.

Run the assistant's mocked tests with `node --test test/akshay.test.mjs` from `frontend`.

## Test a conversation

1. Open the frontend URL in two separate browser profiles or a regular and private window.
2. Sign in with a different Google account in each window. Both accounts must sign in once to create their searchable profiles.
3. In the first window, enter the second account’s full email and select **Find**, then **Chat**.
4. Send a message. The second window should show the conversation and the message automatically.

## Security and scope

The frontend uses Firebase Authentication and Firestore directly for chat. Firestore rules require a verified Google identity, limit chat and message access to participants, validate writes, and prevent directory listing. Exact-email lookups are available to signed-in users.

New messages use experimental end-to-end encryption in the browser. Compare device safety codes over a trusted channel and mark devices verified before sending. See [Encryption design and limitations](docs/encryption.md). Older messages remain unencrypted in Firestore.

The current interface supports one-to-one text chats and displays the most recent 100 messages and up to 100 conversations. Attachments now support arbitrary file types up to 100 MiB, encrypted in the browser with AES-256-GCM before upload to Firebase Storage. Image, video, audio, and PDF files can be previewed where the browser supports them; other formats can be downloaded after local decryption. Filenames, MIME types, sizes, and per-file keys are included only in the encrypted message envelope. Configure and deploy `firebase/storage.rules` with `firebase deploy --only storage --config firebase/firebase.json --project YOUR_PROJECT_ID` and ensure Firebase Storage is enabled for the project. Older image messages stored in Firestore remain readable. Groups and older-history pagination remain future work. Production deployment should also include abuse prevention, App Check, monitoring, a retention policy, and an independent cryptographic review.

## Checks

Run `npm run build` in `frontend`. Run `node --experimental-strip-types --test tests/sealed.test.mjs` there with Node 22.6 or newer to check encryption. Run `npm test` in `firebase` to check the security rules with the local Firestore emulator. The first run downloads the emulator.

The separate Spring Boot API in `backend` still provides health and token verification endpoints. It is optional for the current Firestore chat flow. Enable Firebase Admin with Application Default Credentials before using protected API functionality. Never commit a service account key.

The `docs` directory contains the original API and architecture designs. The current chat implementation uses the direct Firestore model described above.
