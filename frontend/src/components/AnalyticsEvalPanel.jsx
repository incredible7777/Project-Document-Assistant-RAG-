import React, { useEffect, useState } from 'react';
import {
  ThumbsUp,
  ThumbsDown,
  Clock,
  Coins,
  BarChart3,
  RefreshCw,
  Cpu,
} from 'lucide-react';
import { api } from '../api/client.js';

export default function AnalyticsEvalPanel() {
  const [feedback, setFeedback] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [evalReport, setEvalReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadAll = async () => {
    setLoading(true);
    setError('');
    try {
      const [fbRes, mRes, evRes] = await Promise.all([
        api.adminFeedback(),
        api.adminMetrics(),
        api.adminEvalSummary(),
      ]);
      setFeedback(fbRes.feedback || []);
      setMetrics(mRes);
      setEvalReport(evRes.report || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  return (
    <div className="h-full overflow-y-auto p-4 md:p-6 bg-[#F4F0E8]">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#22201D]">
            Telemetry, Feedback & Evaluation
          </h2>
          <button
            onClick={loadAll}
            className="text-xs px-3 py-1.5 rounded-lg bg-[#FCFBF8] hover:bg-[#EFE9DC] border border-[#D4CCC0] text-[#22201D] flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-[#FCEAEA] border border-[#F2C2C2] text-xs text-[#991B1B]">
            {error}
          </div>
        )}

        {metrics && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-[#FCFBF8] border border-[#DDD6C8] p-4">
              <div className="text-xs text-[#6B655B] flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-[#8C4A27]" />
                Model
              </div>
              <div className="text-sm font-semibold text-[#22201D] mt-1.5">
                {metrics.chatModel}
              </div>
              <div className="text-[11px] text-[#6B655B] mt-0.5">
                {metrics.embeddingModel} • {metrics.geminiConfigured ? 'Key ready' : 'Key missing'}
              </div>
            </div>

            <div className="rounded-xl bg-[#FCFBF8] border border-[#DDD6C8] p-4">
              <div className="text-xs text-[#6B655B] flex items-center gap-1.5">
                <BarChart3 className="w-4 h-4 text-[#5C5449]" />
                Answers
              </div>
              <div className="text-2xl font-semibold text-[#22201D] mt-1">
                {metrics.summary?.total_answers ?? 0}
              </div>
              <div className="text-[11px] text-[#6B655B] mt-0.5">
                {(metrics.summary?.total_prompt_tokens || 0) +
                  (metrics.summary?.total_completion_tokens || 0)}{' '}
                tokens
              </div>
            </div>

            <div className="rounded-xl bg-[#FCFBF8] border border-[#DDD6C8] p-4">
              <div className="text-xs text-[#6B655B] flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-[#3F624D]" />
                Avg Latency
              </div>
              <div className="text-2xl font-semibold text-[#22201D] mt-1">
                {metrics.summary?.avg_latency_ms ?? 0} ms
              </div>
            </div>

            <div className="rounded-xl bg-[#FCFBF8] border border-[#DDD6C8] p-4">
              <div className="text-xs text-[#6B655B] flex items-center gap-1.5">
                <Coins className="w-4 h-4 text-[#8C4A27]" />
                Est. Cost
              </div>
              <div className="text-2xl font-semibold text-[#22201D] mt-1">
                ${Number(metrics.summary?.total_cost_usd ?? 0).toFixed(5)}
              </div>
            </div>
          </div>
        )}

        <div className="rounded-xl bg-[#FCFBF8] border border-[#DDD6C8] p-4 space-y-3">
          <div className="text-sm font-semibold text-[#22201D]">
            Evaluation Benchmark (28 Questions)
          </div>
          {evalReport ? (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-[#F4F0E8] border border-[#DDD6C8]">
                <div className="text-[#6B655B]">Questions</div>
                <div className="text-xl font-semibold text-[#22201D] mt-1">
                  {evalReport.totalQuestions}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#F4F0E8] border border-[#DDD6C8]">
                <div className="text-[#6B655B]">Top-5 Retrieval Hit Rate</div>
                <div className="text-xl font-semibold text-[#2D5939] mt-1">
                  {evalReport.top5RetrievalHitRatePct}%
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#F4F0E8] border border-[#DDD6C8]">
                <div className="text-[#6B655B]">Citation Hit Rate</div>
                <div className="text-xl font-semibold text-[#8C4A27] mt-1">
                  {evalReport.citationHitRatePct ?? 'Retrieval-only'}
                  {evalReport.citationHitRatePct != null ? '%' : ''}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#F4F0E8] border border-[#DDD6C8]">
                <div className="text-[#6B655B]">RBAC / No-Guessing</div>
                <div className="text-xl font-semibold text-[#22201D] mt-1">
                  {evalReport.guardrailPassRatePct}%
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-[#6B655B]">
              Run <code className="text-[#8C4A27]">npm run eval</code> inside <code>backend/</code> to generate{' '}
              <code>sample_data/eval_report.json</code>.
            </div>
          )}
        </div>

        <div className="rounded-xl bg-[#FCFBF8] border border-[#DDD6C8] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#DDD6C8] text-sm font-semibold text-[#22201D]">
            User Feedback ({feedback.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#EFEAE0] text-[#4F4A42] border-b border-[#DDD6C8]">
                <tr>
                  <th className="px-4 py-2.5">Rating</th>
                  <th className="px-3 py-2.5">User</th>
                  <th className="px-3 py-2.5">Question</th>
                  <th className="px-3 py-2.5">Comment</th>
                  <th className="px-3 py-2.5">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAE4D7]">
                {!loading && feedback.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-5 text-center text-[#787166]">
                      No feedback submitted yet.
                    </td>
                  </tr>
                )}
                {feedback.map((f) => (
                  <tr key={f.id}>
                    <td className="px-4 py-2.5">
                      {f.rating === 'up' ? (
                        <span className="inline-flex items-center gap-1 text-[#2D5939]">
                          <ThumbsUp className="w-3.5 h-3.5" /> Up
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#991B1B]">
                          <ThumbsDown className="w-3.5 h-3.5" /> Down
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[#4F4A42]">
                      {f.user_name} ({f.user_role})
                    </td>
                    <td className="px-3 py-2.5 text-[#22201D] max-w-xs truncate">
                      {f.question_text}
                    </td>
                    <td className="px-3 py-2.5 text-[#4F4A42]">
                      {f.comment || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-[#6B655B]">
                      {new Date(f.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl bg-[#FCFBF8] border border-[#DDD6C8] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#DDD6C8] text-sm font-semibold text-[#22201D]">
            Time & Cost Per Answer
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#EFEAE0] text-[#4F4A42] border-b border-[#DDD6C8]">
                <tr>
                  <th className="px-4 py-2.5">User</th>
                  <th className="px-3 py-2.5">Question</th>
                  <th className="px-3 py-2.5">Latency</th>
                  <th className="px-3 py-2.5">Tokens (In / Out)</th>
                  <th className="px-3 py-2.5">Est. Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAE4D7]">
                {(metrics?.recentAnswers || []).map((row) => (
                  <tr key={row.id}>
                    <td className="px-4 py-2.5 text-[#4F4A42]">{row.user_email}</td>
                    <td className="px-3 py-2.5 text-[#22201D] max-w-sm truncate">
                      {row.question_text}
                    </td>
                    <td className="px-3 py-2.5 text-[#4F4A42]">
                      {row.latency_ms} ms
                    </td>
                    <td className="px-3 py-2.5 text-[#4F4A42]">
                      {row.prompt_tokens || 0} / {row.completion_tokens || 0}
                    </td>
                    <td className="px-3 py-2.5 text-[#8C4A27] font-medium">
                      ${Number(row.estimated_cost_usd || 0).toFixed(6)}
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
