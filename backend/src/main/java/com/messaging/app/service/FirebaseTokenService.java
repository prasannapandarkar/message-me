package com.messaging.app.service;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseToken;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;

@Service
public class FirebaseTokenService {
    private final ObjectProvider<FirebaseAuth> firebaseAuthProvider;

    public FirebaseTokenService(ObjectProvider<FirebaseAuth> firebaseAuthProvider) {
        this.firebaseAuthProvider = firebaseAuthProvider;
    }

    public FirebaseToken verifyBearerToken(String authorization) throws FirebaseAuthException {
        FirebaseAuth firebaseAuth = firebaseAuthProvider.getIfAvailable();
        if (firebaseAuth == null) throw new FirebaseAdminUnavailableException();
        if (authorization == null || !authorization.startsWith("Bearer ")) {
            throw new InvalidFirebaseTokenException();
        }
        String token = authorization.substring(7).trim();
        if (token.isEmpty()) throw new InvalidFirebaseTokenException();
        try {
            return firebaseAuth.verifyIdToken(token, true);
        } catch (FirebaseAuthException exception) {
            throw new InvalidFirebaseTokenException();
        }
    }

    public static class FirebaseAdminUnavailableException extends RuntimeException {}
    public static class InvalidFirebaseTokenException extends RuntimeException {}
}
