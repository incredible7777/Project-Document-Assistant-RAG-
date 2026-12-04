import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker';
import {
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  FileText,
} from 'lucide-react';
import { api } from '../api/client.js';

export default function PdfCitationViewer({ citation, onClose }) {
  const canvasRef = useRef(null);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pageNum, setPageNum] = useState(citation?.page_number || 1);
  const [numPages, setNumPages] = useState(1);
  const [scale, setScale] = useState(1.2);
  const [highlights, setHighlights] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!citation) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setPageNum(citation.page_number || 1);

    const url = api.getDocumentFileUrl(citation.document_id);
    const worker = new pdfjsLib.PDFWorker({ port: new PdfWorker() });
    const task = pdfjsLib.getDocument({ url, worker });

    task.promise
      .then((doc) => {
        if (cancelled) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.message || 'Could not load PDF');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      task.destroy();
      worker.destroy();
    };
  }, [citation?.document_id]);

  useEffect(() => {
    if (citation?.page_number) {
      setPageNum(citation.page_number);
    }
  }, [citation?.page_number, citation?.chunk_id]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;

    const renderPage = async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled) return;

        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        canvas.width = viewport.width;
        canvas.height = viewport.height;

        await page.render({ canvasContext: ctx, viewport }).promise;
        if (cancelled) return;

        const textContent = await page.getTextContent();
        const rawTerms = [
          ...(citation?.highlight_terms || []),
          citation?.clause_ref || '',
          citation?.snippet || '',
        ]
          .join(' ')
          .toLowerCase()
          .match(/[a-z0-9.%+-]{3,}/g);

        const stop = new Set([
          'the', 'and', 'for', 'with', 'that', 'this', 'from', 'shall', 'are',
          'not', 'per', 'all', 'any', 'only', 'after', 'before', 'clause',
        ]);
        const targetWords = new Set(
          (rawTerms || []).filter((w) => !stop.has(w)).slice(0, 25)
        );

        const boxes = [];
        for (const item of textContent.items || []) {
          const text = (item.str || '').toLowerCase();
          if (!text.trim()) continue;
          const matches = Array.from(targetWords).some((w) => text.includes(w));
          if (!matches) continue;

          const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
          const fontHeight = Math.hypot(tx[2], tx[3]) || 12;
          const left = tx[4];
          const top = tx[5] - fontHeight;
          const width = (item.width || 20) * scale;
          boxes.push({
            left,
            top,
            width: Math.max(width, 14),
            height: fontHeight * 1.25,
          });
        }
        setHighlights(boxes);
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    };

    renderPage();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNum, scale, citation]);

  if (!citation) return null;

  return (
    <div className="flex flex-col h-full bg-[#FBF9F4] border-l border-[#DDD6C8]">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#DDD6C8] bg-[#F4F0E8]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#22201D] truncate">
            <FileText className="w-4 h-4 text-[#8C4A27] shrink-0" />
            <span className="truncate">
              {citation.doc_code} — {citation.doc_title}
            </span>
          </div>
          <div className="text-xs text-[#6B655B] mt-0.5 flex items-center gap-2">
            <span>
              Page {pageNum} of {numPages}
            </span>
            {citation.clause_ref && (
              <span className="px-1.5 py-0.5 rounded bg-[#EAE2D3] text-[#5B4938]">
                Clause {citation.clause_ref}
              </span>
            )}
          </div>
        </div>
        <button
          onClick={onClose}
          className="p-1.5 rounded-lg text-[#6B655B] hover:text-[#22201D] hover:bg-[#E7DFD0]"
          title="Close PDF Viewer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 py-2 bg-[#FBF5E6] border-b border-[#E8DEC6] text-xs text-[#4F4535]">
        <span className="font-semibold text-[#8C4A27] mr-1.5">
          Page {citation.page_number} match:
        </span>
        <span className="line-clamp-2">{citation.snippet}</span>
      </div>

      <div className="flex items-center justify-between px-4 py-2 border-b border-[#E6E0D4] bg-[#FCFBF8] text-xs">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            disabled={pageNum <= 1}
            className="p-1.5 rounded border border-[#D4CCC0] bg-white hover:bg-[#F4F0E8] disabled:opacity-40"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="px-2 text-[#4F4A42]">
            {pageNum} / {numPages}
          </span>
          <button
            onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
            disabled={pageNum >= numPages}
            className="p-1.5 rounded border border-[#D4CCC0] bg-white hover:bg-[#F4F0E8] disabled:opacity-40"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setScale((s) => Math.max(0.7, Number((s - 0.15).toFixed(2))))}
            className="p-1.5 rounded border border-[#D4CCC0] bg-white hover:bg-[#F4F0E8]"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-[#4F4A42] w-12 text-center">
            {Math.round(scale * 100)}%
          </span>
          <button
            onClick={() => setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))))}
            className="p-1.5 rounded border border-[#D4CCC0] bg-white hover:bg-[#F4F0E8]"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 bg-[#EAE4D7] flex justify-center">
        {loading && (
          <div className="text-sm text-[#6B655B] self-center">Loading PDF page...</div>
        )}
        {error && (
          <div className="text-sm text-[#991B1B] self-center">{error}</div>
        )}
        {!loading && !error && (
          <div className="pdf-page-container">
            <canvas ref={canvasRef} className="rounded-sm bg-white" />
            <div className="pdf-highlight-layer">
              {highlights.map((box, idx) => (
                <div
                  key={idx}
                  className="pdf-highlight-box"
                  style={{
                    left: `${box.left}px`,
                    top: `${box.top}px`,
                    width: `${box.width}px`,
                    height: `${box.height}px`,
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
