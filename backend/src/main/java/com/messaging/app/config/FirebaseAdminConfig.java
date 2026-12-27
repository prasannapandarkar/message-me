package com.messaging.app.config;

import com.google.auth.oauth2.GoogleCredentials;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.auth.FirebaseAuth;
import java.io.IOException;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
@ConditionalOnProperty(name = "app.firebase.admin.enabled", havingValue = "true")
public class FirebaseAdminConfig {
    @Bean
    FirebaseApp firebaseApp() throws IOException {
        List<FirebaseApp> existing = FirebaseApp.getApps();
        if (!existing.isEmpty()) return existing.getFirst();
        FirebaseOptions options = FirebaseOptions.builder()
            .setCredentials(GoogleCredentials.getApplicationDefault())
            .setProjectId(System.getenv().getOrDefault("FIREBASE_PROJECT_ID", "massage-me-664c8"))
            .build();
        return FirebaseApp.initializeApp(options);
    }

    @Bean
    FirebaseAuth firebaseAuth(FirebaseApp firebaseApp) {
        return FirebaseAuth.getInstance(firebaseApp);
    }
}
