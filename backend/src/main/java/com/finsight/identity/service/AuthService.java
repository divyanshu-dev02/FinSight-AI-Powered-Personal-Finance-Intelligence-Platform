package com.finsight.identity.service;

import com.finsight.common.exception.BusinessException;
import com.finsight.identity.dto.*;
import com.finsight.identity.entity.RefreshToken;
import com.finsight.identity.entity.User;
import com.finsight.identity.entity.AccountStatus;
import com.finsight.identity.repository.RefreshTokenRepository;
import com.finsight.identity.repository.UserRepository;
import com.finsight.security.JwtService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;

@Service
public class AuthService {

    private final UserRepository userRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final long refreshTtlSeconds;
    private final DemoWorkspaces demoWorkspaces;

    public AuthService(
            UserRepository userRepository,
            RefreshTokenRepository refreshTokenRepository,
            PasswordEncoder passwordEncoder,
            JwtService jwtService,
            DemoWorkspaces demoWorkspaces,
            @Value("${jwt.refresh-ttl-seconds:2592000}") long refreshTtlSeconds) {
        this.userRepository = userRepository;
        this.refreshTokenRepository = refreshTokenRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.demoWorkspaces = demoWorkspaces;
        this.refreshTtlSeconds = refreshTtlSeconds;
    }

    @Transactional
    public AuthResponse register(RegisterRequest request) {
        String email = request.email().trim().toLowerCase(java.util.Locale.ROOT);
        if (email.endsWith(DemoWorkspaces.DOMAIN) || userRepository.existsByEmail(email)) {
            throw new BusinessException("EMAIL_ALREADY_EXISTS", "A user with this email already exists");
        }

        User user = new User(
                UUID.randomUUID(),
                email,
                passwordEncoder.encode(request.password()),
                request.displayName().trim()
        );

        user = userRepository.save(user);

        return createAuthSession(user);
    }

    @Transactional
    public AuthResponse login(LoginRequest request) {
        User user = userRepository.findByEmail(request.email().toLowerCase().trim())
                .orElseThrow(() -> new BadCredentialsException("Invalid email or password"));

        if (user.getAccountStatus() != AccountStatus.ACTIVE || user.getDemoExpiresAt() != null || !passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            throw new BadCredentialsException("Invalid email or password");
        }

        user.setLastLoginAt(Instant.now());
        userRepository.save(user);

        return createAuthSession(user);
    }

    @Transactional(readOnly = true)
    public Optional<String> demoEmail(boolean hosted) {
        return activeDemo(hosted).map(User::getEmail);
    }

    @Transactional
    public Optional<AuthResponse> demoLogin(boolean hosted) {
        return activeDemo(hosted).map(user -> {
            if (hosted) {
                return createAuthSession(demoWorkspaces.open(jwtService.getAccessTtlSeconds()));
            }
            user.setLastLoginAt(Instant.now());
            return createAuthSession(user);
        });
    }

    private Optional<User> activeDemo(boolean hosted) {
        var id = hosted ? DemoCredentials.HOSTED_ID : DemoCredentials.DEMO_ID;
        var email = hosted ? DemoCredentials.HOSTED_EMAIL : DemoCredentials.DEMO_EMAIL;
        return userRepository.findById(id)
                .filter(user -> email.equals(user.getEmail())
                        && user.getAccountStatus() == AccountStatus.ACTIVE);
    }

    @Transactional
    public AuthResponse refreshToken(RefreshTokenRequest request) {
        String tokenHash = hashToken(request.refreshToken());

        RefreshToken storedToken = refreshTokenRepository.findByTokenHash(tokenHash)
                .orElseThrow(() -> new BusinessException("INVALID_REFRESH_TOKEN", "Invalid or expired refresh token"));

        if (!storedToken.isValid()) {
            throw new BusinessException("INVALID_REFRESH_TOKEN", "Refresh token is expired or revoked");
        }

        User user = storedToken.getUser();
        if (user.getAccountStatus() != AccountStatus.ACTIVE || user.isDemoExpired()) {
            throw new BadCredentialsException("User account is unavailable");
        }

        // Revoke the old token (rotation)
        storedToken.setRevokedAt(Instant.now());
        refreshTokenRepository.save(storedToken);
        return createAuthSession(user);
    }

    @Transactional
    public void logout(String rawRefreshToken) {
        if (rawRefreshToken != null && !rawRefreshToken.isBlank()) {
            String tokenHash = hashToken(rawRefreshToken);
            refreshTokenRepository.findByTokenHash(tokenHash).ifPresent(token -> {
                token.setRevokedAt(Instant.now());
                refreshTokenRepository.save(token);
            });
        }
    }

    private AuthResponse createAuthSession(User user) {
        String accessToken = jwtService.generateAccessToken(user.getId(), user.getEmail(), user.getDisplayName());
        String rawRefreshToken = UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
        String tokenHash = hashToken(rawRefreshToken);

        Instant expiresAt = Instant.now().plusSeconds(refreshTtlSeconds);
        if (user.getDemoExpiresAt() != null && user.getDemoExpiresAt().isBefore(expiresAt)) {
            expiresAt = user.getDemoExpiresAt();
        }
        RefreshToken refreshToken = new RefreshToken(user, tokenHash, expiresAt, null);
        refreshTokenRepository.save(refreshToken);

        return new AuthResponse(
                accessToken,
                rawRefreshToken,
                jwtService.getAccessTtlSeconds(),
                UserResponse.fromEntity(user)
        );
    }

    private String hashToken(String token) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(token.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 algorithm not available", e);
        }
    }
}

