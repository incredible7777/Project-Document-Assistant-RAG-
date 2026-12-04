import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
import { createWorker } from 'tesseract.js';

const execFileAsync = promisify(execFile);

class NodeCanvasFactory {
  create(width, height) {
    const canvas = createCanvas(Math.ceil(width), Math.ceil(height));
    const context = canvas.getContext('2d');
    return { canvas, context };
  }
  reset(canvasAndContext, width, height) {
    canvasAndContext.canvas.width = Math.ceil(width);
    canvasAndContext.canvas.height = Math.ceil(height);
  }
  destroy(canvasAndContext) {
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }
}

async function hasBinary(cmd) {
  try {
    await execFileAsync(cmd, ['-v']);
    return true;
  } catch {
    return false;
  }
}

/**
 * Renders a PDF page to a PNG Buffer using pdftoppm (when available in Docker/Linux)
 * or @napi-rs/canvas + pdfjs-dist (pure Node fallback for Windows/local).
 */
async function renderPageToPng(pdfPath, pdfPage, pageNumber) {
  const canUsePdftoppm = await hasBinary('pdftoppm');
  if (canUsePdftoppm) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rodic-ocr-'));
    const prefix = path.join(tmpDir, 'page');
    try {
      await execFileAsync('pdftoppm', [
        '-png',
        '-r',
        '200',
        '-f',
        String(pageNumber),
        '-l',
        String(pageNumber),
        pdfPath,
        prefix,
      ]);
      const files = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.png'));
      if (files.length > 0) {
        return fs.readFileSync(path.join(tmpDir, files[0]));
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  const viewport = pdfPage.getViewport({ scale: 2.0 });
  const factory = new NodeCanvasFactory();
  const canvasAndContext = factory.create(viewport.width, viewport.height);
  await pdfPage.render({
    canvasContext: canvasAndContext.context,
    viewport,
    canvasFactory: factory,
  }).promise;
  const buffer = canvasAndContext.canvas.toBuffer('image/png');
  factory.destroy(canvasAndContext);
  return buffer;
}

let tesseractWorkerPromise = null;

async function getTesseractWorker() {
  if (!tesseractWorkerPromise) {
    tesseractWorkerPromise = createWorker('eng');
  }
  return tesseractWorkerPromise;
}

async function runOcrOnPng(pngBuffer) {
  const canUseTesseractCli = await hasBinary('tesseract');
  if (canUseTesseractCli) {
    const tmpFile = path.join(
      os.tmpdir(),
      `rodic-ocr-${Date.now()}-${Math.random().toString(36).slice(2)}.png`
    );
    fs.writeFileSync(tmpFile, pngBuffer);
    try {
      const { stdout } = await execFileAsync('tesseract', [
        tmpFile,
        'stdout',
        '-l',
        'eng',
      ]);
      return (stdout || '').trim();
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  }

  const worker = await getTesseractWorker();
  const {
    data: { text },
  } = await worker.recognize(pngBuffer);
  return (text || '').trim();
}

/**
 * Groups pdf.js text items into horizontal visual lines, preserving cell gaps
 * so tables can be reliably reconstructed.
 */
export function reconstructPageLines(textItems) {
  const items = textItems
    .filter((item) => item.str && item.str.trim().length > 0)
    .map((item) => ({
      str: item.str.trim(),
      x: item.transform[4],
      y: item.transform[5],
      width: item.width || 0,
    }));

  if (items.length === 0) return [];

  // Sort top-to-bottom (higher y = higher on page in PDF coordinate space)
  items.sort((a, b) => b.y - a.y || a.x - b.x);

  const lines = [];
  for (const item of items) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && Math.abs(lastLine.y - item.y) <= 4) {
      lastLine.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }

  return lines.map((line) => {
    line.items.sort((a, b) => a.x - b.x);
    // Group closely spaced tokens into cells; large horizontal gaps indicate table columns
    const cells = [];
    let currentCell = '';
    let prevEndX = null;

    for (const token of line.items) {
      if (prevEndX === null) {
        currentCell = token.str;
      } else {
        const gap = token.x - prevEndX;
        if (gap > 16) {
          cells.push(currentCell.trim());
          currentCell = token.str;
        } else {
          currentCell += (gap > 2 ? ' ' : '') + token.str;
        }
      }
      prevEndX = token.x + token.width;
    }
    if (currentCell.trim()) {
      cells.push(currentCell.trim());
    }

    return {
      y: line.y,
      cells,
      text: cells.join(' '),
    };
  });
}

/**
 * Separates structured tables from prose lines on a single page.
 */
export function extractBlocksFromLines(lines) {
  const blocks = [];
  let proseBuffer = [];
  let i = 0;

  const flushProse = () => {
    const text = proseBuffer.join('\n').trim();
    if (text) {
      blocks.push({ type: 'prose', text });
    }
    proseBuffer = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    // Check if a multi-column table starts here (>= 3 cells per row for >= 2 consecutive rows)
    if (line.cells.length >= 3) {
      const tableRows = [line.cells];
      let j = i + 1;
      while (j < lines.length && lines[j].cells.length >= 3) {
        tableRows.push(lines[j].cells);
        j++;
      }

      if (tableRows.length >= 2) {
        // Look at preceding prose line as optional table caption (e.g. "Table 1: ...")
        let caption = '';
        if (proseBuffer.length > 0) {
          const prev = proseBuffer[proseBuffer.length - 1];
          if (/^table\s+\d+/i.test(prev)) {
            caption = proseBuffer.pop();
          }
        }
        flushProse();

        const headers = tableRows[0];
        const rows = tableRows.slice(1);
        const mdLines = [];
        if (caption) mdLines.push(caption);
        mdLines.push(`| ${headers.join(' | ')} |`);
        mdLines.push(`| ${headers.map(() => '---').join(' | ')} |`);
        for (const row of rows) {
          mdLines.push(`| ${row.join(' | ')} |`);
        }

        blocks.push({
          type: 'table',
          text: mdLines.join('\n'),
          tableJson: { headers, rows, caption: caption || undefined },
        });
        i = j;
        continue;
      }
    }

    proseBuffer.push(line.text);
    i++;
  }

  flushProse();
  return blocks;
}

/**
 * Extracts text blocks (prose + tables + OCR fallback for image-only pages) per page.
 */
export async function extractPdfPages(pdfPath) {
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    verbosity: 0,
  });
  const pdfDoc = await loadingTask.promise;
  const pages = [];

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const lines = reconstructPageLines(textContent.items || []);
    const rawText = lines.map((l) => l.text).join('\n').trim();

    if (rawText.length < 25) {
      // Image-only scanned page -> run OCR
      const pngBuffer = await renderPageToPng(pdfPath, page, pageNum);
      const ocrText = await runOcrOnPng(pngBuffer);
      pages.push({
        pageNumber: pageNum,
        ocrUsed: true,
        blocks: ocrText
          ? [{ type: 'ocr', text: ocrText }]
          : [{ type: 'ocr', text: '[Empty scanned page]' }],
      });
    } else {
      const blocks = extractBlocksFromLines(lines);
      pages.push({
        pageNumber: pageNum,
        ocrUsed: false,
        blocks,
      });
    }
  }

  await pdfDoc.destroy();
  return {
    pageCount: pdfDoc.numPages,
    pages,
  };
}
