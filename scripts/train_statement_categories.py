"""Train a compact token classifier from the pinned public CSV plus optional reviewed signals.
Only the vocabulary below can appear in the exported model. No transaction strings are exported.
"""
import argparse
import collections
import csv
import hashlib
import pathlib
import re
import urllib.request

SOURCE = ('https://huggingface.co/datasets/Sumeetgpt/indian-transaction-categorization-synthetic/'
          'resolve/8c1257ed776f74f83871a182ac06548efd8c1308/synthetic_indian_transactions.csv')
DIGEST = 'b05043a303e4e5ef83d0140c884d9dffd15cac8dddab084a31d3a5a9d3abf589'
OUTPUT = pathlib.Path(__file__).resolve().parents[1] / 'backend/src/main/resources/statement-model.tsv'
VOCAB = set("""
zepto bigbasket jiomart blinkit instamart supermarket groceries grocery dmart bigbazaar
subway mcdonald mcdonalds barbeque zomato pizza domino dominos behrouz biryani faasos swiggy
repayment muthoot installment emi rent nobroker landlord mortgage
withdrawal withdrawn atm wdl tuition udemy vedantu byju unacademy coursera college
salon haircut gym yesmadam lakme spa pharmeasy pharmacy medplus medicines netmeds
irctc cabs ola uber petrol parking fastag petroleum metro fuel flipkart myntra nykaa zara
allianz bupa insurance policy zerodha upstox ppf mutual sip nps airbnb cleartrip
akasa flight oyo indigo airlines charges penalty surcharge fees inox jiohotstar cinemas pvr youtube
spotify netflix airtel postpaid broadband electricity bses fibernet vodafone utility
salary payroll hospital fortis clinic consultation medical billpay cheque chq clg micr
""".split())
LABELS = {
    'Transportation & Gas': 'Transportation', 'Entertainment & Subscriptions': 'Entertainment',
    'Eating Out': 'Dining Out', 'Shopping & Clothing': 'Shopping', 'ATM & Cash': 'Cash withdrawals',
    'Fees & Interest': 'Bank charges', 'Hospital & Medical': 'Healthcare', 'Medicine & Pharmacy': 'Healthcare',
    'Rent & Mortgage': 'Rent & Housing', 'Investments & Savings Transfer': 'Investments',
}


def features(text):
    return set(re.findall('[a-z]+', text.lower())) & VOCAB


def fit(examples):
    counts = collections.defaultdict(collections.Counter)
    for tokens, label in examples:
        for word in tokens:
            counts[word][label] += 1
    model = {}
    for word, labels in counts.items():
        category, n = labels.most_common(1)[0]
        total = sum(labels.values())
        # Abstain on rare or ambiguous tokens.
        if n >= 2 and n / total >= 0.9:
            model[word] = (category, n, total)
    return model


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('csv', type=pathlib.Path)
    args = parser.parse_args()
    if not args.csv.exists():
        with urllib.request.urlopen(SOURCE, timeout=30) as response:
            args.csv.write_bytes(response.read())
    if hashlib.sha256(args.csv.read_bytes()).hexdigest() != DIGEST:
        raise ValueError('Unexpected training file revision')
    with args.csv.open(encoding='utf-8') as dataset:
        public = [(features(r['text']), LABELS.get(r['category'], r['category'])) for r in csv.DictReader(dataset)]
    # Aggregate counts of explicit narration patterns from balance-checked sample rows.
    # Only the matched terms are used. No names, handles, references or amounts are needed.
    patterns = [
        ('Bank charges', 'service charges', 11), ('Cash withdrawals', 'atm wdl', 27),
        ('Cash withdrawals', 'cash withdrawal', 21), ('Cheque clearing', 'chq paid', 50),
        ('Cheque clearing', 'clg', 45), ('Salary', 'salary', 31),
    ]
    signals = [(features(words), label) for label, words, count in patterns for _ in range(count)]
    # Every fifth public example is held out for a repeatable coverage check before refitting.
    train = [r for i, r in enumerate(public) if i % 5]
    test = public[::5]
    model = fit(train + signals)
    predicted = correct = 0
    for words, label in test:
        matches = {model[word][0] for word in words if word in model}
        if len(matches) == 1:
            predicted += 1
            correct += label in matches
    print(f'Public holdout: {correct} correct, {predicted} predicted, {len(test)} total')
    model = fit(public + signals)
    print(f'Final fit: {len(public)} synthetic public rows, {len(signals)} weak labels, {len(model)} features')
    with OUTPUT.open('w', encoding='utf-8') as out:
        for word, values in sorted(model.items()):
            print(word, *values, sep='\t', file=out)


if __name__ == '__main__':
    main()
