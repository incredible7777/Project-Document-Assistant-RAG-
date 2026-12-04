import express from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { runRagPipeline } from '../services/rag.js';

const router = express.Router();

// List conversations for current user
router.get('/conversations', requireAuth, async (req, res) => {
  try {
    const result = await query(
      `SELECT id, title, created_at, updated_at
       FROM conversations
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT 30`,
      [req.user.id]
    );
    return res.json({ conversations: result.rows });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Create a conversation
router.post('/conversations', requireAuth, async (req, res) => {
  try {
    const title = (req.body?.title || 'New Conversation').slice(0, 100);
    const result = await query(
      `INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING *`,
      [req.user.id, title]
    );
    return res.status(201).json({ conversation: result.rows[0] });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Get messages of a conversation
router.get('/conversations/:id/messages', requireAuth, async (req, res) => {
  try {
    const convRes = await query(
      `SELECT id FROM conversations WHERE id = $1 AND user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (convRes.rows.length === 0) {
      return res.status(404).json({ error: 'Conversation not found' });
    }

    const msgRes = await query(
      `SELECT m.*,
              f.rating AS user_rating,
              f.comment AS user_comment
       FROM messages m
       LEFT JOIN answer_feedback f
         ON f.message_id = m.id AND f.user_id = $2
       WHERE m.conversation_id = $1
       ORDER BY m.created_at ASC`,
      [req.params.id, req.user.id]
    );

    return res.json({ messages: msgRes.rows });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Streaming RAG endpoint (Server-Sent Events)
router.post('/ask', requireAuth, async (req, res) => {
  const {
    conversationId: requestedConvId,
    question,
    asOnDate = null,
    language = 'auto',
  } = req.body || {};

  if (!question || !String(question).trim()) {
    return res.status(400).json({ error: 'Question is required' });
  }

  const cleanQuestion = String(question).trim();
  const cleanAsOn =
    asOnDate && /^\d{4}-\d{2}-\d{2}$/.test(String(asOnDate))
      ? String(asOnDate)
      : null;

  // Set SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    let conversationId = requestedConvId;
    if (conversationId) {
      const check = await query(
        `SELECT id FROM conversations WHERE id = $1 AND user_id = $2`,
        [conversationId, req.user.id]
      );
      if (check.rows.length === 0) {
        conversationId = null;
      }
    }

    if (!conversationId) {
      const created = await query(
        `INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING id`,
        [req.user.id, cleanQuestion.slice(0, 70)]
      );
      conversationId = created.rows[0].id;
    }

    // Save user turn
    await query(
      `INSERT INTO messages (conversation_id, role, content, as_on_date)
       VALUES ($1, 'user', $2, $3)`,
      [conversationId, cleanQuestion, cleanAsOn]
    );

    sendEvent('meta', { conversationId });

    const ragResult = await runRagPipeline({
      conversationId,
      question: cleanQuestion,
      user: req.user,
      asOnDate: cleanAsOn,
      preferredLanguage: language,
      onToken: (delta) => {
        sendEvent('token', { delta });
      },
    });

    const savedMsgRes = await query(
      `INSERT INTO messages (
         conversation_id, role, content, as_on_date, citations,
         closest_passages, amendments_applied, conflicts_detected,
         not_found, language, latency_ms, prompt_tokens,
         completion_tokens, estimated_cost_usd
       ) VALUES ($1,'assistant',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id, created_at`,
      [
        conversationId,
        ragResult.answer,
        cleanAsOn,
        JSON.stringify(ragResult.citations),
        JSON.stringify(ragResult.closestPassages),
        JSON.stringify(ragResult.amendmentsApplied),
        JSON.stringify(ragResult.disagreements),
        ragResult.notFound,
        ragResult.language,
        ragResult.latencyMs,
        ragResult.promptTokens,
        ragResult.completionTokens,
        ragResult.estimatedCostUsd,
      ]
    );

    await query(
      `UPDATE conversations SET updated_at = NOW() WHERE id = $1`,
      [conversationId]
    );

    sendEvent('done', {
      conversationId,
      messageId: savedMsgRes.rows[0].id,
      answer: ragResult.answer,
      notFound: ragResult.notFound,
      citations: ragResult.citations,
      closestPassages: ragResult.closestPassages,
      amendmentsApplied: ragResult.amendmentsApplied,
      disagreements: ragResult.disagreements,
      matchedTables: ragResult.matchedTables,
      language: ragResult.language,
      latencyMs: ragResult.latencyMs,
      promptTokens: ragResult.promptTokens,
      completionTokens: ragResult.completionTokens,
      estimatedCostUsd: ragResult.estimatedCostUsd,
    });

    res.end();
  } catch (err) {
    console.error('[chat/ask] Error:', err);
    sendEvent('error', { error: err.message || 'Failed to answer question' });
    res.end();
  }
});

// Submit thumbs up/down feedback with optional comment
router.post('/feedback', requireAuth, async (req, res) => {
  try {
    const { messageId, rating, comment = '' } = req.body || {};
    if (!messageId || !['up', 'down'].includes(rating)) {
      return res
        .status(400)
        .json({ error: 'messageId and rating (up|down) are required' });
    }

    const msgCheck = await query(
      `SELECT m.id
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.id = $1 AND c.user_id = $2`,
      [messageId, req.user.id]
    );
    if (msgCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Message not found' });
    }

    const resDb = await query(
      `INSERT INTO answer_feedback (message_id, user_id, rating, comment)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (message_id, user_id)
       DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, created_at = NOW()
       RETURNING *`,
      [messageId, req.user.id, rating, String(comment).trim()]
    );

    return res.json({ feedback: resDb.rows[0] });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
