package com.finsight.imports.service;

import com.finsight.categories.entity.CategoryType;
import com.finsight.categories.repository.CategoryRepository;
import com.finsight.common.exception.BusinessException;
import com.finsight.identity.entity.User;
import com.finsight.transactions.entity.TransactionDirection;
import jakarta.validation.constraints.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.List;
import java.util.UUID;

@Service
public class StatementRules {
    public record Rule(@NotBlank @Size(max=255) String merchant, @NotNull TransactionDirection direction, UUID categoryId) {}

    private final JdbcClient jdbc;
    private final CategoryRepository categories;
    public StatementRules(JdbcClient jdbc, CategoryRepository categories) {
        this.jdbc = jdbc;
        this.categories = categories;
    }

    public List<Rule> list(User owner) {
        return jdbc.sql("SELECT merchant_key, direction, category_id FROM import_category_rules WHERE user_id = :owner ORDER BY 1, 2")
                .param("owner", owner.getId())
                .query((r, i) -> new Rule(r.getString(1), TransactionDirection.valueOf(r.getString(2)), r.getObject(3, UUID.class))).list();
    }

    @Transactional
    public List<Rule> change(User owner, Rule rule) {
        return write(owner,rule,false);
    }

    @Transactional
    public void remember(User owner, Rule rule) {
        if (rule.merchant() == null || rule.merchant().isBlank() || rule.categoryId() == null) {
            throw new BusinessException("INVALID_CATEGORY_RULE", "Choose a merchant and category.");
        }
        write(owner,rule,true);
    }

    private List<Rule> write(User owner, Rule rule, boolean create) {
        boolean remove = rule.categoryId() == null;
        String where = " WHERE user_id = :owner AND merchant_key = :merchant AND direction = :direction";
        var sql = jdbc.sql(create ?
                """
                INSERT INTO import_category_rules (user_id, merchant_key, direction, category_id)
                VALUES (:owner, :merchant, :direction, :category)
                ON CONFLICT (user_id, merchant_key, direction) DO UPDATE SET category_id = EXCLUDED.category_id
                """ : (remove ? "DELETE FROM import_category_rules" :
                "UPDATE import_category_rules SET category_id = :category") + where)
                .param("owner", owner.getId()).param("merchant", StatementCategoryReview.normalizedMerchant(rule.merchant()).toLowerCase(java.util.Locale.ROOT)).param("direction", rule.direction().name());
        if (!remove) {
            var type = rule.direction() == TransactionDirection.CREDIT ? CategoryType.INCOME : CategoryType.EXPENSE;
            if (categories.findByIdAndAvailableForUser(rule.categoryId(), owner)
                    .filter(c -> c.isActive() && c.getType() == type).isEmpty())
                throw new BusinessException("INVALID_CATEGORY", "Choose an available category for this direction.");
            sql.param("category", rule.categoryId());
        }
        if (sql.update() != 1) throw new BusinessException("RULE_MISSING", "Refresh your saved rules.");
        return create ? List.of() : list(owner);
    }
}
