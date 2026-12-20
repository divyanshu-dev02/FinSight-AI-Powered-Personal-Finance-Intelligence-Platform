export type Word = { x: number; y: number; text: string; confidence?: number; width?: number; height?: number };

// Normalized A4 points. Horizontal rules, not successful OCR hits, determine
// how many rows we send. An unreadable cell cannot shift the following rows.
export function checkGrid(lines: number[], page: number, split = false) {
  const start = page === 1 ? (split ? 486 : 424) : 36;
  if (lines.length < 3 || lines.length > 52 || Math.abs(lines[0]! - start) > 2
    || Math.abs(lines[1]! - start - 30) > 2
    || lines.slice(2).some((line, i) => {
      const height = line - lines[i + 1]!;
      return !(split ? [22, 30] : [18, 24, 33]).some(expected => Math.abs(height - expected) < (split ? 1.8 : 1.5));
    })) {
    throw new Error('Could not verify the transaction grid on page ' + page + '. Try a clearer scan or a CSV export.');
  }
}

function cell(words: Word[], left: number, right: number, top: number, bottom: number) {
  return words.filter(w => w.x > left && w.x < right && w.y > top && w.y < bottom)
    .map(w => w.text).join(' ').trim();
}

export function readTable(number: number, lines: number[], layout: Word[], passes: Word[][]) {
  checkGrid(lines, number);
  const headerEnd = lines[1]!;
  const header = [[145, 230], [289, 400], [433, 458], [459, 512], [512, 545]] as const;
  const readings = [layout, ...passes];
  return {
    number,
    bank: number === 1 ? cell(layout,130,465,30,63).slice(0,100) : '',
    accountType: number === 1 ? cell(layout,245,380,322,340).slice(0,80) : '',
    header: header.map(([left, right]) => cell(layout, left, right, headerEnd - 15, headerEnd - 4)).join(' '),
    currency: number === 1 ? cell(layout, 245, 380, 342, 358) : '',
    opening: number === 1 && cell(layout, 65, 235, 376, 394) === 'Opening Balance'
      ? cell(layout, 245, 380, 376, 394) : '',
    closing: number === 1 && cell(layout, 65, 235, 394, 412) === 'Closing Balance'
      ? cell(layout, 245, 380, 394, 412) : '',
    rows: lines.slice(2).map((bottom, i) => {
      const top = lines[i+1]!;
      const dates = cell(layout, 145, 230, top, bottom).match(/\b\d{2}\/\d{2}\/\d{4}\b/g) ?? [];
      const sides = new Set(readings.map(pass => cell(pass, 433, 458, top, bottom).toUpperCase())
        .filter(side => side === 'CR' || side === 'DR'));
      const scores = layout.filter(w => w.y > top && w.y < bottom && w.x > 145 && w.confidence !== undefined)
        .map(w => w.confidence!);
      return {
        top, bottom,
        valueDate: cell(layout, 98,145,top,bottom),
        transactionId: cell(layout, 48,98,top,bottom),
        confidence: scores.length ? Math.round(scores.reduce((sum, x) => sum + x, 0) / scores.length) : null,
        posted: dates.length === 1 ? dates[0] : '',
        description: cell(layout, 289, 432, top, bottom),
        side: sides.size === 1 ? [...sides][0] : '',
        amounts: readings.map(pass => cell(pass, 459, 512, top, bottom)),
        balances: readings.map(pass => cell(pass, 512, 570, top, bottom)),
      };
    }),
  };
}

// In the separate-column layout the table header is white text on a blue band.
// Empty cells carry direction evidence. Never take a number from the other side.
export function splitTable(number: number, lines: number[], layout: Word[], digits: Word[], header: Word[]) {
  checkGrid(lines, number, true);
  const start = lines[0]!, end = lines[1]!;
  const clean = (s: string) => s.replace(/^Rs[.,]?\s*/i, '');
  return {
    number,
    bank: number === 1 ? cell(layout,130,465,30,63).slice(0,100) : '',
    accountType: number === 1 ? cell(layout,245,380,396,414).slice(0,80) : '',
    header: [[26,84],[171,343],[376,440],[440,505],[505,570]].map(([a,b]) =>
      cell(header, a!, b!, start, end)).join(' '),
    currency: number === 1 ? cell(layout,245,380,378,396) : '',
    opening: number === 1 && /opening balance/i.test(cell(layout,65,235,431,448))
      ? clean(cell(layout,245,380,431,448)) : '',
    closing: number === 1 && /closing balance/i.test(cell(layout,65,235,448,466))
      ? clean(cell(layout,245,380,448,466)) : '',
    rows: lines.slice(2).map((bottom, i) => {
      const top = lines[i+1]!;
      const readings = (l: number,r: number) => [layout,digits].map(w => clean(cell(w,l,r,top,bottom)));
      const debit = readings(376,440), credit = readings(440,505);
      const out = debit.some(Boolean), incoming = credit.some(Boolean);
      const date = cell(layout,26,84,top,bottom).match(/\b\d{2}-\d{2}-\d{4}\b/g);
      return { top, bottom, posted: date?.length === 1 ? date[0]!.replaceAll('-', '/') : '',
        valueDate: cell(layout,84,130,top,bottom),
        description: cell(layout,171,343,top,bottom),
        side: out === incoming ? '' : out ? 'DR' : 'CR',
        amounts: out === incoming ? [] : out ? debit : credit,
        balances: readings(505,570) };
    }),
  };
}
