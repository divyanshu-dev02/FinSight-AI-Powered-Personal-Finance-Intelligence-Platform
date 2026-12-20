package com.finsight.imports.service;

import com.finsight.common.exception.BusinessException;
import com.finsight.identity.entity.User;
import com.finsight.imports.dto.CsvPreviewResponse;
import jakarta.annotation.PreDestroy;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

/** Transient single-node analysis. Only confirmImport can post transactions. */
@Service
public class StatementJobs {
    public record Status(UUID id, String state, String message, CsvPreviewResponse preview) {}

    private static final class Job {
        final UUID owner;
        final UUID id = UUID.randomUUID();
        final Instant started = Instant.now();
        Future<?> task;
        UUID token;
        String state = "PENDING";
        String message;

        Job(UUID owner) { this.owner = owner; }
        boolean active() { return state.equals("PENDING") || state.equals("PROCESSING"); }
    }

    private final ImportService imports;
    private final Map<UUID, Job> jobs = new LinkedHashMap<>();
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(1), Thread.ofPlatform().daemon().name("statement-preview").factory());

    public StatementJobs(ImportService imports) { this.imports = imports; }

    public Status submit(MultipartFile file, UUID accountId, User user, String password, String scan) {
        if (scan != null && scan.length() > 512_000)
            throw new BusinessException("SCAN_LIMIT", "Use a smaller scan.");
        var upload = imports.prepareJob(file, accountId, user);
        synchronized (jobs) {
            if (jobs.values().stream().anyMatch(j -> j.active() && j.owner.equals(user.getId())))
                throw new BusinessException("JOB_ACTIVE", "Finish or cancel your current statement first.");
            var job = new Job(user.getId());
            try {
                job.task = workers.submit(() -> process(job, upload, accountId, user, password, scan));
            } catch (RejectedExecutionException ex) {
                throw new BusinessException("IMPORT_BUSY", "The scan queue is full. Try again shortly.");
            }
            if (jobs.size() >= 32) jobs.values().stream().filter(j -> !j.active()).findFirst()
                    .ifPresent(old -> jobs.remove(old.id));
            jobs.put(job.id, job);
            return new Status(job.id, job.state, null, null);
        }
    }

    private void process(Job job, ImportService.Upload upload, UUID account, User user, String password, String scan) {
        synchronized (jobs) {
            if (!job.active()) return;
            job.state = "PROCESSING";
        }
        try {
            var result = imports.generatePreview(upload, account, user, password, true, scan);
            synchronized (jobs) {
                UUID token = UUID.fromString(result.fileToken());
                if (!job.active()) {
                    imports.forget(token);
                    return;
                }
                job.token = token;
                job.state = result.errorRows() > 0 || scan != null || "MISMATCH".equals(result.reconciliation().status())
                        ? "REVIEW_REQUIRED" : "READY_FOR_REVIEW";
            }
        } catch (RuntimeException ex) {
            synchronized (jobs) {
                if (!job.active()) return;
                job.state = "FAILED";
                job.message = ex instanceof BusinessException ? ex.getMessage() : "Could not finish. Try a smaller export.";
            }
        }
    }

    public Status status(UUID id, User user, boolean cancel) {
        UUID token;
        String state;
        synchronized (jobs) {
            var job = jobs.get(id);
            if (job == null || !job.owner.equals(user.getId()))
                throw new BusinessException("JOB_MISSING", "Analysis unavailable. Please upload again.");
            if (cancel && job.active()) stop(job, "CANCELLED");
            token = job.token;
            state = job.state;
            if (token == null || cancel) return new Status(id, state, job.message, null);
        }
        // Never retain a second copy of the preview or return a stale version after an edit.
        return new Status(id, state, null, imports.statusPreview(token, user));
    }

    private void stop(Job job, String state) {
        job.state = state;
        job.task.cancel(true);
        workers.purge();
    }

    @Scheduled(fixedDelay = 5000)
    void expire() {
        synchronized (jobs) {
            var now = Instant.now();
            for (var job : jobs.values())
                if (job.active() && job.started.plusSeconds(120).isBefore(now)) stop(job, "EXPIRED");
            jobs.values().removeIf(j -> j.started.plusSeconds(1200).isBefore(now));
        }
    }

    @PreDestroy
    void shutdown() { workers.shutdownNow(); }
}
