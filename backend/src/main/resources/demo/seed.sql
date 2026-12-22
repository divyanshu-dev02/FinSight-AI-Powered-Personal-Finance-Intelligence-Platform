CREATE TEMP TABLE demo_seed_context ON COMMIT DROP AS
SELECT id AS user_id, (now() AT TIME ZONE time_zone)::date AS today,
       date_trunc('month', now() AT TIME ZONE time_zone)::date AS month_start,
       CASE WHEN demo_expires_at IS NOT NULL THEN 'session/' || id::text || '/'
            WHEN email = 'demo@finsight.local' THEN 'finsight-hosted-demo-v1/' ELSE 'finsight-demo-v1/' END AS fixture_prefix
FROM users
WHERE CASE WHEN nullif(current_setting('finsight.demo_workspace', true), '') IS NOT NULL
      THEN id::text = current_setting('finsight.demo_workspace', true) AND demo_expires_at > now()
      WHEN current_setting('finsight.demo_mode', true) = 'hosted'
      THEN id = 'd6422a31-8c2d-4cb8-9a56-b0ffccb54bda' AND email = 'demo@finsight.local'
      ELSE id = '11111111-1111-1111-1111-111111111111' AND email = 'divyanshu@finsight.local'
      END;

INSERT INTO financial_accounts (id, user_id, name, type, currency, opening_balance, institution_label)
SELECT md5(demo.fixture_prefix || 'account/' || fixture.key)::uuid, demo.user_id, fixture.name,
       fixture.type, fixture.currency, fixture.opening_balance, 'Synthetic demo'
FROM demo_seed_context demo
CROSS JOIN (VALUES
    ('everyday', 'Demo Everyday', 'BANK_ACCOUNT', 'INR', 18000),
    ('savings', 'Demo Savings', 'BANK_ACCOUNT', 'INR', 22000),
    ('card', 'Demo Credit Card', 'CREDIT_CARD', 'INR', -1500),
    ('pocket', 'Demo Pocket', 'DIGITAL_WALLET', 'INR', 2000),
    ('travel', 'Demo Travel Wallet', 'DIGITAL_WALLET', 'USD', 300)
) AS fixture(key, name, type, currency, opening_balance)
ON CONFLICT DO NOTHING;

-- Five complete months and the current month to date. Keys are stable across re-seeds.
CREATE TEMP TABLE demo_months ON COMMIT DROP AS
SELECT demo.*, (demo.month_start + make_interval(months => offset_month))::date AS fixture_month, offset_month
FROM demo_seed_context demo CROSS JOIN generate_series(-5, 0) AS months(offset_month);

