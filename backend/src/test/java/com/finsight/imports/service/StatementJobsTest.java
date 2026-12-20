package com.finsight.imports.service;

import com.finsight.common.exception.BusinessException;
import com.finsight.identity.entity.User;
import com.finsight.imports.dto.CsvPreviewResponse;
import org.junit.jupiter.api.Test;
import org.springframework.web.multipart.MultipartFile;

import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class StatementJobsTest {
    @Test
    void cancellingLateCompletionDropsThePreviewAndDuplicateActiveWorkIsBlocked() throws Exception {
        var imports = mock(ImportService.class);
        var service = new StatementJobs(imports);
        var user = mock(User.class);
        when(user.getId()).thenReturn(UUID.randomUUID());
        var account = UUID.randomUUID();
        var file = mock(MultipartFile.class);
        var start = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        var preview = mock(CsvPreviewResponse.class);
        var token = UUID.randomUUID();
        when(preview.fileToken()).thenReturn(token.toString());
        var forgotten = new CountDownLatch(1);
        doAnswer(invocation -> { forgotten.countDown(); return null; }).when(imports).forget(token);
        when(imports.generatePreview((ImportService.Upload) null, account, user, null, true, null))
                .thenAnswer(call -> {
                    start.countDown();
                    try { finish.await(5, TimeUnit.SECONDS); }
                    catch (InterruptedException ignored) { /* Simulate a parser finishing after cancellation. */ }
                    return preview;
                });
        try {
            var id = service.submit(file, account, user, null, null).id();
            assertThat(start.await(3, TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(() -> service.submit(file, account, user, null, null))
                    .isInstanceOf(BusinessException.class);
            assertThat(service.status(id, user, true).state()).isEqualTo("CANCELLED");
            finish.countDown();
            // Wait outside Mockito so verification cannot hold the same mock's monitor.
            assertThat(forgotten.await(3, TimeUnit.SECONDS)).isTrue();
            verify(imports).forget(token);
            assertThat(service.status(id, user, false).preview()).isNull();
        } finally {
            finish.countDown();
            service.shutdown();
        }
    }
}
