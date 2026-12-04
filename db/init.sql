CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Users & Package Access Control
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'engineer', 'head_office')),
  assigned_packages TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Documents metadata & amendment relationships
CREATE TABLE IF NOT EXISTS documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_code TEXT NOT NULL,
  title TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK (
    doc_type IN (
      'contract_conditions',
      'technical_spec',
      'quality_manual',
      'circular',
      'minutes',
      'field_order',
      'other'
    )
  ),
  authority_rank INTEGER NOT NULL DEFAULT 2,
  issue_date DATE NOT NULL,
  effective_date DATE NOT NULL,
  package_scope TEXT NOT NULL DEFAULT 'all', -- 'all' or specific package e.g. 'PKG-1'
  amends_doc_code TEXT NULL,
  amends_clause TEXT NULL,
  filename TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  replaced_by UUID NULL REFERENCES documents(id),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'ready', 'failed', 'replaced')),
  status_reason TEXT NULL,
  page_count INTEGER NOT NULL DEFAULT 0,
  ocr_pages INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  embedding_status TEXT NOT NULL DEFAULT 'pending' CHECK (embedding_status IN ('pending', 'ready', 'skipped')),
  uploaded_by UUID NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_active_status ON documents (is_active, status);
CREATE INDEX IF NOT EXISTS idx_documents_package_effective ON documents (package_scope, effective_date);
CREATE INDEX IF NOT EXISTS idx_documents_doc_code ON documents (doc_code);
CREATE INDEX IF NOT EXISTS idx_documents_amends ON documents (amends_doc_code, amends_clause);

-- Document chunks with page numbers, clause refs, table JSON, full-text tsvector, and pgvector embedding
CREATE TABLE IF NOT EXISTS document_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  page_number INTEGER NOT NULL,
  chunk_type TEXT NOT NULL DEFAULT 'prose' CHECK (chunk_type IN ('prose', 'clause', 'table', 'ocr')),
  clause_ref TEXT NULL,
  section_title TEXT NULL,
  content TEXT NOT NULL,
  table_json JSONB NULL,
  ocr_used BOOLEAN NOT NULL DEFAULT FALSE,
  embedding vector(768) NULL,
  tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(clause_ref, '') || ' ' || coalesce(section_title, '') || ' ' || content)
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chunks_document_id ON document_chunks (document_id);
CREATE INDEX IF NOT EXISTS idx_chunks_clause_ref ON document_chunks (clause_ref);
CREATE INDEX IF NOT EXISTS idx_chunks_tsv ON document_chunks USING GIN (tsv);
CREATE INDEX IF NOT EXISTS idx_chunks_embedding ON document_chunks USING hnsw (embedding vector_cosine_ops);

-- Conversations & Messages (with citations, latency, cost, and feedback)
CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New Conversation',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  as_on_date DATE NULL,
  citations JSONB NOT NULL DEFAULT '[]'::JSONB,
  closest_passages JSONB NOT NULL DEFAULT '[]'::JSONB,
  amendments_applied JSONB NOT NULL DEFAULT '[]'::JSONB,
  conflicts_detected JSONB NOT NULL DEFAULT '[]'::JSONB,
  not_found BOOLEAN NOT NULL DEFAULT FALSE,
  language TEXT NOT NULL DEFAULT 'en',
  latency_ms INTEGER NULL,
  prompt_tokens INTEGER NULL,
  completion_tokens INTEGER NULL,
  estimated_cost_usd NUMERIC(10, 6) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS answer_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating TEXT NOT NULL CHECK (rating IN ('up', 'down')),
  comment TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (message_id, user_id)
);
