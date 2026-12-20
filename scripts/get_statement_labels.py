"""Fetch pinned public AgamiAI labels for the six known synthetic benchmark PDFs."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pdfs', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    output = args.output.resolve()
    if output == ROOT or ROOT in output.parents:
        parser.error('Choose a new private folder outside the repository.')
    manifest = json.loads((ROOT / 'docs/statement-benchmark.json').read_text())
    output.mkdir(mode=0o700, exist_ok=False)
    for entry in manifest['results']:
        name = Path(entry['file']).name
        raw = (args.pdfs / name).read_bytes()
        if hashlib.sha256(raw).hexdigest() != entry['pdf_sha256']:
            raise ValueError(f'{name} differs from the measured synthetic fixture.')
        # Only the published URL goes over the network. No local PDF or account data.
        url = ('https://huggingface.co/datasets/AgamiAI/Indian-Bank-Statements/resolve/'
               + manifest['revision'] + '/' + entry['reference'])
        labels = subprocess.check_output(['curl', '-qfsSL', '--proto', '=https',
                                          '--max-time', '45', '--retry', '1', url])
        if hashlib.sha256(labels).hexdigest() != entry['labels_sha256']:
            raise ValueError(f'Unexpected reference revision for {name}.')
        with (output / Path(name).with_suffix('.json')).open('xb') as target:
            target.write(labels)
    print('Verified six public synthetic fixture pairs.')


if __name__ == '__main__':
    main()
