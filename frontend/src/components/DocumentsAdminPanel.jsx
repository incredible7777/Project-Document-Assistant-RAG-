import React, { useEffect, useState } from 'react';
import {
  Upload,
  RefreshCw,
  FileCheck,
  AlertCircle,
  Loader2,
  Replace,
  Trash2,
  ScanText,
} from 'lucide-react';
import { api } from '../api/client.js';

const STATUS_BADGE = {
  queued: 'bg-[#ECE6DA] text-[#5C5449]',
  processing: 'bg-[#F5ECD8] text-[#8A4B16] border border-[#DFC79F]',
  ready: 'bg-[#E5F0E7] text-[#2D5939] border border-[#BBD6BF]',
  failed: 'bg-[#FCEAEA] text-[#991B1B] border border-[#F2C2C2]',
  replaced: 'bg-[#EFEAE0] text-[#8A8276] line-through',
};

export default function DocumentsAdminPanel({ user, onViewDoc }) {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [includeHistory, setIncludeHistory] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [replacingDoc, setReplacingDoc] = useState(null);
  const [syncingEmbeddings, setSyncingEmbeddings] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    doc_code: '',
    title: '',
    doc_type: 'circular',
    issue_date: '2025-09-10',
    effective_date: '2025-09-15',
    package_scope: 'all',
    amends_doc_code: '',
    amends_clause: '',
    file: null,
  });

  const isAdmin = user.role === 'admin';

  const loadDocs = async () => {
    try {
      const data = await api.listDocuments(includeHistory);
      setDocuments(data.documents || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDocs();
  }, [user.id, includeHistory]);

  useEffect(() => {
    const hasPending = documents.some(
      (d) => d.status === 'queued' || d.status === 'processing'
    );
    if (!hasPending) return;
    const timer = setInterval(loadDocs, 2000);
    return () => clearInterval(timer);
  }, [documents]);

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!form.file) {
      setError('Please choose a PDF file.');
      return;
    }
    setError('');
    setMessage('');
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', form.file);
      fd.append('doc_code', form.doc_code);
      fd.append('title', form.title);
      fd.append('doc_type', form.doc_type);
      fd.append('issue_date', form.issue_date);
      fd.append('effective_date', form.effective_date);
      fd.append('package_scope', form.package_scope);
      if (form.amends_doc_code) fd.append('amends_doc_code', form.amends_doc_code);
      if (form.amends_clause) fd.append('amends_clause', form.amends_clause);

      await api.uploadDocument(fd);
      setMessage('Document queued for indexing.');
      setForm({
        ...form,
        doc_code: '',
        title: '',
        amends_doc_code: '',
        amends_clause: '',
        file: null,
      });
      await loadDocs();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  };

  const handleReplaceSubmit = async (e) => {
    e.preventDefault();
    const fileInput = e.target.elements.replaceFile;
    const file = fileInput?.files?.[0];
    if (!file || !replacingDoc) return;

    setError('');
    setMessage('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      await api.replaceDocument(replacingDoc.id, fd);
      setMessage(`Replaced ${replacingDoc.doc_code}.`);
      setReplacingDoc(null);
      await loadDocs();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSyncEmbeddings = async () => {
    setSyncingEmbeddings(true);
    setError('');
    try {
      const res = await api.syncEmbeddings();
      setMessage(`Synced ${res.synced} vector embeddings.`);
      await loadDocs();
    } catch (err) {
      setError(err.message);
    } finally {
      setSyncingEmbeddings(false);
    }
  };

  const handleDelete = async (doc) => {
    if (!confirm(`Delete ${doc.doc_code}?`)) return;
    try {
      await api.deleteDocument(doc.id);
      await loadDocs();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-4 md:p-6 bg-[#F4F0E8]">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-[#22201D]">
            Documents ({documents.length})
          </h2>

          <div className="flex items-center gap-2">
            {isAdmin && (
              <>
                <label className="text-xs text-[#4F4A42] flex items-center gap-1.5 mr-2">
                  <input
                    type="checkbox"
                    checked={includeHistory}
                    onChange={(e) => setIncludeHistory(e.target.checked)}
                  />
                  Show replaced
                </label>
                <button
                  onClick={handleSyncEmbeddings}
                  disabled={syncingEmbeddings}
                  className="text-xs px-3 py-1.5 rounded-lg bg-[#FCFBF8] hover:bg-[#EFE9DC] text-[#8C4A27] border border-[#D4CCC0]"
                >
                  {syncingEmbeddings ? 'Syncing...' : 'Sync Embeddings'}
                </button>
              </>
            )}
            <button
              onClick={loadDocs}
              className="text-xs px-3 py-1.5 rounded-lg bg-[#FCFBF8] hover:bg-[#EFE9DC] border border-[#D4CCC0] text-[#22201D] flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {message && (
          <div className="p-3 rounded-lg bg-[#E5F0E7] border border-[#BBD6BF] text-xs text-[#2D5939]">
            {message}
          </div>
        )}
        {error && (
          <div className="p-3 rounded-lg bg-[#FCEAEA] border border-[#F2C2C2] text-xs text-[#991B1B]">
            {error}
          </div>
        )}

        {isAdmin && (
          <form
            onSubmit={handleUpload}
            className="rounded-xl bg-[#FCFBF8] border border-[#DDD6C8] p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-[#22201D] flex items-center gap-2">
              <Upload className="w-4 h-4 text-[#8C4A27]" />
              Upload PDF
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <input
                type="text"
                placeholder="Doc Code (e.g. CIR-07)"
                value={form.doc_code}
                onChange={(e) => setForm({ ...form, doc_code: e.target.value })}
                className="bg-white border border-[#D4CCC0] rounded-lg px-3 py-2 text-[#22201D]"
                required
              />
              <input
                type="text"
                placeholder="Document Title"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="bg-white border border-[#D4CCC0] rounded-lg px-3 py-2 text-[#22201D] sm:col-span-2"
                required
              />
              <select
                value={form.doc_type}
                onChange={(e) => setForm({ ...form, doc_type: e.target.value })}
                className="bg-white border border-[#D4CCC0] rounded-lg px-3 py-2 text-[#22201D]"
              >
                <option value="contract_conditions">Contract Conditions</option>
                <option value="technical_spec">Technical Specification</option>
                <option value="quality_manual">Quality Manual</option>
                <option value="circular">Circular (Amending)</option>
                <option value="minutes">Minutes of Meeting</option>
                <option value="field_order">Field Order</option>
                <option value="other">Other</option>
              </select>

              <div>
                <span className="block text-[10px] text-[#6B655B] mb-0.5">
                  Issue Date
                </span>
                <input
                  type="date"
                  value={form.issue_date}
                  onChange={(e) => setForm({ ...form, issue_date: e.target.value })}
                  className="w-full bg-white border border-[#D4CCC0] rounded-lg px-3 py-1.5 text-[#22201D]"
                  required
                />
              </div>
              <div>
                <span className="block text-[10px] text-[#6B655B] mb-0.5">
                  Effective Date
                </span>
                <input
                  type="date"
                  value={form.effective_date}
                  onChange={(e) =>
                    setForm({ ...form, effective_date: e.target.value })
                  }
                  className="w-full bg-white border border-[#D4CCC0] rounded-lg px-3 py-1.5 text-[#22201D]"
                  required
                />
              </div>
              <div>
                <span className="block text-[10px] text-[#6B655B] mb-0.5">
                  Package Scope
                </span>
                <select
                  value={form.package_scope}
                  onChange={(e) =>
                    setForm({ ...form, package_scope: e.target.value })
                  }
                  className="w-full bg-white border border-[#D4CCC0] rounded-lg px-3 py-1.5 text-[#22201D]"
                >
                  <option value="all">all (Project-wide)</option>
                  <option value="PKG-1">PKG-1 Only</option>
                  <option value="PKG-2">PKG-2 Only</option>
                  <option value="PKG-3">PKG-3 Only</option>
                </select>
              </div>
              <div>
                <span className="block text-[10px] text-[#6B655B] mb-0.5">
                  PDF File
                </span>
                <input
                  type="file"
                  accept="application/pdf"
                  onChange={(e) =>
                    setForm({ ...form, file: e.target.files?.[0] || null })
                  }
                  className="w-full text-xs text-[#4F4A42] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-[#D4CCC0] file:bg-[#EFE9DC] file:text-[#22201D]"
                  required
                />
              </div>

              {form.doc_type === 'circular' && (
                <>
                  <input
                    type="text"
                    placeholder="Amends Doc Code (e.g. GCC-2025)"
                    value={form.amends_doc_code}
                    onChange={(e) =>
                      setForm({ ...form, amends_doc_code: e.target.value })
                    }
                    className="bg-white border border-[#D4CCC0] rounded-lg px-3 py-2 text-[#22201D]"
                  />
                  <input
                    type="text"
                    placeholder="Amends Clause (e.g. 4.12.3)"
                    value={form.amends_clause}
                    onChange={(e) =>
                      setForm({ ...form, amends_clause: e.target.value })
                    }
                    className="bg-white border border-[#D4CCC0] rounded-lg px-3 py-2 text-[#22201D]"
                  />
                </>
              )}
            </div>

            <button
              type="submit"
              disabled={uploading}
              className="px-4 py-2 rounded-lg bg-[#8C4A27] hover:bg-[#753C1E] text-white font-medium text-xs transition disabled:opacity-50"
            >
              {uploading ? 'Uploading...' : 'Upload & Index'}
            </button>
          </form>
        )}

        {replacingDoc && (
          <form
            onSubmit={handleReplaceSubmit}
            className="rounded-xl bg-[#FDF5E7] border border-[#E2C89D] p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="text-xs text-[#5C3D18]">
              <span className="font-semibold">
                Replacing {replacingDoc.doc_code} (v{replacingDoc.version})
              </span>{' '}
              — old chunks will be removed immediately.
            </div>
            <div className="flex items-center gap-2">
              <input
                name="replaceFile"
                type="file"
                accept="application/pdf"
                required
                className="text-xs text-[#22201D] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-[#D4CCC0] file:bg-white"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-[#8C4A27] text-white font-medium text-xs"
              >
                Confirm Replace
              </button>
              <button
                type="button"
                onClick={() => setReplacingDoc(null)}
                className="px-3 py-1.5 rounded-lg border border-[#D4CCC0] bg-white text-[#4F4A42] text-xs"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="rounded-xl bg-[#FCFBF8] border border-[#DDD6C8] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#EFEAE0] text-[#4F4A42] border-b border-[#DDD6C8]">
                <tr>
                  <th className="px-4 py-2.5">Document</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">Package</th>
                  <th className="px-3 py-2.5">Effective</th>
                  <th className="px-3 py-2.5">Amends</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Size</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAE4D7]">
                {loading && (
                  <tr>
                    <td colSpan={8} className="p-6 text-center text-[#6B655B]">
                      Loading documents...
                    </td>
                  </tr>
                )}
                {!loading &&
                  documents.map((doc) => (
                    <tr key={doc.id} className="hover:bg-[#F7F4EC]">
                      <td className="px-4 py-2.5">
                        <button
                          onClick={() =>
                            onViewDoc({
                              document_id: doc.id,
                              doc_code: doc.doc_code,
                              doc_title: doc.title,
                              page_number: 1,
                              snippet: `Viewing ${doc.title}`,
                              highlight_terms: [],
                            })
                          }
                          className="text-left group"
                        >
                          <div className="font-semibold text-[#8C4A27] group-hover:underline">
                            {doc.doc_code} (v{doc.version})
                          </div>
                          <div className="text-[#4F4A42] line-clamp-1 max-w-xs">
                            {doc.title}
                          </div>
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-[#4F4A42] capitalize">
                        {doc.doc_type.replace('_', ' ')}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                            doc.package_scope === 'all'
                              ? 'bg-[#EFEAE0] text-[#4F4A42]'
                              : 'bg-[#F5ECD8] text-[#7A3E1D] border border-[#DFC79F]'
                          }`}
                        >
                          {doc.package_scope}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-[#4F4A42]">
                        {String(doc.effective_date).slice(0, 10)}
                      </td>
                      <td className="px-3 py-2.5 text-[#4F4A42]">
                        {doc.amends_doc_code
                          ? `${doc.amends_doc_code} §${doc.amends_clause}`
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${
                            STATUS_BADGE[doc.status] || 'bg-[#EFEAE0] text-[#4F4A42]'
                          }`}
                        >
                          {doc.status === 'processing' && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          {doc.status === 'ready' && (
                            <FileCheck className="w-3 h-3" />
                          )}
                          {doc.status === 'failed' && (
                            <AlertCircle className="w-3 h-3" />
                          )}
                          {doc.status}
                        </span>
                        {doc.status_reason && (
                          <div className="text-[10px] text-[#991B1B] mt-0.5 max-w-[160px] truncate">
                            {doc.status_reason}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[#4F4A42]">
                        <div>
                          {doc.page_count}p / {doc.chunk_count}c
                        </div>
                        {doc.ocr_pages?.length > 0 && (
                          <div className="text-[10px] text-[#7A3E1D] flex items-center gap-1 mt-0.5">
                            <ScanText className="w-3 h-3" />
                            OCR p.{doc.ocr_pages.join(',')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {isAdmin && doc.is_active && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => setReplacingDoc(doc)}
                              className="px-2 py-1 rounded border border-[#D4CCC0] bg-white hover:bg-[#EFE9DC] text-[#8C4A27] inline-flex items-center gap-1"
                              title="Replace with corrected version"
                            >
                              <Replace className="w-3.5 h-3.5" />
                              Replace
                            </button>
                            <button
                              onClick={() => handleDelete(doc)}
                              className="p-1 rounded border border-[#D4CCC0] bg-white hover:bg-[#FCEAEA] text-[#991B1B]"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
