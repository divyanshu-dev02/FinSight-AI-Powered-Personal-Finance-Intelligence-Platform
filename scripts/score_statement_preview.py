"""Compare a private FinSight preview JSON to its paired AgamiAI JSON. Print counts only."""
import json
import re
import sys
from collections import Counter
from decimal import Decimal
from datetime import datetime
from pathlib import Path


def date(text):
    for pattern in ('%Y-%m-%d', '%d/%m/%Y', '%d %b %Y'):
        try:
            return datetime.strptime((text or '')[:11 if '%b' in pattern else 10], pattern).date().isoformat()
        except ValueError:
            pass
    return None


def score(reference, preview):
    expected = reference['transactions']
    rows = preview['previewRows']
    if len(expected) != len(rows):
        raise ValueError('Different row counts. Inspect row alignment before scoring.')
    previous = reference['opening_balance']
    counters = Counter()
    credits = debits = Decimal(0)
    for label, row in zip(expected, rows):
        amount = label.get('transaction_amount', label.get('debit') or label.get('credit') or 0)
        debit = label.get('cr_dr') == 'DR' or bool(label.get('debit'))
        balance = label.get('available_balance', label.get('balance'))
        failed = label['failed']
        movement = 0 if failed else (-amount if debit else amount)
        counters['source_breaks'] += previous + movement != balance
        previous = balance
        credits += max(movement, 0)
        debits += max(-movement, 0)
        source = row['source']
        raw = source['fields']
        counters['balance'] += source.get('balance') is not None and Decimal(source['balance']) == balance
        counters['date'] += date(label.get('txn_posted_date', label['date'])) == row.get('date')
        counters['value_date'] += date(label['value_date']) == date(raw.get('valueDate'))
        if label.get('transaction_id'):
            counters['id'] += label['transaction_id'] == raw.get('transactionId')
        description = row.get('description') or ''
        counters['description'] += ' '.join(description.split()) == ' '.join(label['description'].split())
        identified = bool(re.search(r'\bFAILED\b', description, re.I))
        counters['failed'] += failed
        counters['failed_found'] += failed and identified
        counters['false_failure'] += identified and not failed
        if not failed:
            counters['posted'] += 1
            counters['side'] += raw.get('side') == ('DEBIT' if debit else 'CREDIT')
            counters['amount'] += raw.get('amount') is not None and Decimal(raw['amount']) == amount
        if not row.get('validationError'):
            counters['accepted'] += 1
            counters['exact_accepted'] += (not failed and Decimal(row['exactAmount']) == amount
                and row['direction'] == ('DEBIT' if debit else 'CREDIT')
                and row['date'] == date(label.get('txn_posted_date', label['date'])))
    return dict(rows=len(rows), ms=preview.get('ms'), **counters,
                source_gap=str(reference['opening_balance'] + credits - debits - reference['closing_balance']))


if __name__ == '__main__':
    print(json.dumps(score(*(json.loads(sys.stdin.read() if p == '-' else Path(p).read_text(), parse_float=Decimal) for p in sys.argv[1:]))))
