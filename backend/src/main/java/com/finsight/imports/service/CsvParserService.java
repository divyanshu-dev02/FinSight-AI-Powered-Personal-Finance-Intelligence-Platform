package com.finsight.imports.service;

import com.finsight.common.exception.BusinessException;
import com.finsight.imports.dto.CsvColumnMapping;
import com.finsight.imports.dto.StatementEvidence;
import com.finsight.transactions.entity.TransactionDirection;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVParser;
import org.apache.commons.csv.CSVRecord;
import org.springframework.stereotype.Service;

import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.BufferedReader;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.*;

@Service
public class CsvParserService {

    private final CsvSanitizer sanitizer;

    public CsvParserService(CsvSanitizer sanitizer) {
        this.sanitizer = sanitizer;
    }

    private record Layout(List<String> headers, CSVFormat format, int offset) {}

    private static BufferedReader reader(InputStream input) {
        return new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8.newDecoder()));
    }

    // Probe the actual heading line before parsing records, since bank metadata can have
    // different delimiters or field counts. Keep custom first-row mappings available.
    private Layout layout(BufferedReader reader) throws IOException {
        Layout fallback = null;
        for (int i = 0; i < StatementTableParser.HEADER_SCAN_LIMIT; i++) {
            String line = reader.readLine();
            if (line == null) break;
            line = line.replaceFirst("^\uFEFF", "");
            if (line.isBlank()) continue;
            for (char delimiter : new char[]{',', '\t', ';'}) {
                if (line.indexOf(delimiter) < 0) continue;
                CSVFormat format = CSVFormat.DEFAULT.builder().setDelimiter(delimiter)
                        .setIgnoreHeaderCase(true).setTrim(true).setIgnoreEmptyLines(true).build();
                List<String> fields;
                try (CSVParser probe = CSVParser.parse(line, format)) {
                    fields = probe.getRecords().getFirst().toList();
                } catch (java.io.UncheckedIOException ignored) {
                    continue; // A different delimiter may fit this heading.
                }
                if (StatementTableParser.isHeader(fields)) {
                    return new Layout(StatementTableParser.headers(fields), format, i);
                }
                if (i == 0 && fallback == null) fallback = new Layout(fields, format, i);
            }
        }
        if (fallback != null) return new Layout(StatementTableParser.headers(fallback.headers()), fallback.format(), 0);
        throw new BusinessException("MISSING_HEADER",
                "No statement header found. Include a date and amount or debit and credit columns in the first 50 lines.");
    }

    public List<CSVRecord> parseRecords(InputStream inputStream) throws Exception {
        try (BufferedReader input = reader(inputStream)) {
            input.mark(256 * 1024);
            var layout = layout(input);
            input.reset();
            for (int i = 0; i <= layout.offset(); i++) input.readLine();
            CSVFormat format = layout.format().builder().setHeader(layout.headers().toArray(String[]::new)).build();
            try (CSVParser parser = new CSVParser(input, format)) {
                List<CSVRecord> records = new ArrayList<>();
                for (CSVRecord record : parser) {
                    StatementTableParser.checkRowLimit(records.size());
                    records.add(record);
                }
                return records;
            }
        }
    }

    public List<String> extractHeaders(InputStream inputStream) throws Exception {
        try (BufferedReader input = reader(inputStream)) {
            return layout(input).headers();
        }
    }

    public CsvColumnMapping detectMapping(List<String> headers) {
        return StatementTableParser.detect(headers);
    }

    public ParsedRow parseRow(CSVRecord record, CsvColumnMapping mapping) {
        if (!record.isConsistent()) return ParsedRow.error("Column count differs from the header. Quote amounts containing commas.");
        var extras = StatementTableParser.extraColumns(record.getParser().getHeaderNames());
        return StatementTableParser.parse(name -> name != null && record.isMapped(name) ? record.get(name) : null,
                mapping, extras, sanitizer);
    }

    public LocalDate parseDate(String raw) {
        return StatementTableParser.date(raw);
    }

    public BigDecimal parseAmount(String raw) {
        return StatementTableParser.amount(raw);
    }

    public record ParsedRow(
            boolean valid,
            LocalDate date,
            String description,
            String merchant,
            BigDecimal amount,
            TransactionDirection direction,
            String categoryName,
            String error,
            String currencyCode,
            Integer scanPage,
            StatementEvidence evidence
    ) {
        public ParsedRow(boolean valid, LocalDate date, String description, String merchant, BigDecimal amount,
                         TransactionDirection direction, String categoryName, String error, String currencyCode, Integer scanPage) {
            this(valid, date, description, merchant, amount, direction, categoryName, error, currencyCode, scanPage, null);
        }

        public ParsedRow withEvidence(StatementEvidence source) {
            return new ParsedRow(valid, date, description, merchant, amount, direction, categoryName, error, currencyCode, scanPage, source);
        }

        public ParsedRow reject(String reason) {
            return new ParsedRow(false, date, description, merchant, null, null, categoryName, reason, currencyCode, scanPage, evidence);
        }

        public ParsedRow(boolean valid, LocalDate date, String description, String merchant, BigDecimal amount,
                         TransactionDirection direction, String categoryName, String error, String currencyCode) {
            this(valid, date, description, merchant, amount, direction, categoryName, error, currencyCode, null);
        }

        public ParsedRow(boolean valid, LocalDate date, String description, String merchant, BigDecimal amount,
                         TransactionDirection direction, String categoryName, String error) {
            this(valid, date, description, merchant, amount, direction, categoryName, error, null);
        }

        public static ParsedRow success(LocalDate date, String description, String merchant,
                                        BigDecimal amount, TransactionDirection direction, String categoryName) {
            return new ParsedRow(true, date, description, merchant, amount, direction, categoryName, null);
        }

        public static ParsedRow error(String error) {
            return new ParsedRow(false, null, null, null, null, null, null, error);
        }
    }
}
