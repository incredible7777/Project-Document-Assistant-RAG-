import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Plus,
  Calendar,
  Languages,
  AlertTriangle,
  GitCompareArrows,
  ThumbsUp,
  ThumbsDown,
  BookOpen,
  Clock,
  Coins,
  HelpCircle,
  Table as TableIcon,
  MessageSquare,
} from 'lucide-react';
import { api, askQuestionStream } from '../api/client.js';

const QUICK_PROMPTS = [
  {
    label: 'Clause 4.12.3 (Amended)',
    q: 'What is the notice period for Extension of Time under Clause 4.12.3?',
  },
  {
    label: 'Clause 13.3 (Exact)',
    q: 'What does clause 13.3 say?',
  },
  {
    label: 'Quality Table (DBM)',
    q: 'From the Quality Control Manual table, what is the test frequency and acceptance criteria for DBM?',
  },
  {
    label: 'Scanned Culvert Order',
    q: 'What concrete grade and minimum cementitious content is specified for the Box Culvert at Chainage 14+200?',
  },
  {
    label: 'PKG-2 Quarry Access',
    q: 'Which quarry is approved for PKG-2 and what is the extra haulage rate?',
  },
  {
    label: 'Subgrade CBR Soaking',
    q: 'How many days must Subgrade CBR samples be soaked before penetration testing?',
  },
  {
    label: 'Hindi Query (WMM)',
    q: 'WMM के लिए आवश्यक कॉम्पैक्शन MDD प्रतिशत क्या है?',
  },
  {
    label: 'Out-of-Scope Check',
    q: 'What is the penalty for late submission of drone photogrammetry flights on Mars?',
  },
];

function renderContentWithCitations(content, citations = [], onSelectCitation) {
  if (!content) return null;
  const parts = content.split(/(\[[^\[\]]+?,\s*p\.\s*\d+\])/g);
  return parts.map((part, idx) => {
    const match = part.match(/^\[([^\[\]]+?),\s*p\.\s*(\d+)\]$/);
    if (match) {
      const docCode = match[1].trim();
      const pageNum = Number(match[2]);
      const matched = citations.find(
        (c) =>
          c.doc_code.toUpperCase() === docCode.toUpperCase() &&
          c.page_number === pageNum
      );
      if (matched) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectCitation(matched)}
            className="inline-flex items-center gap-1 mx-0.5 px-1.5 py-0.5 rounded bg-[#F5ECD8] hover:bg-[#EBDCBC] border border-[#D7C39A] text-[#7A3E1D] text-xs font-medium transition align-baseline cursor-pointer"
            title={`Open ${matched.doc_code} at page ${matched.page_number}`}
          >
            <BookOpen className="w-3 h-3" />
            {part}
          </button>
        );
      }
    }
    return <span key={idx}>{part}</span>;
  });
}

