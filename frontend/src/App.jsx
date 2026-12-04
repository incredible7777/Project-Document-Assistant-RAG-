import React, { useEffect, useState } from 'react';
import {
  MessageSquareText,
  FolderOpen,
  BarChart3,
  AlertTriangle,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api/client.js';
import LoginBar from './components/LoginBar.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import PdfCitationViewer from './components/PdfCitationViewer.jsx';
import DocumentsAdminPanel from './components/DocumentsAdminPanel.jsx';
import AnalyticsEvalPanel from './components/AnalyticsEvalPanel.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [demoUsers, setDemoUsers] = useState([]);
  const [health, setHealth] = useState(null);
  const [tab, setTab] = useState('chat');
  const [activeCitation, setActiveCitation] = useState(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    const init = async () => {
      try {
        const [h, d] = await Promise.all([
          api.health().catch(() => null),
          api.demoUsers().catch(() => ({ users: [] })),
        ]);
        setHealth(h);
        setDemoUsers(d.users || []);

        if (getStoredToken()) {
          const me = await api.me();
          setUser(me.user);
        }
      } catch {
        setStoredToken('');
      } finally {
        setBooting(false);
      }
    };
    init();
  }, []);

  const handleLogin = async (email, password) => {
    const data = await api.login(email, password);
    setStoredToken(data.token);
    setUser(data.user);
    setActiveCitation(null);
    if (data.user.role !== 'admin' && tab === 'admin') {
      setTab('chat');
    }
  };

  const handleLogout = () => {
    setStoredToken('');
    setUser(null);
    setActiveCitation(null);
    setTab('chat');
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F0E8] text-[#6B655B] text-sm">
        Connecting...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginBar
        user={null}
        demoUsers={demoUsers}
        onLogin={handleLogin}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <div className="h-screen flex flex-col bg-[#F4F0E8] text-[#22201D] overflow-hidden">
      <header className="px-4 py-2.5 border-b border-[#DDD6C8] bg-[#FCFBF8] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <div className="text-sm font-semibold text-[#22201D] tracking-tight">
            Rodic Document Assistant
          </div>

          <nav className="flex items-center gap-1">
            <button
              onClick={() => setTab('chat')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                tab === 'chat'
                  ? 'bg-[#8C4A27] text-white'
                  : 'text-[#4F4A42] hover:bg-[#EFE9DC]'
              }`}
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              Assistant
            </button>
            <button
              onClick={() => setTab('documents')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                tab === 'documents'
                  ? 'bg-[#8C4A27] text-white'
                  : 'text-[#4F4A42] hover:bg-[#EFE9DC]'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Documents
            </button>
            {user.role === 'admin' && (
              <button
                onClick={() => setTab('admin')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                  tab === 'admin'
                    ? 'bg-[#8C4A27] text-white'
                    : 'text-[#4F4A42] hover:bg-[#EFE9DC]'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Telemetry & Eval
              </button>
            )}
          </nav>
        </div>

        <LoginBar
          user={user}
          demoUsers={demoUsers}
          onLogin={handleLogin}
          onLogout={handleLogout}
        />
      </header>

      {health && !health.geminiConfigured && (
        <div className="px-4 py-1.5 bg-[#FEF7E6] border-b border-[#EAD9B0] text-xs text-[#7C4A15] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            <code>GEMINI_API_KEY</code> is not set in <code>.env</code>. Document indexing works, and LLM answers require a Gemini key.
          </span>
        </div>
      )}

      <main className="flex-1 flex overflow-hidden">
        <div className="flex-1 min-w-0 h-full overflow-hidden">
          {tab === 'chat' && (
            <ChatPanel
              user={user}
              onOpenCitation={(c) => setActiveCitation(c)}
            />
          )}
          {tab === 'documents' && (
            <DocumentsAdminPanel
              user={user}
              onViewDoc={(c) => setActiveCitation(c)}
            />
          )}
          {tab === 'admin' && user.role === 'admin' && <AnalyticsEvalPanel />}
        </div>

        {activeCitation && (
          <div className="w-full md:w-[46%] lg:w-[44%] h-full shrink-0">
            <PdfCitationViewer
              citation={activeCitation}
              onClose={() => setActiveCitation(null)}
            />
          </div>
        )}
      </main>
    </div>
  );
}
