import React, { useState, useEffect } from 'react';
import { useStore, type TiebreakerStrategy } from '../store/useStore';
import { User, Mail, ShieldCheck, Shield, Zap, RefreshCw, Trash2, Cpu, Scale, CheckCircle2 } from 'lucide-react';
import { getCacheStats, clearEvaluationCache } from '../services/geminiService';
import { cn } from '../lib/utils';

const TIEBREAKER_OPTIONS: Array<{
  id: TiebreakerStrategy;
  title: string;
  description: string;
}> = [
  {
    id: 'keep_tie',
    title: 'Keep Tie (Strict Consensus)',
    description: 'Preserve Equilibrium outcomes whenever multi-judge votes are evenly split.',
  },
  {
    id: 'weighted_rubric',
    title: 'Weighted Rubric Delta',
    description: 'Break split votes deterministically using normalized weighted rubric scores.',
  },
  {
    id: 'escalate_pro',
    title: 'Escalate to Pro Judge',
    description: 'Invoke Gemini 3.1 Pro as a tiebreaking arbiter when primary judges deadlock.',
  },
];

export function DressingRoom() {
  const { user, mockMode, toggleMockMode, tiebreakerStrategy, setTiebreakerStrategy } = useStore();
  const [cacheStats, setCacheStats] = useState<{
    hits: number;
    misses: number;
    size: number;
    hitRatio: number;
    evictions: number;
    backend?: 'redis' | 'memory';
    redisConnected?: boolean;
  } | null>(null);
  const [isClearing, setIsClearing] = useState(false);
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);

  const loadStats = async () => {
    try {
      const stats = await getCacheStats();
      setCacheStats(stats);
    } catch (e) {
      console.warn('Could not load cache statistics:', e);
    }
  };

  useEffect(() => {
    loadStats();
  }, []);

  const handleClearCache = async () => {
    setIsClearing(true);
    try {
      const res = await clearEvaluationCache();
      if (res?.stats) {
        setCacheStats(res.stats);
      } else {
        await loadStats();
      }
      setCacheMessage('Evaluation cache flushed successfully.');
      setTimeout(() => setCacheMessage(null), 3000);
    } catch {
      setCacheMessage('Unable to clear cache right now.');
    } finally {
      setIsClearing(false);
    }
  };

  if (!user) return null;

  return (
    <div className="space-y-8 pb-16">
      <header>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">Settings & Preferences</h2>
        <p className="text-sm text-slate-500 mt-1">
          Configure researcher profile details, tiebreaker resolution rules, offline mode, and evaluation cache behavior.
        </p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Left Column: Identity + Mock Mode + Tiebreaker */}
        <div className="space-y-6">
          <section className="lab-card space-y-6">
            <div className="grid-header">Researcher Identity</div>

            <div className="flex items-center gap-5">
              <div className="w-16 h-16 rounded-xl border border-slate-200 overflow-hidden flex items-center justify-center bg-slate-50 shrink-0">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Researcher avatar'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <User size={28} className="text-slate-400" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-xs text-slate-500 font-medium">
                  {user.isGuest ? 'Guest Session' : 'Authenticated Researcher'}
                </div>
                <div className="text-lg font-bold text-slate-900 truncate">{user.displayName}</div>
                <div className="text-xs font-mono text-slate-500 truncate">{user.email}</div>
              </div>
            </div>

            <div className="space-y-3 pt-4 border-t border-slate-100">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-slate-500 font-medium">
                  <Mail size={14} className="text-slate-400" />
                  Primary Email
                </span>
                <span className="font-mono text-slate-700">{user.email}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-slate-500 font-medium">
                  <ShieldCheck size={14} className="text-slate-400" />
                  Session ID
                </span>
                <span className="font-mono text-slate-700">
                  {user.id.length > 18 ? `${user.id.slice(0, 18)}...` : user.id}
                </span>
              </div>
            </div>
          </section>

          <section className="lab-card space-y-4">
            <div className="grid-header flex items-center gap-2">
              <Scale size={13} className="text-indigo-600" />
              <span>Tiebreaker Resolution Strategy</span>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Choose how the JDay consensus engine handles ties when pairwise judge voting is deadlocked.
            </p>
            <div className="space-y-2.5">
              {TIEBREAKER_OPTIONS.map((opt) => {
                const active = tiebreakerStrategy === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTiebreakerStrategy(opt.id)}
                    className={cn(
                      'w-full text-left p-3.5 rounded-lg border transition-colors flex items-start justify-between gap-3',
                      active
                        ? 'border-indigo-600 bg-indigo-50/50 text-slate-900'
                        : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                    )}
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{opt.title}</div>
                      <div className="text-xs text-slate-500 mt-0.5 leading-relaxed">{opt.description}</div>
                    </div>
                    {active && <CheckCircle2 size={16} className="text-indigo-600 shrink-0 mt-0.5" />}
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Right Column: Offline Mode + Cache + Gateway Status */}
        <div className="space-y-6">
          <section className="lab-card space-y-4">
            <div className="grid-header">Offline Simulation Mode</div>
            <div
              className={cn(
                'p-4 rounded-lg border flex items-center justify-between gap-4 transition-colors',
                mockMode ? 'border-amber-300 bg-amber-50/60' : 'border-slate-200 bg-slate-50'
              )}
            >
              <div className="flex items-start gap-3">
                <Cpu size={18} className={mockMode ? 'text-amber-600 mt-0.5' : 'text-slate-500 mt-0.5'} />
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    {mockMode ? 'Offline Mock Mode Enabled' : 'Live Gemini API Mode'}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    Runs deterministic multi-judge evaluations locally without consuming Gemini API quota.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={toggleMockMode}
                className={cn(
                  'px-4 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0',
                  mockMode
                    ? 'bg-amber-600 text-white border-amber-700 hover:bg-amber-700'
                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                )}
              >
                {mockMode ? 'Switch to Live' : 'Enable Mock'}
              </button>
            </div>
          </section>

          <section className="lab-card space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <div className="flex items-center gap-2 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <Zap size={14} className="text-amber-500" />
                Evaluation Cache Telemetry
              </div>
              <button
                type="button"
                onClick={loadStats}
                title="Refresh cache telemetry"
                className="p-1.5 hover:bg-slate-100 text-slate-500 hover:text-slate-900 rounded-md transition-colors"
              >
                <RefreshCw size={13} />
              </button>
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              Deduplicates identical (Variant A, Variant B, Rubric, Models, Tiebreaker) payloads. Automatically uses Redis when{' '}
              <code className="font-mono text-slate-700">REDIS_URL</code> is configured, falling back to an in-memory LRU store.
            </p>

            {cacheStats && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 font-mono tabular-metrics">
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 uppercase">Backend</div>
                  <div className="text-sm font-bold text-slate-900 mt-0.5">
                    {cacheStats.backend === 'redis' ? 'Redis' : 'Memory'}
                  </div>
                </div>
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 uppercase">Cache Hits</div>
                  <div className="text-sm font-bold text-emerald-700 mt-0.5">{cacheStats.hits}</div>
                </div>
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 uppercase">Entries</div>
                  <div className="text-sm font-bold text-slate-900 mt-0.5">{cacheStats.size}</div>
                </div>
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <div className="text-[10px] text-slate-500 uppercase">Hit Ratio</div>
                  <div className="text-sm font-bold text-slate-900 mt-0.5">
                    {((cacheStats.hitRatio || 0) * 100).toFixed(1)}%
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-slate-500 font-medium">
                {cacheStats?.backend === 'redis'
                  ? 'Distributed Redis Store · 1h TTL'
                  : 'In-Memory LRU Store · 1h TTL'}
              </span>
              <button
                type="button"
                onClick={handleClearCache}
                disabled={isClearing}
                className="px-3 py-1.5 text-xs font-semibold text-red-600 border border-red-200 rounded-lg hover:bg-red-50 flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Trash2 size={13} />
                {isClearing ? 'Clearing...' : 'Flush Cache'}
              </button>
            </div>
            {cacheMessage && (
              <div className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {cacheMessage}
              </div>
            )}
          </section>

          <section className="lab-card space-y-3">
            <div className="grid-header">Model Gateway</div>
            <div className="flex items-center justify-between p-3.5 rounded-lg border border-slate-200 bg-slate-50">
              <div className="flex items-center gap-3">
                <Shield size={18} className="text-indigo-600" />
                <div>
                  <div className="text-xs font-semibold text-slate-900">Google GenAI Server Proxy</div>
                  <div className="text-xs text-slate-500">Credentials isolated server-side via environment secrets</div>
                </div>
              </div>
              <span className="text-xs font-semibold text-emerald-700 whitespace-nowrap">Active</span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
