package com.finsight.imports.service;

import com.finsight.common.exception.BusinessException;
import com.finsight.identity.entity.User;
import com.finsight.imports.service.CsvParserService.ParsedRow;
import com.finsight.transactions.entity.Transaction;
import org.springframework.jdbc.core.simple.JdbcClient;
import java.util.*;
import java.time.LocalDate;
import java.math.BigDecimal;

final class TransferReview {
    private record Key(LocalDate date, BigDecimal amount, String channel, String reference, String direction) {}
    private record Candidate(UUID id, UUID account, Key key) {}
    private static Key key(LocalDate date, BigDecimal amount, String direction, Narration n) {
        if (n.reference() == null || n.reference().length() < 8 || n.channel() == null ||
                !Set.of("UPI","NEFT","IMPS","RTGS").contains(n.channel())) return null;
        return new Key(date, amount.stripTrailingZeros(), n.channel(), n.reference(), direction);
    }
    private static Key key(ParsedRow row) {
        if (!row.valid()) return null;
        return key(row.date(), row.amount(), row.direction().name(), Narration.parse(row.description(), row.merchant()));
    }

    // Require a one-to-one pair. Amount, name or date alone never link accounts.
    private final Map<Key,Candidate> matches = new HashMap<>();
    TransferReview(JdbcClient jdbc, User owner, UUID accountId, String currency, List<ParsedRow> rows) {
        Map<Key,Integer> counts = new HashMap<>();
        for (var row : rows) {
            var k = key(row);
            if (k != null) counts.merge(k, 1, Integer::sum);
        }
        if (counts.isEmpty()) return;
        var dates = counts.keySet().stream().map(Key::date).toList();
        Set<Key> ambiguous = new HashSet<>();
        jdbc.sql("""
            SELECT t.id,t.account_id,t.transaction_date,t.amount,t.description,t.direction
            FROM transactions t JOIN financial_accounts a ON a.id=t.account_id AND a.user_id=t.user_id
            WHERE t.user_id=:owner AND t.account_id<>:account AND t.currency=:currency AND a.is_active
              AND NOT t.is_transfer AND t.transaction_date BETWEEN :start AND :end
            """).param("owner", owner.getId()).param("account", accountId).param("currency", currency)
                .param("start",Collections.min(dates)).param("end",Collections.max(dates))
                .query((r,i) -> new Candidate(r.getObject(1, UUID.class), r.getObject(2, UUID.class),
                        key(r.getObject(3,LocalDate.class), r.getBigDecimal(4), "CREDIT".equals(r.getString(6)) ? "DEBIT" : "CREDIT",
                                Narration.parse(r.getString(5), null))))
                .list().forEach(c -> {
                    if (counts.getOrDefault(c.key(),0) == 1 && matches.putIfAbsent(c.key(),c) != null) ambiguous.add(c.key());
                });
        ambiguous.forEach(matches::remove);
    }

    UUID suggestion(ParsedRow row) {
        var candidate = matches.get(key(row));
        return candidate == null ? null : candidate.id();
    }

    void link(JdbcClient jdbc, User user, UUID account, Transaction transaction, ParsedRow row, UUID expected) {
        var other = matches.get(key(row));
        if (other == null || !other.id().equals(expected) || jdbc.sql("""
                UPDATE transactions SET is_transfer=true,transfer_account_id=:account,transfer_transaction_id=:newId,
                    updated_at=now() WHERE id=:id AND user_id=:owner AND account_id=:other AND NOT is_transfer
                    AND amount=:amount AND transaction_date=:date AND direction<>:direction AND currency=:currency
                """).param("account",account).param("newId",transaction.getId()).param("id",other.id())
                .param("owner",user.getId()).param("other",other.account()).param("amount",row.amount())
                .param("date",row.date()).param("direction", row.direction().name()).param("currency",transaction.getCurrency())
                .update() != 1) throw new BusinessException("TRANSFER_CHANGED","Review this transfer again before importing.");
        transaction.setTransfer(true);
        transaction.setTransferAccountId(other.account());
        transaction.setTransferTransactionId(other.id());
    }
}
