package com.messaging.app.controller;

import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseToken;
import com.messaging.app.service.FirebaseTokenService;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AuthController {
    private final FirebaseTokenService firebaseTokenService;

    public AuthController(FirebaseTokenService firebaseTokenService) {
        this.firebaseTokenService = firebaseTokenService;
    }

    @PostMapping("/api/auth/verify-token")
    public ResponseEntity<Map<String, Object>> verifyToken(
        @RequestHeader(value = "Authorization", required = false) String authorization
    ) {
        try {
            FirebaseToken token = firebaseTokenService.verifyBearerToken(authorization);
            return ResponseEntity.ok(Map.of(
                "uid", token.getUid(),
                "phoneNumberVerified", token.getClaims().containsKey("phone_number")
            ));
        } catch (FirebaseTokenService.FirebaseAdminUnavailableException exception) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(Map.of("code", "firebase_admin_unavailable", "message", "Authentication service is not configured."));
        } catch (FirebaseTokenService.InvalidFirebaseTokenException | FirebaseAuthException exception) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .body(Map.of("code", "invalid_token", "message", "The sign-in token is invalid or expired."));
        }
    }
}