export default function ChatPanel({ user, onOpenCitation }) {
  const [conversations, setConversations] = useState([]);
  const [activeConvId, setActiveConvId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [asOnDate, setAsOnDate] = useState('');
  const [language, setLanguage] = useState('auto');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');
  const [feedbackDraft, setFeedbackDraft] = useState(null);

  const bottomRef = useRef(null);
  const skipNextFetchRef = useRef(false);

  const loadConversations = async () => {
    try {
      const data = await api.listConversations();
      setConversations(data.conversations || []);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    setActiveConvId(null);
    setMessages([]);
    loadConversations();
  }, [user.id]);

  useEffect(() => {
    if (!activeConvId) return;
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }
    api
      .getMessages(activeConvId)
      .then((data) => setMessages(data.messages || []))
      .catch((err) => setError(err.message));
  }, [activeConvId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  const startNewChat = () => {
    setActiveConvId(null);
    setMessages([]);
    setError('');
  };

  const handleSend = async (customQuestion) => {
    const q = (customQuestion ?? input).trim();
    if (!q || streaming) return;

    setError('');
    if (!customQuestion) setInput('');

    const tempUserMsg = {
      id: `temp-u-${Date.now()}`,
      role: 'user',
      content: q,
      as_on_date: asOnDate || null,
    };
    const tempBotId = `temp-a-${Date.now()}`;
    const tempBotMsg = {
      id: tempBotId,
      role: 'assistant',
      content: '',
      citations: [],
      closest_passages: [],
      amendments_applied: [],
      conflicts_detected: [],
      matchedTables: [],
      streaming: true,
    };

    setMessages((prev) => [...prev, tempUserMsg, tempBotMsg]);
    setStreaming(true);

    try {
      await askQuestionStream({
        conversationId: activeConvId,
        question: q,
        asOnDate: asOnDate || null,
        language,
        onMeta: (meta) => {
          if (meta.conversationId && !activeConvId) {
            skipNextFetchRef.current = true;
            setActiveConvId(meta.conversationId);
          }
        },
        onToken: (delta) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempBotId ? { ...m, content: m.content + delta } : m
            )
          );
        },
        onDone: (payload) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempBotId
                ? {
                    ...m,
                    id: payload.messageId,
                    content: payload.answer,
                    not_found: payload.notFound,
                    citations: payload.citations || [],
                    closest_passages: payload.closestPassages || [],
                    amendments_applied: payload.amendmentsApplied || [],
                    conflicts_detected: payload.disagreements || [],
                    matchedTables: payload.matchedTables || [],
                    latency_ms: payload.latencyMs,
                    estimated_cost_usd: payload.estimatedCostUsd,
                    prompt_tokens: payload.promptTokens,
                    completion_tokens: payload.completionTokens,
                    streaming: false,
                  }
                : m
            )
          );
          loadConversations();
        },
        onError: (err) => {
          setError(err.message);
          setMessages((prev) => prev.filter((m) => m.id !== tempBotId));
        },
      });
    } catch (err) {
      setError(err.message);
      setMessages((prev) => prev.filter((m) => m.id !== tempBotId));
    } finally {
      setStreaming(false);
    }
  };

  const submitFeedback = async () => {
    if (!feedbackDraft) return;
    try {
      await api.submitFeedback(
        feedbackDraft.messageId,
        feedbackDraft.rating,
        feedbackDraft.comment
      );
      setMessages((prev) =>
        prev.map((m) =>
          m.id === feedbackDraft.messageId
            ? {
                ...m,
                user_rating: feedbackDraft.rating,
                user_comment: feedbackDraft.comment,
              }
            : m
        )
      );
      setFeedbackDraft(null);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="flex h-full overflow-hidden">
      <aside className="hidden md:flex w-60 flex-col border-r border-[#DDD6C8] bg-[#EFEAE0]">
        <div className="p-3 border-b border-[#DDD6C8]">
          <button
            onClick={startNewChat}
            className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-[#8C4A27] hover:bg-[#753C1E] text-white font-medium py-2 text-xs transition"
          >
            <Plus className="w-4 h-4" />
            New Chat
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {conversations.length === 0 && (
            <div className="px-2 py-3 text-xs text-[#787166]">
              No conversations yet.
            </div>
          )}
          {conversations.map((c) => (
            <button
              key={c.id}
              onClick={() => setActiveConvId(c.id)}
              className={`w-full text-left px-2.5 py-2 rounded-lg text-xs truncate flex items-center gap-2 transition ${
                activeConvId === c.id
                  ? 'bg-[#FCFBF8] border border-[#D4CCC0] text-[#22201D] font-medium'
                  : 'text-[#4F4A42] hover:bg-[#E7E0D3]'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-60" />
              <span className="truncate">{c.title}</span>
            </button>
          ))}
        </div>

        <div className="p-3 border-t border-[#DDD6C8] text-[11px] text-[#6B655B]">
          {user.role === 'admin' || user.role === 'head_office'
            ? 'Scope: All packages'
            : `Scope: ALL + ${(user.assigned_packages || []).join(', ')}`}
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 bg-[#F4F0E8]">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 border-b border-[#DDD6C8] bg-[#FAF7F0]">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 text-[#4F4A42]">
              <Calendar className="w-3.5 h-3.5 text-[#8C4A27]" />
              <span>As on date:</span>
              <input
                type="date"
                value={asOnDate}
                onChange={(e) => setAsOnDate(e.target.value)}
                className="bg-white border border-[#D4CCC0] rounded px-2 py-1 text-xs text-[#22201D] focus:outline-none focus:border-[#8C4A27]"
              />
              {asOnDate && (
                <button
                  onClick={() => setAsOnDate('')}
                  className="text-[11px] text-[#8C4A27] hover:underline ml-1"
                >
                  Clear
                </button>
              )}
            </label>

            <label className="flex items-center gap-1.5 text-[#4F4A42]">
              <Languages className="w-3.5 h-3.5 text-[#5C5449]" />
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="bg-white border border-[#D4CCC0] rounded px-2 py-1 text-xs text-[#22201D] focus:outline-none focus:border-[#8C4A27]"
              >
                <option value="auto">Auto (EN / हिंदी)</option>
                <option value="hi">Hindi (हिंदी)</option>
              </select>
            </label>
          </div>

          <button
            onClick={startNewChat}
            className="md:hidden text-xs px-2.5 py-1 rounded border border-[#D4CCC0] bg-white text-[#22201D]"
          >
            + New Chat
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {messages.length === 0 && (
            <div className="max-w-3xl mx-auto py-8 space-y-5">
              <h2 className="text-lg font-semibold text-[#22201D]">
                NH-48 Project Documents
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {QUICK_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    onClick={() => handleSend(item.q)}
                    className="text-left p-3 rounded-lg bg-[#FCFBF8] hover:bg-white border border-[#DDD6C8] hover:border-[#B38E6B] transition"
                  >
                    <div className="text-xs font-semibold text-[#8C4A27]">
                      {item.label}
                    </div>
                    <div className="text-xs text-[#4F4A42] mt-1 line-clamp-2">
                      {item.q}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`max-w-4xl mx-auto flex ${
                  isUser ? 'justify-end' : 'justify-start'
                }`}
              >
                <div
                  className={`rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    isUser
                      ? 'bg-[#E6DCCB] text-[#22201D] border border-[#D4C5AC] max-w-xl'
                      : 'bg-[#FCFBF8] border border-[#DDD6C8] text-[#22201D] w-full space-y-3'
                  }`}
                >
                  {isUser ? (
                    <div>
                      <div>{msg.content}</div>
                      {msg.as_on_date && (
                        <div className="text-[11px] text-[#6B655B] mt-1">
                          As on: {msg.as_on_date}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {msg.amendments_applied?.length > 0 && (
                        <div className="rounded-lg bg-[#EEF4EE] border border-[#C6D8C7] p-2.5 text-xs space-y-1">
                          <div className="font-semibold text-[#2E523A] flex items-center gap-1.5">
                            <GitCompareArrows className="w-3.5 h-3.5" />
                            Amended Rule Applied
                          </div>
                          {msg.amendments_applied.map((a, i) => (
                            <div key={i} className="text-[#364F3D]">
                              {a.summary}
                            </div>
                          ))}
                        </div>
                      )}

                      {msg.conflicts_detected?.length > 0 && (
                        <div className="rounded-lg bg-[#FDF3E7] border border-[#E5C9A1] p-2.5 text-xs space-y-2">
                          <div className="font-semibold text-[#8A4B16] flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Conflicting Same-Rank Documents
                          </div>
                          {msg.conflicts_detected.map((d, idx) => (
                            <div
                              key={idx}
                              className="grid grid-cols-1 md:grid-cols-2 gap-2"
                            >
                              {[d.doc_a, d.doc_b].map((side, sIdx) => (
                                <div
                                  key={sIdx}
                                  className="rounded bg-white border border-[#E6D8C3] p-2.5"
                                >
                                  <div className="font-semibold text-[#6E3D13]">
                                    {side.doc_code} (p.{side.page_number}) —{' '}
                                    {side.effective_date}
                                  </div>
                                  <div className="text-[#4F4A42] mt-1">
                                    {side.snippet}
                                  </div>
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="whitespace-pre-wrap">
                        {msg.streaming && !msg.content
                          ? 'Searching documents...'
                          : renderContentWithCitations(
                              msg.content,
                              msg.citations || [],
                              onOpenCitation
                            )}
                        {msg.streaming && (
                          <span className="inline-block w-1.5 h-4 ml-1 bg-[#8C4A27] animate-pulse align-middle" />
                        )}
                      </div>

                      {msg.matchedTables?.length > 0 && (
                        <div className="rounded-lg bg-[#F7F4EC] border border-[#DDD6C8] p-3 space-y-2">
                          <div className="text-xs font-semibold text-[#4F4A42] flex items-center gap-1.5">
                            <TableIcon className="w-3.5 h-3.5" />
                            Table Extract
                          </div>
                          {msg.matchedTables.map((tbl, tIdx) => (
                            <div key={tIdx} className="overflow-x-auto">
                              <div className="text-[11px] text-[#6B655B] mb-1">
                                {tbl.caption} ({tbl.doc_code}, p.{tbl.page_number})
                              </div>
                              <table className="w-full text-xs border-collapse bg-white">
                                <thead>
                                  <tr className="bg-[#EFE9DC] text-[#22201D]">
                                    {tbl.headers.map((h, hIdx) => (
                                      <th
                                        key={hIdx}
                                        className="border border-[#D4CCC0] px-2 py-1 text-left"
                                      >
                                        {h}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {tbl.rows.map((r, rIdx) => (
                                    <tr key={rIdx}>
                                      {r.map((cell, cIdx) => (
                                        <td
                                          key={cIdx}
                                          className="border border-[#E6E0D4] px-2 py-1 text-[#22201D]"
                                        >
                                          {cell}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ))}
                        </div>
                      )}

                      {msg.citations?.length > 0 && (
                        <div className="pt-2 border-t border-[#E6E0D4] flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-[#6B655B] mr-1">
                            Sources:
                          </span>
                          {msg.citations.map((c) => (
                            <button
                              key={c.chunk_id}
                              onClick={() => onOpenCitation(c)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#F5ECD8] hover:bg-[#EBDCBC] border border-[#D7C39A] text-xs text-[#7A3E1D] transition"
                            >
                              <BookOpen className="w-3 h-3" />
                              {c.doc_code}, p.{c.page_number}
                            </button>
                          ))}
                        </div>
                      )}

                      {msg.not_found && msg.closest_passages?.length > 0 && (
                        <div className="rounded-lg bg-[#F7F4EC] border border-[#DDD6C8] p-3 space-y-2">
                          <div className="text-xs font-semibold text-[#4F4A42] flex items-center gap-1.5">
                            <HelpCircle className="w-3.5 h-3.5 text-[#8C4A27]" />
                            Closest Passages
                          </div>
                          {msg.closest_passages.map((p) => (
                            <div
                              key={p.chunk_id}
                              className="text-xs p-2 rounded bg-white border border-[#E2DACB] flex items-start justify-between gap-2"
                            >
                              <div>
                                <div className="font-semibold text-[#8C4A27]">
                                  {p.doc_code}, p.{p.page_number}
                                </div>
                                <div className="text-[#4F4A42] mt-0.5">{p.snippet}</div>
                              </div>
                              <button
                                onClick={() =>
                                  onOpenCitation({
                                    ...p,
                                    highlight_terms: [],
                                  })
                                }
                                className="shrink-0 text-[11px] px-2 py-1 rounded border border-[#D4CCC0] bg-[#F7F4EC] hover:bg-[#EFE9DC] text-[#22201D]"
                              >
                                View PDF
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {!msg.streaming && (
                        <div className="pt-2 border-t border-[#ECE6DA] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#787166]">
                          <div className="flex items-center gap-3">
                            {msg.latency_ms != null && (
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {msg.latency_ms} ms
                              </span>
                            )}
                            {msg.estimated_cost_usd != null && (
                              <span className="inline-flex items-center gap-1">
                                <Coins className="w-3 h-3" />
                                ${Number(msg.estimated_cost_usd).toFixed(6)}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() =>
                                setFeedbackDraft({
                                  messageId: msg.id,
                                  rating: 'up',
                                  comment: msg.user_comment || '',
                                })
                              }
                              className={`p-1.5 rounded border transition ${
                                msg.user_rating === 'up'
                                  ? 'bg-[#E5F0E7] border-[#9EC4A6] text-[#2D5939]'
                                  : 'border-[#DDD6C8] hover:bg-[#EFE9DC] text-[#6B655B]'
                              }`}
                              title="Helpful"
                            >
                              <ThumbsUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() =>
                                setFeedbackDraft({
                                  messageId: msg.id,
                                  rating: 'down',
                                  comment: msg.user_comment || '',
                                })
                              }
                              className={`p-1.5 rounded border transition ${
                                msg.user_rating === 'down'
                                  ? 'bg-[#FCEAEA] border-[#E8B2B2] text-[#991B1B]'
                                  : 'border-[#DDD6C8] hover:bg-[#EFE9DC] text-[#6B655B]'
                              }`}
                              title="Needs correction"
                            >
                              <ThumbsDown className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}

                      {feedbackDraft?.messageId === msg.id && (
                        <div className="mt-2 p-2.5 rounded-lg bg-[#F7F4EC] border border-[#D4CCC0] flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={feedbackDraft.comment}
                            onChange={(e) =>
                              setFeedbackDraft({
                                ...feedbackDraft,
                                comment: e.target.value,
                              })
                            }
                            placeholder="Optional comment..."
                            className="flex-1 bg-white border border-[#D4CCC0] rounded px-2.5 py-1.5 text-xs text-[#22201D] focus:outline-none focus:border-[#8C4A27]"
                          />
                          <div className="flex gap-1.5">
                            <button
                              onClick={submitFeedback}
                              className="px-3 py-1.5 rounded bg-[#8C4A27] text-white font-medium text-xs"
                            >
                              Submit
                            </button>
                            <button
                              onClick={() => setFeedbackDraft(null)}
                              className="px-2.5 py-1.5 rounded border border-[#D4CCC0] bg-white text-[#4F4A42] text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>

        {error && (
          <div className="mx-4 mb-2 px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="p-3 border-t border-[#DDD6C8] bg-[#FAF7F0]"
        >
          <div className="max-w-4xl mx-auto flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about clauses, circulars, test frequencies, or follow up..."
              disabled={streaming}
              className="flex-1 rounded-lg bg-white border border-[#D4CCC0] px-3.5 py-2 text-sm text-[#22201D] placeholder-[#8A8276] focus:outline-none focus:border-[#8C4A27] disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={streaming || !input.trim()}
              className="px-4 py-2 rounded-lg bg-[#8C4A27] hover:bg-[#753C1E] text-white font-medium text-sm flex items-center gap-1.5 transition disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Ask</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