WITH sample_rows AS (
    SELECT m.*, row.*
    FROM demo_months m
    CROSS JOIN LATERAL (VALUES
        ('payroll',     1, 'everyday', 'INR', 62000.00, 'CREDIT', 'Salary', 'Demo Studio', 'Monthly salary'),
        ('rent',        3, 'everyday', 'INR', 16500.00, 'DEBIT', 'Rent & Housing', 'Demo Homes', 'Apartment rent'),
        ('internet',    5, 'everyday', 'INR', CASE WHEN offset_month = 0 THEN 999 ELSE 799 END, 'DEBIT', 'Utilities', 'Demo Broadband', 'Internet bill'),
        ('groceries',   7, 'everyday', 'INR', 2450 + 350 * offset_month, 'DEBIT', 'Groceries', 'Demo Fresh Market', 'Weekly groceries'),
        ('streaming',   9, 'everyday', 'INR', 299, 'DEBIT', 'Entertainment', 'Demo Stream', 'Streaming subscription'),
        ('dining',     CASE WHEN offset_month = 0 THEN 11 ELSE 14 END, 'everyday', 'INR',
            CASE WHEN offset_month = 0 THEN 1750 ELSE 650 END, 'DEBIT', 'Dining Out', 'Demo Cafe', 'Weekend dinner'),
        ('groceries-2',17, 'everyday', 'INR', CASE WHEN offset_month = 0 THEN 1980 ELSE 1575 END, 'DEBIT', 'Groceries', 'Demo Fresh Market', 'Weekly groceries'),
        ('commute',    CASE WHEN offset_month = 0 THEN 18 ELSE 15 END, 'everyday', 'INR', 1200, 'DEBIT', 'Transportation', 'Demo Metro', 'Metro pass'),
        ('mobile',     25, 'everyday', 'INR', 499, 'DEBIT', 'Utilities', 'Demo Mobile', 'Mobile phone plan'),
        ('travel-pass',20, 'travel', 'USD', CASE WHEN offset_month = 0 THEN 28 ELSE 18 END, 'DEBIT', 'Transportation', 'Demo Rail', 'Travel day pass'),
        ('course',      2, 'card', 'INR', 1500, 'DEBIT', 'Education', 'Demo Academy', 'Card purchase - online course')
    ) AS row(key, day, account_key, currency, amount, direction, category, merchant, description)
    UNION ALL
    SELECT m.*, 'chai-' || day, day, 'everyday', 'INR', 25.50, 'DEBIT', 'Dining Out', 'Demo Chai', 'UPI/DR/Demo Chai'
    FROM demo_months m CROSS JOIN generate_series(1, 28, 3) AS visits(day)
    UNION ALL
    SELECT m.*, extra.key, extra.day, extra.account_key, extra.currency, extra.amount,
           extra.direction, extra.category, extra.merchant, extra.description
    FROM demo_months m JOIN (VALUES
        (-5, 'desk',        12, 'everyday', 'INR', 7400, 'DEBIT', 'Shopping', 'Demo Furniture', 'Work desk'),
        (-4, 'project',     23, 'everyday', 'INR', 12500, 'CREDIT', 'Freelance', 'Demo Design Co', 'Brand design project'),
        (-3, 'checkup',     16, 'everyday', 'INR', 3250, 'DEBIT', 'Healthcare', 'Demo Clinic', 'Health checkup'),
        (-2, 'bonus',       12, 'everyday', 'INR', 6000, 'CREDIT', 'Other Income', 'Demo Studio', 'Project bonus'),
        (-2, 'luggage',     22, 'everyday', 'INR', 4750, 'DEBIT', 'Shopping', 'Demo Travel Store', 'Cabin bag'),
        (0, 'electricity',  13, 'everyday', 'INR', 1500, 'DEBIT', 'Utilities', 'Demo Energy', 'Electricity bill'),
        (0, 'freelance',    15, 'everyday', 'INR', 8500, 'CREDIT', 'Freelance', 'Demo Design Co', 'Freelance design project'),
        (0, 'headphones',   20, 'everyday', 'INR', 6499, 'DEBIT', 'Shopping', 'Demo Electronics', 'One-off headphones purchase'),
        (0, 'travel-book',  22, 'travel', 'USD', 36, 'DEBIT', 'Education', 'Demo Books', 'Travel guide'),
        (0, 'groceries-3',  23, 'everyday', 'INR', 1350, 'DEBIT', 'Groceries', 'Demo Fresh Market', 'Weekly groceries')
    ) AS extra(month_number, key, day, account_key, currency, amount, direction, category, merchant, description)
        ON extra.month_number = m.offset_month
), dated AS (
    SELECT rows.*, fixture_month + (day - 1) AS posted_date
    FROM sample_rows rows
)
INSERT INTO transactions (id, user_id, account_id, category_id, amount, currency, direction,
                          description, merchant, transaction_date, posted_date, source)
SELECT md5(dated.fixture_prefix || 'transaction/' || dated.fixture_month || '/' || dated.key)::uuid,
       dated.user_id, accounts.id, categories.id, dated.amount, dated.currency, dated.direction,
       dated.description, dated.merchant, dated.posted_date, dated.posted_date, 'SYSTEM'
FROM dated
JOIN financial_accounts accounts ON accounts.id = md5(dated.fixture_prefix || 'account/' || dated.account_key)::uuid
                                 AND accounts.user_id = dated.user_id
JOIN categories ON categories.user_id IS NULL AND categories.name = dated.category
WHERE dated.posted_date <= dated.today
ON CONFLICT DO NOTHING;

-- Linked transfer legs exercise the exclusion from spending and income reports.
INSERT INTO transactions (id, user_id, account_id, category_id, amount, currency, direction, description,
                          merchant, transaction_date, posted_date, source, is_transfer,
                          transfer_account_id, transfer_transaction_id)
SELECT md5(demo.fixture_prefix || move.key || demo.fixture_month || '/' || leg.direction)::uuid, demo.user_id,
       source.id, category.id, move.amount, 'INR', leg.direction, move.description, move.merchant,
       demo.fixture_month + move.day_offset, demo.fixture_month + move.day_offset, 'SYSTEM', true,
       destination.id, md5(demo.fixture_prefix || move.key || demo.fixture_month || '/' || leg.other_direction)::uuid
FROM demo_months demo
CROSS JOIN (VALUES
    ('transfer/', 'savings', 4500, 18, 'Demo savings transfer', 'Demo Savings'),
    ('repayment/', 'card', 1500, 7, 'Previous card bill payment', 'Demo Credit Card')
) AS move(key, target, amount, day_offset, description, merchant)
CROSS JOIN LATERAL (VALUES ('DEBIT', 'everyday', move.target, 'CREDIT'), ('CREDIT', move.target, 'everyday', 'DEBIT'))
    AS leg(direction, account_key, counterparty_key, other_direction)
