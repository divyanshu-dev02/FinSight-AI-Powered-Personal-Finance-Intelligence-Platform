package com.finsight.imports.service;

import com.finsight.common.exception.BusinessException;
import org.apache.poi.ss.usermodel.*;
import org.springframework.stereotype.Component;

import java.io.InputStream;
import java.math.BigDecimal;
import java.util.*;

@Component
public class ExcelStatementParser implements StatementParser {
    private final CsvSanitizer sanitizer;

    public ExcelStatementParser(CsvSanitizer sanitizer) {
        this.sanitizer = sanitizer;
    }

    @Override
    public List<CsvParserService.ParsedRow> parse(InputStream inputStream, String password) throws Exception {
        try (Workbook workbook = WorkbookFactory.create(inputStream, password == null || password.isBlank() ? null : password)) {
            Row heading = null;
            for (Sheet sheet : workbook) {
                Row candidate = findHeader(sheet);
                if (candidate == null) continue;
                if (heading != null) {
                    throw new BusinessException("MULTIPLE_STATEMENTS",
                            "Multiple statement sheets found. Upload each statement separately.");
                }
                heading = candidate;
            }
            if (heading == null) {
                throw new BusinessException("MISSING_HEADER",
                        "No statement header found. Include a date and amount or debit and credit columns in the first 50 rows.");
            }

            List<String> headers = StatementTableParser.headers(headerCells(heading));
            var mapping = StatementTableParser.detect(headers);
            var extras = StatementTableParser.extraColumns(headers);
            int amountIndex = headers.indexOf(mapping.amountColumn());
            boolean signedColumn = amountIndex >= 0 && extras.direction() == null && hasNegativeAmount(heading, amountIndex);
            List<CsvParserService.ParsedRow> results = new ArrayList<>();
            for (Row row : heading.getSheet()) {
                if (row.getRowNum() <= heading.getRowNum() || isRowEmpty(row)) continue;
                StatementTableParser.checkRowLimit(results.size());
                results.add(StatementTableParser.parse(name -> {
                    int index = headers.indexOf(name);
                    if (index < 0) return null;
                    Cell cell = row.getCell(index);
                    String raw = value(cell);
                    // Excel discards explicit '+' signs in numeric cells. Infer positives only
                    // when the same amount column also contains numeric negative values.
                    if (signedColumn && index == amountIndex && cell != null && cell.getCellType() == CellType.NUMERIC
                            && cell.getNumericCellValue() > 0) return "+" + raw;
                    return raw;
                }, mapping, extras, sanitizer));
            }
            return results;
        }
    }

    @Override
    public String formatName() {
        return "Excel";
    }

    private boolean hasNegativeAmount(Row heading, int index) {
        for (Row row : heading.getSheet()) {
            if (row.getRowNum() <= heading.getRowNum()) continue;
            Cell cell = row.getCell(index);
            if (cell != null && cell.getCellType() == CellType.NUMERIC && cell.getNumericCellValue() < 0) return true;
        }
        return false;
    }

    private Row findHeader(Sheet sheet) {
        for (Row row : sheet) {
            if (row.getRowNum() >= StatementTableParser.HEADER_SCAN_LIMIT) break;
            if (StatementTableParser.isHeader(headerCells(row))) return row;
        }
        return null;
    }

    private List<String> headerCells(Row row) {
        List<String> fields = new ArrayList<>();
        for (int i = 0; i < row.getLastCellNum(); i++) {
            Cell cell = row.getCell(i);
            fields.add(cell != null && cell.getCellType() == CellType.STRING ? cell.getStringCellValue().strip() : "");
        }
        return fields;
    }

    private String value(Cell cell) {
        if (cell == null) return null;
        return switch (cell.getCellType()) {
            case STRING -> cell.getStringCellValue().strip();
            case NUMERIC -> DateUtil.isCellDateFormatted(cell)
                    ? cell.getLocalDateTimeCellValue().toLocalDate().toString()
                    : BigDecimal.valueOf(cell.getNumericCellValue()).toPlainString();
            case BLANK -> null;
            default -> throw new IllegalArgumentException("Unsupported spreadsheet cell. Export values without formulas.");
        };
    }

    private boolean isRowEmpty(Row row) {
        for (Cell cell : row) {
            if (cell.getCellType() == CellType.BLANK) continue;
            if (cell.getCellType() == CellType.STRING && cell.getStringCellValue().isBlank()) continue;
            return false;
        }
        return true;
    }
}
