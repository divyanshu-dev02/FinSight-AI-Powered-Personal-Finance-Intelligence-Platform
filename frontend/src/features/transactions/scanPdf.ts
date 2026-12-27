import pdfUrl from 'pdfjs-dist/legacy/build/pdf.min.mjs?url';
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { Worker } from 'tesseract.js';

import { checkGrid, readTable, splitTable, type Word } from './scanTable';

const scale = 4;

type Reader = Pick<Worker, "recognize" | "setParameters">;

async function recognize(worker: Reader, canvas: HTMLCanvasElement, left: number, top: number, right: number, bottom: number) {
  const crop = document.createElement('canvas');
  crop.width = (right - left) * scale;
  crop.height = (bottom - top) * scale;
  crop.getContext('2d')!.drawImage(canvas, -left * scale, -top * scale);
  const { data } = await worker.recognize(crop, {}, { tsv: true, text: false });
  crop.width = crop.height = 0;
  const words: Word[] = [];
  for (const line of data.tsv?.split('\n') ?? []) {
    const values = line.split('\t');
    const text = values[11]?.trim();
    if (values[0] !== '5' || !text) continue;
    words.push({ x: left + (Number(values[6]) + Number(values[8]) / 2) / scale,
      y: top + (Number(values[7]) + Number(values[9]) / 2) / scale, text, width: Number(values[8]) / scale, height: Number(values[9]) / scale,
      confidence: Math.max(0, Math.min(100, Number(values[10]))) });
  }
  return words;
}

async function readPage(worker: Reader, canvas: HTMLCanvasElement, number: number) {
  const ctx = canvas.getContext('2d')!;
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = frame.data;
  // Count pixels darker than the background on both sides of a thin rule.
  // Background texture and isolated glyphs rarely cover half the page width.
  const lines: number[] = [];
  const stride = canvas.width * 4;
  const top = number === 1 ? 424 : 36;
  for (let y = (top - 2) * scale; y < 810 * scale; y++) {
    let ruled = 0;
    for (let i = y * stride + 27 * scale * 4; i < y * stride + 568 * scale * 4; i += 16) {
      if (pixels[i + 6 * stride]! + pixels[i - 6 * stride]! - pixels[i]! * 2 > 40) ruled++;
    }
    if (ruled > 245 && y / scale - (lines.at(-1) ?? 0) > 3) lines.push(y / scale);
  }
  const split = number === 1 ? lines.some(y => Math.abs(y-486)<2) && Math.abs((lines[0] ?? 0)-424)>2
    : lines.slice(2).some((y,i) => Math.abs(y-lines[i+1]!-22)<0.8);
  if (split && number === 1) lines.splice(0, lines.findIndex(y => Math.abs(y-486)<2));
  checkGrid(lines, number, split);
  const end = Math.ceil(lines.at(-1)!);
  for (let i = 0; i < pixels.length; i += 4) {
    const y = i / stride / scale;
    pixels[i] = pixels[i+1] = pixels[i+2] = split && y >= lines[0]! && y < lines[1]!
      ? (pixels[i+1]! > 192 ? 0 : 255) : Math.min(255, Math.max(0, (pixels[i]! - 95) * 3.5));
  }
  ctx.putImageData(frame, 0, 0);
  ctx.fillStyle = 'white';
  for (const line of lines) ctx.fillRect(0, (line - 1) * scale, canvas.width, 2.5 * scale);
  if (split) {
    const start = Math.ceil(lines[0]!);
    for (const x of [26,84,130,171,343,376,440,505,570])
      ctx.fillRect((x-1)*scale, start*scale, 2*scale, (end-start)*scale);
    const header = await recognize(worker, canvas, 26,start,570,start+24);
    const layout = await recognize(worker, canvas, 26,start+30,570,end);
    if (number === 1) layout.push(...await recognize(worker,canvas,65,378,380,466));
    const digits = await recognize(worker, canvas,376,start+30,570,end);
    if (number === 1) layout.push(...await recognize(worker,canvas,130,30,465,63));
    const table = splitTable(number,lines,layout,digits,header);
    // Retry only suspect printed cells. Never supply an inferred decimal point.
    const weak = table.rows.filter(row => row.side && !row.amounts.some(s => /[.,]\d{2}$/.test(s)));
    if (weak.length) {
      await worker.setParameters({ tessedit_char_whitelist: '0123456789.,-' });
      for (const side of ['DR','CR']) {
        const group = weak.filter(row => row.side === side);
        if (!group.length) continue;
        const words = await recognize(worker, canvas, side === 'DR' ? 378 : 442, start+30, side === 'DR' ? 439 : 504, end);
        for (const row of group) row.amounts.push(words.filter(w => w.y > row.top && w.y < row.bottom).map(w => w.text).join(''));
      }
      await worker.setParameters({ tessedit_char_whitelist: '' });
    }
    return table;
  }
  for (const x of [26, 47.5, 98, 145, 238, 289, 433, 458.5, 512, 570]) {
    ctx.fillRect((x - 1.5) * scale, top * scale, 3 * scale, (end-top) * scale);
  }
  const layout = await recognize(worker, canvas, 26, top, 570, end);
  if (number === 1) layout.push(...await recognize(worker, canvas, 65, 318, 380, 410),
    ...await recognize(worker,canvas,130,30,465,63));
  const alternatives = await recognize(worker, canvas, 432, top + 30, 570, end);
  await worker.setParameters({ tessedit_char_whitelist: '0123456789.,-' });
  const digits = await recognize(worker, canvas, 459, top + 30, 512, end);
  digits.push(...await recognize(worker, canvas, 512, top + 30, 570, end));
  // A high-contrast pass can recover thin strokes in faint amounts.
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = pixels[i+1] = pixels[i+2] = pixels[i]! < 60 ? 0 : 255;
  }
  ctx.putImageData(frame, 0, 0);
  for (const line of lines) ctx.fillRect(0, (line - 1) * scale, canvas.width, 2.5 * scale);
  const contrast = await recognize(worker, canvas, 460, top + 30, 510, end);
  await worker.setParameters({ tessedit_char_whitelist: '' });
  return readTable(number, lines, layout, [alternatives, digits, contrast]);
}