JOIN financial_accounts source ON source.id = md5(demo.fixture_prefix || 'account/' || leg.account_key)::uuid
JOIN financial_accounts destination ON destination.id = md5(demo.fixture_prefix || 'account/' || leg.counterparty_key)::uuid
JOIN categories category ON category.user_id IS NULL AND category.name = 'Account Transfer'
WHERE source.user_id = demo.user_id AND destination.user_id = demo.user_id
  AND demo.fixture_month + move.day_offset <= demo.today
ON CONFLICT DO NOTHING;

INSERT INTO monthly_budgets (id, user_id, category_id, month, currency, amount)
SELECT md5(demo.fixture_prefix || 'budget/' || demo.fixture_month || '/' || fixture.category)::uuid,
       demo.user_id, category.id, demo.fixture_month, 'INR', fixture.amount
FROM demo_months demo
CROSS JOIN (VALUES ('Groceries', 6500), ('Dining Out', 1500), ('Utilities', 3200), ('Shopping', 5000))
    AS fixture(category, amount)
JOIN categories category ON category.user_id IS NULL AND category.name = fixture.category
ON CONFLICT DO NOTHING;

INSERT INTO savings_goals (id, user_id, name, currency, target_amount, saved_amount, target_date)
SELECT md5(demo.fixture_prefix || 'goal/' || fixture.key)::uuid, demo.user_id, fixture.name, 'INR',
       fixture.target_amount, fixture.saved_amount, demo.today + fixture.days
FROM demo_seed_context demo
CROSS JOIN (VALUES
    ('emergency', 'Demo Emergency Fund', 100000, 36000, 180),
    ('travel', 'Demo Weekend Trip', 25000, 18500, 55)
) AS fixture(key, name, target_amount, saved_amount, days)
ON CONFLICT DO NOTHING;

INSERT INTO recurring_commitments (id, user_id, account_id, name, direction, amount, frequency, first_date, active)
SELECT md5(demo.fixture_prefix || 'commitment/' || fixture.key)::uuid, demo.user_id, account.id, fixture.name,
       fixture.direction, fixture.amount, 'MONTHLY', demo.month_start + fixture.day_offset, true
FROM demo_seed_context demo
CROSS JOIN (VALUES
    ('salary', 'Demo Salary', 'CREDIT', 62000, 0),
    ('rent', 'Demo Apartment Rent', 'DEBIT', 16500, 2),
    ('internet', 'Demo Internet Bill', 'DEBIT', 999, 4),
    ('electricity', 'Demo Electricity Bill', 'DEBIT', 1500, 12),
    ('streaming', 'Demo Streaming Subscription', 'DEBIT', 299, 8),
    ('mobile', 'Demo Mobile Plan', 'DEBIT', 499, 24)
) AS fixture(key, name, direction, amount, day_offset)
JOIN financial_accounts account ON account.id = md5(demo.fixture_prefix || 'account/everyday')::uuid
WHERE account.user_id = demo.user_id
ON CONFLICT DO NOTHING;

-- Reconcile fixtures already posted this month. Later occurrences remain upcoming.
INSERT INTO recurring_postings (commitment_id, due_date, transaction_id)
SELECT commitment.id, transaction.transaction_date, transaction.id
FROM demo_seed_context demo
CROSS JOIN (VALUES ('salary', 'payroll', 0), ('rent', 'rent', 2), ('internet', 'internet', 4),
                   ('electricity', 'electricity', 12), ('streaming', 'streaming', 8), ('mobile', 'mobile', 24))
    AS fixture(commitment_key, transaction_key, day_offset)
JOIN recurring_commitments commitment ON commitment.id = md5(demo.fixture_prefix || 'commitment/' || fixture.commitment_key)::uuid
JOIN transactions transaction ON transaction.id = md5(demo.fixture_prefix || 'transaction/' || demo.month_start
                                                       || '/' || fixture.transaction_key)::uuid
WHERE commitment.user_id = demo.user_id AND transaction.user_id = demo.user_id
  AND transaction.transaction_date = demo.month_start + fixture.day_offset
  AND commitment.active AND commitment.frequency = 'MONTHLY'
  AND commitment.account_id = transaction.account_id AND commitment.direction = transaction.direction
  AND commitment.first_date <= transaction.transaction_date
  AND least(extract(day FROM commitment.first_date),
            extract(day FROM (demo.month_start + interval '1 month - 1 day'))) = extract(day FROM transaction.transaction_date)
ON CONFLICT DO NOTHING;
