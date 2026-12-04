import React, { useState } from 'react';
import { LogIn, UserCheck } from 'lucide-react';

export default function LoginBar({ user, demoUsers, onLogin, onLogout }) {
  const [email, setEmail] = useState('eng.pkg1@rodic.in');
  const [password, setPassword] = useState('password123');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await onLogin(email, password);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickSwitch = async (demoEmail) => {
    setError('');
    setLoading(true);
    try {
      await onLogin(demoEmail, 'password123');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F0E8] p-4">
        <div className="w-full max-w-md bg-[#FCFBF8] border border-[#DDD6C8] rounded-xl p-6 shadow-sm space-y-5">
          <div>
            <h1 className="text-lg font-semibold text-[#22201D]">
              Rodic Project Document Assistant
            </h1>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-[#4F4A42] mb-1">
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg bg-white border border-[#D4CCC0] px-3 py-2 text-sm text-[#22201D] focus:outline-none focus:border-[#8C4A27]"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F4A42] mb-1">
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg bg-white border border-[#D4CCC0] px-3 py-2 text-sm text-[#22201D] focus:outline-none focus:border-[#8C4A27]"
                required
              />
            </div>
            {error && (
              <div className="text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-2.5">
                {error}
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#8C4A27] hover:bg-[#753C1E] text-white font-medium py-2.5 text-sm transition disabled:opacity-50"
            >
              <LogIn className="w-4 h-4" />
              {loading ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          {demoUsers.length > 0 && (
            <div className="border-t border-[#E6E0D4] pt-4">
              <div className="text-xs font-medium text-[#6B655B] mb-2">
                Demo accounts (password: <code>password123</code>)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {demoUsers.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => handleQuickSwitch(u.email)}
                    className="text-left p-2.5 rounded-lg bg-[#F7F4EC] hover:bg-[#EFE9DC] border border-[#E2DACB] transition"
                  >
                    <div className="text-xs font-medium text-[#22201D] flex items-center justify-between gap-1">
                      <span className="truncate">{u.name}</span>
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-[#E7DFD0] text-[#5C4938] uppercase">
                        {u.role}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#6B655B] mt-0.5">
                      {u.email}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#F4F0E8] border border-[#DDD6C8]">
        <UserCheck className="w-3.5 h-3.5 text-[#3F624D]" />
        <div className="text-xs">
          <span className="font-medium text-[#22201D]">{user.name}</span>
          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#E8E0D1] text-[#5B4938] uppercase text-[10px]">
            {user.role}
          </span>
          {user.role === 'engineer' && (
            <span className="ml-1.5 text-[#6B655B]">
              [{(user.assigned_packages || []).join(', ')}]
            </span>
          )}
        </div>
      </div>

      {demoUsers.length > 0 && (
        <select
          value={user.email}
          onChange={(e) => handleQuickSwitch(e.target.value)}
          className="text-xs bg-white border border-[#D4CCC0] text-[#22201D] rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-[#8C4A27]"
          title="Switch user"
        >
          {demoUsers.map((u) => (
            <option key={u.id} value={u.email}>
              {u.role.toUpperCase()} ({u.email})
            </option>
          ))}
        </select>
      )}

      <button
        onClick={onLogout}
        className="text-xs px-2.5 py-1.5 rounded-lg border border-[#D4CCC0] bg-white text-[#4F4A42] hover:bg-[#EFE9DC] transition"
      >
        Sign out
      </button>
    </div>
  );
}