export async function scanPdf(file: File, password: string, progress: (message: string) => void, signal?: AbortSignal) {
  const pdf: typeof import('pdfjs-dist') | undefined =
    await import(/* @vite-ignore */ pdfUrl).catch(() => undefined);
  if (!pdf) return;
  pdf.GlobalWorkerOptions.workerSrc = pdfWorker;
  const task = pdf.getDocument({ data: await file.arrayBuffer(), password, useWasm: false, maxImageSize: 20000000 });
  const canvas = document.createElement('canvas');
  const pages = [];
  let worker: Worker | undefined;
  try {
    // PDFBox remains authoritative for text, encrypted and unsupported PDFs.
    const doc = await task.promise.catch(() => undefined);
    if (!doc) return;
    if (doc.numPages > 500) throw new Error('Split PDFs longer than 500 pages.');
    // Keep digital pages on PDFBox. Only return OCR observations with physical page numbers.
    const check = () => { if (signal?.aborted) throw new Error('Statement analysis cancelled.'); };
    for (let n = 1; n <= doc.numPages; n++) {
      check();
      const page = await doc.getPage(n);
      progress('Checking text on page ' + n + ' of ' + doc.numPages + '…');
      const content = await page.getTextContent().catch(() => undefined);
      const text = content?.items.map(item => 'str' in item ? item.str : '').join(' ') ?? '';
      if (/\b\d{1,4}[/ .-](?:\d{1,2}|[a-z]{3,9})[/ .-]\d{1,4}\b/i.test(text)
          && /\d\.\d{1,4}\b/.test(text) && !text.includes('\uFFFD')) {
        page.cleanup();
        continue;
      }
      if (pages.length >= 12) throw new Error('Use up to 12 image pages in a single statement.');
      if (!worker) {
        canvas.width = 595 * scale;
        canvas.height = 842 * scale;
        progress('Starting OCR for scanned pages…');
        const { createWorker, OEM, PSM } = await import('tesseract.js');
        worker = await createWorker('eng', OEM.LSTM_ONLY, {
          workerPath: '/ocr/v7/worker.min.js', corePath: '/ocr/v7', langPath: '/ocr/v7',
          workerBlobURL: false, cacheMethod: 'none',
        });
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, user_defined_dpi: '288' });
      }
      check();
      progress('OCR · Reading scan ' + n + ' of ' + doc.numPages + '…');
      const unit = page.getViewport({ scale: 1 });
      const rotation = (page.rotate + (unit.width > unit.height ? 90 : 0)) % 360;
      const width = Math.min(unit.width, unit.height);
      if (!Number.isFinite(width) || width <= 0) throw new Error('Invalid PDF page dimensions.');
      const viewport = page.getViewport({ scale: canvas.width / width, rotation });
      if (!Number.isFinite(viewport.height) || viewport.width * viewport.height > 9_000_000)
        throw new Error('Page exceeds the safe scan size. Use a bank export.');
      if (Math.abs(viewport.height - canvas.height) > 8) {
        if (text.trim()) { page.cleanup(); continue; }
        throw new Error('Use a scan with A4 proportions or a bank CSV export.');
      }
      const render = async (angle: number) => {
        const viewport = page.getViewport({ scale: canvas.width / width, rotation: angle });
        await page.render({ canvas, viewport }).promise;
      };
      await render(rotation);
      // Never leave a stalled recognition worker blocking the preview indefinitely.
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const engine = worker;
        const process = async () => {
          try {
            return await readPage(engine, canvas, n);
          } catch (error) {
            if (!(error instanceof Error) || !error.message.includes('transaction grid')) throw error;
            check();
            progress('Checking rotated scan on page ' + n + '…');
            await render((rotation + 180) % 360);
            return readPage(engine, canvas, n);
          }
        };
        pages.push(await Promise.race([process(), new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('This page took too long to read. Try a CSV export.')), 90000);
        })]));
      } catch (error) {
        // A text page with an unfamiliar date convention still gets a chance
        // in PDFBox. The backend requires evidence for every physical page.
        if (!text.trim()) throw error;
      } finally {
        clearTimeout(timer);
      }
      page.cleanup();
    }
    check();
    return pages.length ? pages : undefined;
  } finally {
    canvas.width = canvas.height = 0;
    await worker?.terminate();
    await task.destroy();
  }
}
