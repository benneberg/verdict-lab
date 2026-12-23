import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { calculateLeaderboardStats, ModelStats } from '../services/metricsService';
import { Trophy, Activity, Zap, TrendingUp, Loader2, ArrowRight } from 'lucide-react';
import { cn } from '../lib/utils';

export function Leaderboard() {
  const [stats, setStats] = useState<ModelStats[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadStats() {
      try {
        const data = await calculateLeaderboardStats();
        setStats(data);
      } catch (err) {
        console.error('Failed to load leaderboard:', err);
      } finally {
        setLoading(false);
      }
    }
    loadStats();
  }, []);

  if (loading) {
    return (
      <div className="h-[60vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
        <p className="text-xs font-mono text-slate-500">Aggregating benchmark metrics...</p>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-20">
      <header>
        <div className="flex items-center gap-3 mb-1.5">
          <Trophy className="text-amber-500" size={24} />
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">Model Benchmarks</h2>
        </div>
        <p className="text-sm text-slate-500 max-w-2xl leading-relaxed">
          Aggregated evaluation statistics from your recorded experiments and active API gateway sessions.
        </p>
      </header>

      {/* Top Performers Grid */}
      {stats.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {stats.slice(0, 3).map((s, i) => (
            <div
              key={s.modelName}
              className={cn(
                'rounded-xl p-6 border',
                i === 0 ? 'bg-slate-900 text-white border-slate-800' : 'bg-white border-slate-200 text-slate-900'
              )}
            >
              <div className="flex justify-between items-center mb-4">
                <span
                  className={cn(
                    'text-xs font-mono font-bold tabular-metrics',
                    i === 0 ? 'text-indigo-400' : 'text-slate-500'
                  )}
                >
                  Rank #{i + 1}
                </span>
                <Activity size={16} className={i === 0 ? 'text-indigo-400' : 'text-slate-400'} />
              </div>

              <h3 className="text-base font-bold mb-1 truncate font-mono">{s.modelName}</h3>
              <p className={cn('text-xs mb-5 tabular-metrics', i === 0 ? 'text-slate-400' : 'text-slate-500')}>
                {s.totalEvaluations} evaluated runs
              </p>

              <div className="grid grid-cols-2 gap-4 tabular-metrics">
                <div>
                  <div className={cn('text-xs mb-0.5', i === 0 ? 'text-slate-400' : 'text-slate-500')}>Decisive Rate</div>
                  <div className={cn('text-xl font-bold', i === 0 ? 'text-indigo-400' : 'text-indigo-600')}>
                    {s.winRate.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className={cn('text-xs mb-0.5', i === 0 ? 'text-slate-400' : 'text-slate-500')}>Avg Confidence</div>
                  <div className="text-xl font-bold">{s.averageConfidence.toFixed(2)}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Full Rankings Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex justify-between items-center">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-2">
            <TrendingUp size={14} /> Judge Model Rankings
          </h4>
          <span className="text-xs text-slate-500 font-medium tabular-metrics">
            {stats.length} {stats.length === 1 ? 'model' : 'models'} tracked
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left tabular-metrics">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/50">
                <th className="px-6 py-3 text-xs font-semibold text-slate-500">Model</th>
                <th className="px-6 py-3 text-xs font-semibold text-slate-500 text-right">Runs</th>
                <th className="px-6 py-3 text-xs font-semibold text-slate-500 text-right">Decisive Rate</th>
                <th className="px-6 py-3 text-xs font-semibold text-slate-500 text-right">Avg Confidence</th>
                <th className="px-6 py-3 text-xs font-semibold text-slate-500 text-right">Ties / Peak</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stats.map((s, i) => (
                <tr key={s.modelName} className="hover:bg-slate-50 transition-colors">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <span className="w-5 text-xs font-mono text-slate-400">{(i + 1).toString().padStart(2, '0')}</span>
                      <span className="font-mono font-semibold text-slate-900 text-sm">{s.modelName}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <span className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-700">
                      <Zap size={12} className="text-amber-500" />
                      {s.totalEvaluations}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <span className="text-xs font-mono font-bold text-indigo-600">{s.winRate.toFixed(1)}%</span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <span className="text-xs font-mono text-slate-700">{s.averageConfidence.toFixed(3)}</span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="text-xs font-mono text-slate-600">
                      {s.ties} ties · peak {s.peakConfidence.toFixed(2)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {stats.length === 0 && (
            <div className="py-16 text-center space-y-3 px-4">
              <Trophy className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">No benchmark evaluations recorded yet</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Run pairwise evaluations in the Arena to populate judge confidence and decisive rate metrics.
              </p>
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
              >
                Open Arena <ArrowRight size={14} />
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
