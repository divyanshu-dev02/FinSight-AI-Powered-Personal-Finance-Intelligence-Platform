package com.finsight.imports.controller;

import com.finsight.common.dto.ApiResponse;
import com.finsight.identity.entity.User;
import com.finsight.identity.service.UserService;
import com.finsight.imports.dto.ConfirmImportRequest;
import com.finsight.imports.dto.CsvPreviewResponse;
import com.finsight.imports.dto.CsvPreviewRow;
import com.finsight.imports.dto.ImportBatchResponse;
import com.finsight.imports.service.ImportService;
import com.finsight.imports.service.StatementJobs;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/transactions")
@Tag(name = "Statement Ingestion", description = "Bank statement review, import and batch tracking")
@SecurityRequirement(name = "bearerAuth")
public class ImportController {

    private final ImportService importService;
    private final UserService userService;
    private final StatementJobs jobs;

    private final com.finsight.imports.service.StatementRules rules;

    public ImportController(ImportService importService, UserService userService,
                            com.finsight.imports.service.StatementRules rules, StatementJobs jobs) {
        this.jobs = jobs;
        this.rules = rules;
        this.importService = importService;
        this.userService = userService;
    }

    @PostMapping(value = "/import/jobs", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<ApiResponse<StatementJobs.Status>> start(@RequestParam MultipartFile file,
            @RequestParam UUID accountId, @RequestParam(required = false) String password,
            @RequestParam(required = false) String scan, Authentication auth) {
        var status = jobs.submit(file, accountId, userService.findEntityByEmail(auth.getName()), password, scan);
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).body(ApiResponse.success(status));
    }

    @GetMapping("/import/jobs/{id}")
    public ResponseEntity<ApiResponse<StatementJobs.Status>> status(@PathVariable UUID id, Authentication auth) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                jobs.status(id, userService.findEntityByEmail(auth.getName()), false)));
    }

    @DeleteMapping("/import/jobs/{id}")
    public ResponseEntity<ApiResponse<StatementJobs.Status>> cancel(@PathVariable UUID id, Authentication auth) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                jobs.status(id, userService.findEntityByEmail(auth.getName()), true)));
    }

    @PostMapping(value = "/import/preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(summary = "Upload statement (CSV, PDF, Excel) and get parsed preview with auto-detected columns")
    public ResponseEntity<ApiResponse<CsvPreviewResponse>> previewStatement(
            @RequestParam("file") MultipartFile file,
            @RequestParam("accountId") UUID accountId,
            @RequestParam(value = "password", required = false) String password,
            @RequestParam(value = "scan", required = false) String scan,
            @RequestParam(value = "includeAllRows", defaultValue = "false") boolean includeAllRows,
            Authentication authentication) {
        User user = userService.findEntityByEmail(authentication.getName());
        CsvPreviewResponse preview = importService.generatePreview(file, accountId, user, password, includeAllRows, scan);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(preview));
    }

    @GetMapping("/import/previews/{token}/rows")
    @Operation(summary = "Review another page of a statement preview")
    public ApiResponse<List<CsvPreviewRow>> getPreviewRows(@PathVariable UUID token,
            @RequestParam(defaultValue = "0") int page, Authentication authentication) {
        return ApiResponse.success(importService.getPreviewRows(token,
                userService.findEntityByEmail(authentication.getName()), page));
    }

    @PostMapping("/import/confirm")
    @Operation(summary = "Confirm statement import and batch-persist valid transactions")
    public ResponseEntity<ApiResponse<ImportBatchResponse>> confirmImport(
            @Valid @RequestBody ConfirmImportRequest request,
            Authentication authentication) {
        User user = userService.findEntityByEmail(authentication.getName());
        ImportBatchResponse response = importService.confirmImport(request, user);
        return ResponseEntity.ok(ApiResponse.success(response));
    }

    @PostMapping("/import/previews/{token}/correct")
    public ResponseEntity<ApiResponse<CsvPreviewResponse>> correct(@PathVariable UUID token,
            @Valid @RequestBody com.finsight.imports.dto.StatementCorrection correction, Authentication auth) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                importService.correct(token, userService.findEntityByEmail(auth.getName()), correction)));
    }

    @GetMapping("/import/rules")
    public ResponseEntity<ApiResponse<List<com.finsight.imports.service.StatementRules.Rule>>> rules(Authentication auth) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(rules.list(userService.findEntityByEmail(auth.getName()))));
    }

    @PutMapping("/import/rules")
    public ResponseEntity<ApiResponse<List<com.finsight.imports.service.StatementRules.Rule>>> changeRule(
            @Valid @RequestBody com.finsight.imports.service.StatementRules.Rule rule, Authentication auth) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(ApiResponse.success(rules.change(userService.findEntityByEmail(auth.getName()), rule)));
    }

    @GetMapping("/imports")
    @Operation(summary = "List all import batches for the authenticated user")
    public ResponseEntity<ApiResponse<List<ImportBatchResponse>>> getImportBatches(Authentication authentication) {
        User user = userService.findEntityByEmail(authentication.getName());
        List<ImportBatchResponse> batches = importService.getImportBatchesForUser(user);
        return ResponseEntity.ok(ApiResponse.success(batches));
    }

    @GetMapping("/imports/{batchId}")
    @Operation(summary = "Get details and metrics of a specific import batch")
    public ResponseEntity<ApiResponse<ImportBatchResponse>> getImportBatch(
            @PathVariable UUID batchId,
            Authentication authentication) {
        User user = userService.findEntityByEmail(authentication.getName());
        ImportBatchResponse batch = importService.getImportBatchById(batchId, user);
        return ResponseEntity.ok(ApiResponse.success(batch));
    }
}
