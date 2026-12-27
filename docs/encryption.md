# Encrypted chat

New text messages are encrypted in the sender’s browser. The app uses JOSE general JWE with ECDH-ES+A256KW and A256GCM for each active recipient device, then signs the encrypted envelope with ES256. The signed envelope binds the chat, message, sender and device identifiers. Firestore stores the signed ciphertext and routing metadata. The client verifies the signature and context before displaying decrypted text.

Each browser profile creates non-exportable P-256 private keys in IndexedDB. Public keys are registered in Firestore. Device safety codes are SHA-256 fingerprints of the account ID, device ID and public keys. When a contact has exactly one device on first use, the browser automatically pins its key. This is trust on first use and does not independently verify the person’s identity. Compare the full code with the device owner over a trusted independent channel and mark it verified for stronger assurance. Additional devices require manual verification before sending. A changed pinned key blocks use. Users can revoke their other devices in the panel.

## Limitations

- This is an experimental implementation. The protocol and key lifecycle have not received an independent security audit. Obtain a specialist review before using it for sensitive production conversations.
- There is no ratchet or forward secrecy against later compromise of a device’s long-term decryption key. Recorded messages encrypted for that device could then be decrypted.
- New devices cannot decrypt earlier messages. Clearing browser data can permanently destroy access to that browser’s encrypted history. Keep a trusted device available.
- Older messages and earlier chat previews already stored in Firestore remain plaintext. The app labels older messages and stops writing plaintext previews. There is no automatic migration or deletion.
- Firestore still sees account IDs, device IDs, message timing and conversation membership. Browser extensions, malicious scripts served by the app, or a compromised endpoint can access displayed messages or use local keys.
- Deploy over HTTPS. Safety-code verification requires an independent trusted channel. Firebase rules cannot verify JWS or JWE cryptography; clients perform that verification.
