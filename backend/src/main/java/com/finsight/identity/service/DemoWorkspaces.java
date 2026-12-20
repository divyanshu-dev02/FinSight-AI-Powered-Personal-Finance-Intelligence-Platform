package com.finsight.identity.service;

import com.finsight.common.exception.BusinessException;
import com.finsight.identity.entity.User;
import com.finsight.identity.repository.UserRepository;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.UUID;

@Service
public class DemoWorkspaces {
    static final String DOMAIN = "@session.finsight.invalid";
    private final JdbcTemplate jdbc;
    private final UserRepository users;
    private final String seed;

    public DemoWorkspaces(JdbcTemplate jdbc, UserRepository users) throws IOException {
        this.jdbc = jdbc;
        this.users = users;
        this.seed = new ClassPathResource("demo/seed.sql").getContentAsString(StandardCharsets.UTF_8);
    }

    @Transactional
    public User open(long lifetimeSeconds) {
        // Serialize allocation only. No locks on personal accounts or the shared template.
        jdbc.execute("SELECT pg_advisory_xact_lock(72414022)");
        if (jdbc.queryForObject("SELECT count(*) FROM users WHERE demo_expires_at > now()", Long.class) >= 100) {
            throw new BusinessException("DEMO_BUSY", "All demo sessions are in use. Please retry in a few minutes.");
        }
        UUID id = UUID.randomUUID();
        var user = new User(id, id + DOMAIN, "disabled", "FinSight Demo");
        user.setDemoExpiresAt(Instant.now().plusSeconds(lifetimeSeconds));
        user = users.saveAndFlush(user);
        // Transaction-local settings cannot leak to the next connection pool borrower.
        jdbc.queryForObject("SELECT set_config('finsight.demo_workspace', ?, true)", String.class, id.toString());
        jdbc.execute(seed);
        return user;
    }

    @Scheduled(initialDelay = 30000, fixedDelay = 300000)
    @Transactional
    public int purgeExpired() {
        // Foreign keys cascade only from the expired, server-created workspace owner.
        return jdbc.update("""
                DELETE FROM users WHERE demo_expires_at <= now()
                AND email = id::text || ? AND password_hash = 'disabled'
                """, DOMAIN);
    }
}
