const API_HOST = (import.meta.env.VITE_API_URL || '')
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');
const API_BASE = `${API_HOST}/api`;

export function getStoredToken() {
  return localStorage.getItem('rodic_rag_token') || '';
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem('rodic_rag_token', token);
  } else {
    localStorage.removeItem('rodic_rag_token');
  }
}

async function apiFetch(path, options = {}) {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  health: () => apiFetch('/health'),
  demoUsers: () => apiFetch('/auth/demo-users'),
  login: (email, password) =>
    apiFetch('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  me: () => apiFetch('/auth/me'),

  listDocuments: (includeHistory = false) =>
    apiFetch(`/documents?includeHistory=${includeHistory ? 'true' : 'false'}`),
  uploadDocument: (formData) =>
    apiFetch('/documents', { method: 'POST', body: formData }),
  replaceDocument: (id, formData) =>
    apiFetch(`/documents/${id}/replace`, { method: 'POST', body: formData }),
  deleteDocument: (id) =>
    apiFetch(`/documents/${id}`, { method: 'DELETE' }),
  syncEmbeddings: () =>
    apiFetch('/documents/sync-embeddings', { method: 'POST' }),
  getDocumentFileUrl: (id) =>
    `${API_BASE}/documents/${id}/file?token=${encodeURIComponent(getStoredToken())}`,

  listConversations: () => apiFetch('/chat/conversations'),
  createConversation: (title) =>
    apiFetch('/chat/conversations', {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),
  getMessages: (conversationId) =>
    apiFetch(`/chat/conversations/${conversationId}/messages`),
  submitFeedback: (messageId, rating, comment) =>
    apiFetch('/chat/feedback', {
      method: 'POST',
      body: JSON.stringify({ messageId, rating, comment }),
    }),

  adminFeedback: () => apiFetch('/admin/feedback'),
  adminMetrics: () => apiFetch('/admin/metrics'),
  adminEvalSummary: () => apiFetch('/admin/eval-summary'),
};

export async function askQuestionStream({
  conversationId,
  question,
  asOnDate,
  language,
  onMeta,
  onToken,
  onDone,
  onError,
}) {
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}/chat/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ conversationId, question, asOnDate, language }),
  });

  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Stream failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() || '';

    for (const block of blocks) {
      const lines = block.split('\n');
      let eventType = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      const payload = JSON.parse(dataStr);
      if (eventType === 'meta' && onMeta) onMeta(payload);
      if (eventType === 'token' && onToken) onToken(payload.delta);
      if (eventType === 'done' && onDone) onDone(payload);
      if (eventType === 'error' && onError) onError(new Error(payload.error));
    }
  }
}
