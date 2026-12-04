import { GoogleGenAI } from '@google/genai';
import { config, hasValidGeminiKey } from '../config.js';

const FALLBACK_CHAT_MODEL = 'gemini-3.5-flash-lite';
let cachedClient = null;

function getClient() {
  if (!hasValidGeminiKey()) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in .env to enable Gemini embeddings and chat.'
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({ apiKey: config.geminiApiKey });
  }
  return cachedClient;
}

function isModelUnavailableError(err) {
  const msg = String(err?.message || err || '');
  return (
    err?.status === 404 ||
    msg.includes('NOT_FOUND') ||
    msg.includes('no longer available') ||
    msg.includes('"code":404') ||
    msg.includes('"code": 404')
  );
}

async function withChatModelFallback(runWithModel) {
  try {
    return await runWithModel(config.geminiChatModel);
  } catch (err) {
    if (
      config.geminiChatModel !== FALLBACK_CHAT_MODEL &&
      isModelUnavailableError(err)
    ) {
      return await runWithModel(FALLBACK_CHAT_MODEL);
    }
    throw err;
  }
}

export async function embedText(text) {
  const ai = getClient();
  const response = await ai.models.embedContent({
    model: config.geminiEmbeddingModel,
    contents: text.slice(0, 8000),
    config: {
      outputDimensionality: config.embeddingDim,
    },
  });
  const values = response?.embeddings?.[0]?.values;
  if (!values || !values.length) {
    throw new Error('Gemini embedContent returned empty embedding vector');
  }
  return values;
}

export async function embedBatch(texts) {
  const vectors = [];
  for (const text of texts) {
    const vec = await embedText(text);
    vectors.push(vec);
  }
  return vectors;
}

export function containsDevanagari(text) {
  return /[\u0900-\u097F]/.test(text || '');
}

/**
 * Rewrites follow-up questions (e.g. "and for DBM?") or Hindi queries into a
 * standalone English search query while preserving exact clause numbers.
 */
export async function rewriteQueryForRetrieval(question, history = []) {
  const isHindi = containsDevanagari(question);
  const needsContext =
    history.length > 0 &&
    (question.trim().split(/\s+/).length <= 7 ||
      /\b(it|that|this|they|same|also|and for|what about|above|previous)\b/i.test(
        question
      ));

  if (!isHindi && !needsContext) {
    return { searchQuery: question, language: 'en' };
  }

  if (!hasValidGeminiKey()) {
    return {
      searchQuery: question,
      language: isHindi ? 'hi' : 'en',
    };
  }

  try {
    const ai = getClient();
    const recentTurns = history
      .slice(-4)
      .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 300)}`)
      .join('\n');

    const prompt = [
      'Convert the user question into a concise, standalone English search query for highway construction project documents (clauses, tables, circulars, minutes).',
      'Rules:',
      '- Preserve any clause numbers (e.g. 4.12.3, 13.3, 406.3), package codes (PKG-1, PKG-2, PKG-3), and road layer names (Embankment, Subgrade, GSB, WMM, DBM, BC) verbatim.',
      '- If the question is a follow-up (like "and for DBM?"), combine it with the topic from conversation history.',
      '- If the question is in Hindi, translate it to English technical terms.',
      '- Return ONLY the single search query line, nothing else.',
      recentTurns ? `\nConversation history:\n${recentTurns}` : '',
      `\nUser question: ${question}`,
    ].join('\n');

    const res = await withChatModelFallback((model) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: { temperature: 0 },
      })
    );

    const rewritten = (res.text || '').trim();
    return {
      searchQuery: rewritten || question,
      language: isHindi ? 'hi' : 'en',
    };
  } catch {
    return {
      searchQuery: question,
      language: isHindi ? 'hi' : 'en',
    };
  }
}

export async function streamGroundedAnswer({
  systemInstruction,
  contents,
  onDelta,
}) {
  const ai = getClient();

  return withChatModelFallback(async (model) => {
    let fullText = '';
    let usageMetadata = null;

    try {
      const responseStream = await ai.models.generateContentStream({
        model,
        contents,
        config: {
          systemInstruction,
          temperature: 0.1,
        },
      });

      for await (const chunk of responseStream) {
        const delta = chunk.text || '';
        if (delta) {
          fullText += delta;
          if (onDelta) onDelta(delta);
        }
        if (chunk.usageMetadata) {
          usageMetadata = chunk.usageMetadata;
        }
      }

      return {
        text: fullText,
        promptTokens: usageMetadata?.promptTokenCount || 0,
        completionTokens: usageMetadata?.candidatesTokenCount || 0,
        totalTokens: usageMetadata?.totalTokenCount || 0,
      };
    } catch (streamErr) {
      const msg = String(streamErr?.message || streamErr || '');
      const isStreamFramingError =
        msg.includes('Incomplete JSON segment') ||
        msg.includes('exception parsing stream chunk');

      if (!isStreamFramingError) {
        throw streamErr;
      }

      // If tokens already streamed before trailing EOF framing glitch, preserve them
      if (fullText.trim().length > 0) {
        return {
          text: fullText,
          promptTokens: usageMetadata?.promptTokenCount || 0,
          completionTokens: usageMetadata?.candidatesTokenCount || 0,
          totalTokens: usageMetadata?.totalTokenCount || 0,
        };
      }

      // Otherwise cleanly fall back to unary generateContent (plain JSON, no SSE framing)
      const res = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          temperature: 0.1,
        },
      });

      const text = res.text || '';
      if (text && onDelta) {
        onDelta(text);
      }
      const usage = res.usageMetadata || null;
      return {
        text,
        promptTokens: usage?.promptTokenCount || 0,
        completionTokens: usage?.candidatesTokenCount || 0,
        totalTokens: usage?.totalTokenCount || 0,
      };
    }
  });
}
