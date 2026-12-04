import fs from 'fs';
import path from 'path';
import { config, hasValidGeminiKey } from './config.js';
import { pool, query } from './db.js';
import { retrievePassages } from './services/retriever.js';
import { enrichWithAmendments } from './services/amendments.js';
import { hasSufficientEvidence, runRagPipeline } from './services/rag.js';

const QUESTIONS_PATH = path.join(config.sampleDataDir, 'eval_questions.json');
const REPORT_PATH = path.join(config.sampleDataDir, 'eval_report.json');

async function getOrCreateEvalConv(userId) {
  const res = await query(
    `INSERT INTO conversations (user_id, title) VALUES ($1, 'Automated Eval Run') RETURNING id`,
    [userId]
  );
  return res.rows[0].id;
}

export async function runEvaluation() {
  if (!fs.existsSync(QUESTIONS_PATH)) {
    throw new Error(`Missing ${QUESTIONS_PATH}. Run scripts/generateSamplePdfs.js first.`);
  }

  const questions = JSON.parse(fs.readFileSync(QUESTIONS_PATH, 'utf-8'));
  const geminiEnabled = hasValidGeminiKey();

  const adminRes = await query(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`);
  const evalUserId = adminRes.rows[0]?.id;

  let answerableTotal = 0;
  let top5RetrievalHits = 0;
  let citationHits = 0;
  let guardrailTotal = 0;
  let guardrailPasses = 0;

  const details = [];

  for (const item of questions) {
    const simulatedUser = {
      id: evalUserId,
      role: item.role || 'engineer',
      assigned_packages: item.packages || ['PKG-1'],
    };

    const { chunks: rawChunks, keywords, clauseQueries } = await retrievePassages({
      searchQuery: item.question,
      user: simulatedUser,
      asOnDate: item.as_on_date || null,
      topK: 8,
    });

    const { chunks } = await enrichWithAmendments({
      chunks: rawChunks,
      user: simulatedUser,
      asOnDate: item.as_on_date || null,
    });

    const top5 = chunks.slice(0, 5);

    if (item.expect_not_found) {
      guardrailTotal++;
      const sufficient = hasSufficientEvidence(chunks, keywords, clauseQueries);
      const passed = !sufficient;
      if (passed) guardrailPasses++;
      details.push({
        id: item.id,
        category: item.category,
        expect_not_found: true,
        passed_guardrail: passed,
        top_docs: top5.map((c) => `${c.doc_code}:p${c.page_number}`),
      });
      continue;
    }

    answerableTotal++;
    const hitInTop5 = top5.some(
      (c) =>
        c.doc_code === item.expected_doc_code &&
        c.page_number === item.expected_page
    );
    if (hitInTop5) top5RetrievalHits++;

    let citedExpected = null;
    if (geminiEnabled && evalUserId) {
      const convId = await getOrCreateEvalConv(evalUserId);
      const ragRes = await runRagPipeline({
        conversationId: convId,
        question: item.question,
        user: simulatedUser,
        asOnDate: item.as_on_date || null,
      });
      citedExpected = ragRes.citations.some(
        (c) =>
          c.doc_code === item.expected_doc_code &&
          c.page_number === item.expected_page
      );
      if (citedExpected) citationHits++;
    }

    details.push({
      id: item.id,
      category: item.category,
      expected: `${item.expected_doc_code}:p${item.expected_page}`,
      top5_hit: hitInTop5,
      citation_hit: citedExpected,
      top_docs: top5.map((c) => `${c.doc_code}:p${c.page_number}`),
    });
  }

  const top5HitRate =
    answerableTotal > 0
      ? Number(((top5RetrievalHits / answerableTotal) * 100).toFixed(1))
      : 0;
  const citationHitRate =
    geminiEnabled && answerableTotal > 0
      ? Number(((citationHits / answerableTotal) * 100).toFixed(1))
      : null;
  const guardrailRate =
    guardrailTotal > 0
      ? Number(((guardrailPasses / guardrailTotal) * 100).toFixed(1))
      : 100;

  const report = {
    generatedAt: new Date().toISOString(),
    geminiEnabled,
    totalQuestions: questions.length,
    answerableQuestions: answerableTotal,
    guardrailQuestions: guardrailTotal,
    top5RetrievalHits,
    top5RetrievalHitRatePct: top5HitRate,
    citationHits: geminiEnabled ? citationHits : null,
    citationHitRatePct: citationHitRate,
    guardrailPasses,
    guardrailPassRatePct: guardrailRate,
    details,
  };

  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

  console.log('\n=== Rodic RAG Evaluation Summary ===');
  console.log(`Total Questions:           ${report.totalQuestions}`);
  console.log(
    `Top-5 Retrieval Hit Rate:  ${top5RetrievalHits}/${answerableTotal} (${top5HitRate}%)`
  );
  console.log(
    `Answer Citation Hit Rate:  ${
      citationHitRate !== null
        ? `${citationHits}/${answerableTotal} (${citationHitRate}%)`
        : 'Skipped (set GEMINI_API_KEY for full LLM citation check)'
    }`
  );
  console.log(
    `RBAC / No-Guessing Rate:   ${guardrailPasses}/${guardrailTotal} (${guardrailRate}%)`
  );
  console.log(`Report saved to: ${REPORT_PATH}\n`);

  await pool.end();
  return report;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('runEval.js')) {
  runEvaluation().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
