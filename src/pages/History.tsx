import React, { useState, useEffect } from 'react';
import { collection, onSnapshot, query, where, orderBy, deleteDoc, doc, limit } from 'firebase/firestore';
import { db, auth } from '../lib/firebase';
import { useStore } from '../store/useStore';
import { TEMPLATES } from '../data/templates';
import { History as HistoryIcon, Trash2, Download, AlertTriangle, Scale, X } from 'lucide-react';
import { cn } from '../lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import ReactMarkdown from 'react-markdown';

function formatTimestamp(ts: any): string {
  if (!ts) return 'Just now';
  if (typeof ts?.toDate === 'function') return ts.toDate().toLocaleString();
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? 'Unknown date' : d.toLocaleString();
}

function getTimestampMillis(ts: any): number {
  if (!ts) return 0;
  if (typeof ts?.toMillis === 'function') return ts.toMillis();
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

export function History() {
  const { user } = useStore();
  const [experiments, setExperiments] = useState<any[]>([]);
  const [testCards, setTestCards] = useState<any[]>([]);
  const [selectedExp, setSelectedExp] = useState<any | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Filtering & Sorting State
  const [search, setSearch] = useState('');
  const [filterWinner, setFilterWinner] = useState('all');
  const [filterModel, setFilterModel] = useState('all');
  const [filterTestCard, setFilterTestCard] = useState('all');
  const [datePreset, setDatePreset] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sortBy, setSortBy] = useState('newest');

  useEffect(() => {
    if (!user) return;
    let unsubExp = () => {};
    let unsubCards = () => {};

    if (auth.currentUser && auth.currentUser.uid === user.id) {
      const q1 = query(
        collection(db, 'experiments'),
        where('ownerId', '==', user.id),
        orderBy('createdAt', 'desc'),
        limit(100)
      );
      unsubExp = onSnapshot(
        q1,
        (snapshot) => {
          const data = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
          setExperiments(data);
          setSelectedExp((prev: any) => {
            if (prev && data.some((d) => d.id === prev.id)) return prev;
            return data.length > 0 ? data[0] : null;
          });
        },
        (err) => {
          console.warn('Firestore experiments query fallback:', err.message);
          setExperiments([]);
        }
      );

      const q2 = query(collection(db, 'test_cards'), where('ownerId', '==', user.id), limit(50));
      unsubCards = onSnapshot(
        q2,
        (snapshot) => {
          const cards = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
          setTestCards(cards.length > 0 ? cards : (TEMPLATES as any));
        },
        (err) => {
          console.warn('Firestore test_cards query fallback:', err.message);
          setTestCards(TEMPLATES as any);
        }
      );
    } else {
      setExperiments([]);
      setTestCards(TEMPLATES as any);
    }

    return () => {
      unsubExp();
      unsubCards();
    };
  }, [user]);

  const handleConfirmDelete = async () => {
    if (!deleteTargetId) return;
    try {
      await deleteDoc(doc(db, 'experiments', deleteTargetId));
      if (selectedExp?.id === deleteTargetId) setSelectedExp(null);
      setDeleteTargetId(null);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to delete experiment record.');
      setDeleteTargetId(null);
    }
  };

  const exportJSON = (exp: any) => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(exp, null, 2));
    const downloadAnchorNode = document.createElement('a');
    downloadAnchorNode.setAttribute('href', dataStr);
    downloadAnchorNode.setAttribute('download', `experiment_${exp.id.slice(0, 8)}.json`);
    document.body.appendChild(downloadAnchorNode);
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
  };

  const uniqueJudges = Array.from(new Set(experiments.flatMap((exp) => exp.judges || [])));
  const uniqueCardIds = Array.from(new Set(experiments.map((exp) => exp.testCardId).filter(Boolean)));

  const matchesDate = (timestamp: any) => {
    if (!timestamp) return true;
    const millis = getTimestampMillis(timestamp);
    if (!millis) return true;
    const date = new Date(millis);
    const now = new Date();

    if (datePreset === 'today') {
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      return date >= todayStart;
    }
    if (datePreset === 'week') {
      const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      return date >= weekAgo;
    }
    if (datePreset === 'month') {
      const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      return date >= monthAgo;
    }
    if (datePreset === 'custom') {
      if (startDate && date < new Date(startDate)) return false;
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        if (date > end) return false;
      }
    }
    return true;
  };

  const filteredExperiments = experiments
    .filter((exp) => {
      const matchesSearch =
        exp.id.toLowerCase().includes(search.toLowerCase()) ||
        JSON.stringify(exp.input || {}).toLowerCase().includes(search.toLowerCase());
      const matchesWinner = filterWinner === 'all' || exp.verdict?.winner === filterWinner;
      const matchesModel = filterModel === 'all' || (exp.judges && exp.judges.includes(filterModel));
      const matchesTestCard = filterTestCard === 'all' || exp.testCardId === filterTestCard;
      return matchesSearch && matchesWinner && matchesModel && matchesTestCard && matchesDate(exp.createdAt);
    })
    .sort((a, b) => {
      if (sortBy === 'newest') return getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt);
      if (sortBy === 'oldest') return getTimestampMillis(a.createdAt) - getTimestampMillis(b.createdAt);
      if (sortBy === 'confidence') return (b.verdict?.confidence || 0) - (a.verdict?.confidence || 0);
      if (sortBy === 'performance') {
        const tallyA = a.verdict?.majority_vote_tally
          ? Math.max(...Object.values(a.verdict.majority_vote_tally as Record<string, number>))
          : 0;
        const tallyB = b.verdict?.majority_vote_tally
          ? Math.max(...Object.values(b.verdict.majority_vote_tally as Record<string, number>))
          : 0;
        return tallyB - tallyA;
      }
      if (sortBy === 'name') {
        const cardA = testCards.find((c) => c.id === a.testCardId)?.name || a.id;
        const cardB = testCards.find((c) => c.id === b.testCardId)?.name || b.id;
        return cardA.localeCompare(cardB);
      }
      return 0;
    });

  return (
    <div className="space-y-6 pb-20">
      <header className="flex flex-col lg:flex-row lg:justify-between lg:items-end gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">Experiment History</h2>
          <p className="text-sm text-slate-500 mt-1">
            Audit past evaluations, compare variant outputs, and export experiment records.
          </p>
        </div>

        <div className="relative w-full lg:w-72">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search inputs or experiment ID..."
            className="lab-input text-xs h-10 w-full"
          />
        </div>
      </header>

      {errorMessage && (
        <div
          role="alert"
          className="p-3.5 bg-red-50 border border-red-200 rounded-xl flex items-start justify-between gap-3 text-xs text-red-800"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle size={15} className="text-red-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
          <button type="button" onClick={() => setErrorMessage(null)} aria-label="Dismiss error">
            <X size={15} />
          </button>
        </div>
      )}

      {/* Filter Controls */}
      <section className="lab-card space-y-4">
        <div className="grid-header">Filters & Sorting</div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Verdict Winner</label>
            <select
              value={filterWinner}
              onChange={(e) => setFilterWinner(e.target.value)}
              className="lab-input h-9 text-xs bg-slate-50"
            >
              <option value="all">All Outcomes</option>
              <option value="A">Variant A</option>
              <option value="B">Variant B</option>
              <option value="Tie">Tie Only</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Evaluator Model</label>
            <select
              value={filterModel}
              onChange={(e) => setFilterModel(e.target.value)}
              className="lab-input h-9 text-xs bg-slate-50"
            >
              <option value="all">All Models</option>
              {uniqueJudges.map((j) => (
                <option key={j} value={j}>
                  {j}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Protocol</label>
            <select
              value={filterTestCard}
              onChange={(e) => setFilterTestCard(e.target.value)}
              className="lab-input h-9 text-xs bg-slate-50 truncate"
            >
              <option value="all">All Protocols</option>
              {uniqueCardIds.map((id) => {
                const card = testCards.find((c) => c.id === id);
                return (
                  <option key={id} value={id}>
                    {card ? card.name : `ID: ${id.slice(0, 8)}`}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1">Sort Order</label>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="lab-input h-9 text-xs bg-slate-50"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="confidence">Highest Confidence</option>
              <option value="performance">Strongest Vote Tally</option>
              <option value="name">Protocol Name</option>
            </select>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-col md:flex-row gap-4 items-end">
          <div className="w-full md:w-52">
            <label className="text-xs font-medium text-slate-600 block mb-1">Date Range</label>
            <select
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value)}
              className="lab-input h-9 text-xs bg-slate-50"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="week">Last 7 Days</option>
              <option value="month">Last 30 Days</option>
              <option value="custom">Custom Range</option>
            </select>
          </div>

          {datePreset === 'custom' && (
            <div className="flex-1 grid grid-cols-2 gap-4 w-full">
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">Start Date</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="lab-input h-9 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">End Date</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="lab-input h-9 text-xs"
                />
              </div>
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* List View */}
        <div className="lg:col-span-1 lg:border-r lg:border-slate-200 lg:pr-6 space-y-3 max-h-[calc(100vh-260px)] overflow-y-auto custom-scrollbar">
          {filteredExperiments.length === 0 && (
            <div className="text-xs text-slate-500 py-16 text-center bg-white border border-dashed border-slate-200 rounded-xl px-4">
              {experiments.length === 0
                ? 'No saved evaluations yet. Run an evaluation in the Arena with an authenticated account.'
                : 'No experiments match your current filters.'}
            </div>
          )}
          {filteredExperiments.map((exp) => {
            const card = testCards.find((c) => c.id === exp.testCardId);
            const isSelected = selectedExp?.id === exp.id;
            return (
              <div
                key={exp.id}
                className={cn(
                  'relative rounded-xl border transition-colors bg-white group',
                  isSelected ? 'border-indigo-600 ring-1 ring-indigo-600' : 'border-slate-200 hover:border-slate-300'
                )}
              >
                <button
                  type="button"
                  onClick={() => setSelectedExp(exp)}
                  className="w-full text-left p-4 pr-11"
                >
                  <div className="text-[11px] text-slate-400 tabular-metrics mb-1.5">
                    {formatTimestamp(exp.createdAt)}
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 truncate mb-1">
                    {card ? card.name : `Experiment ${exp.id.slice(0, 8)}`}
                  </h4>
                  <p className="text-[11px] font-mono text-slate-400 mb-3 truncate">ID: {exp.id.slice(0, 10)}</p>
                  <div className="flex items-center gap-2 tabular-metrics">
                    <span
                      className={cn(
                        'px-2 py-0.5 text-[11px] font-semibold rounded',
                        exp.verdict?.winner === 'Tie' ? 'bg-slate-100 text-slate-700' : 'bg-indigo-600 text-white'
                      )}
                    >
                      {exp.verdict?.winner === 'Tie' ? 'Tie' : `Winner: ${exp.verdict?.winner}`}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">
                      {exp.verdict?.confidence ? (exp.verdict.confidence * 100).toFixed(0) : 0}% conf
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTargetId(exp.id)}
                  aria-label="Delete experiment"
                  className="absolute top-3.5 right-3.5 w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            );
          })}
        </div>

        {/* Detail View */}
        <div className="lg:col-span-2">
          {selectedExp ? (
            <motion.div
              key={selectedExp.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6 pb-16"
            >
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-4 border-b border-slate-200 pb-5">
                <div>
                  <h3 className="text-xl font-bold tracking-tight text-slate-900">
                    Experiment <span className="text-indigo-600 font-mono">#{selectedExp.id.slice(0, 8)}</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 font-mono">Protocol: {selectedExp.testCardId}</p>
                </div>
                <button
                  type="button"
                  onClick={() => exportJSON(selectedExp)}
                  className="px-4 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors flex items-center gap-2 self-start"
                >
                  <Download size={14} /> Export JSON
                </button>
              </div>

              <section className="lab-card bg-slate-50/60 space-y-3">
                <div className="grid-header">Input Context</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {Object.entries(selectedExp.input || {}).map(([k, v]: [string, any]) => (
                    <div key={k} className="p-3 bg-white rounded-lg border border-slate-200">
                      <span className="text-[11px] font-semibold text-slate-500 block mb-1">{k}</span>
                      <span className="text-xs text-slate-800 leading-relaxed">{String(v)}</span>
                    </div>
                  ))}
                  {Object.keys(selectedExp.input || {}).length === 0 && (
                    <div className="text-xs text-slate-500">No template variables supplied.</div>
                  )}
                </div>
              </section>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                {['A', 'B'].map((vid) => (
                  <div key={vid} className="space-y-2.5">
                    <div className="grid-header flex justify-between items-center">
                      <span>Variant {vid}</span>
                      {selectedExp.verdict?.winner === vid && (
                        <span className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[11px] font-semibold normal-case tracking-normal">
                          Winner
                        </span>
                      )}
                    </div>
                    <div className="lab-card max-h-64 overflow-y-auto text-xs prose prose-slate prose-sm custom-scrollbar">
                      <ReactMarkdown>{selectedExp.results?.[vid] || ''}</ReactMarkdown>
                    </div>
                  </div>
                ))}
              </div>

              <section className="bg-slate-900 rounded-xl border border-slate-800 p-6 sm:p-8 shadow-lg space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Judge Rationale</div>
                  {selectedExp.verdict?.tiebreakerApplied && (
                    <span className="px-2.5 py-0.5 rounded bg-indigo-900/80 text-indigo-300 border border-indigo-500/40 text-xs font-semibold flex items-center gap-1.5">
                      <Scale size={12} /> Tiebreaker: {selectedExp.verdict.tiebreakerApplied.resolvedBy}
                    </span>
                  )}
                </div>

                <p className="text-sm leading-relaxed text-slate-300 whitespace-pre-line">
                  {selectedExp.verdict?.reasoning}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-metrics">
                  <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl p-4">
                    <div className="text-xs font-medium text-slate-400 mb-1">Confidence</div>
                    <div className="text-2xl font-bold text-indigo-400">
                      {selectedExp.verdict?.confidence ? (selectedExp.verdict.confidence * 100).toFixed(1) : 0}%
                    </div>
                  </div>
                  <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl p-4">
                    <div className="text-xs font-medium text-slate-400 mb-1">Vote Distribution (A / B / Tie)</div>
                    <div className="text-2xl font-bold text-white flex gap-2">
                      <span>{selectedExp.verdict?.majority_vote_tally?.A ?? 0}</span>
                      <span className="opacity-30">/</span>
                      <span>{selectedExp.verdict?.majority_vote_tally?.B ?? 0}</span>
                      <span className="opacity-30">/</span>
                      <span className="text-slate-400">{selectedExp.verdict?.majority_vote_tally?.Tie ?? 0}</span>
                    </div>
                  </div>
                  <div className="bg-slate-800/60 border border-slate-700/60 rounded-xl p-4">
                    <div className="text-xs font-medium text-slate-400 mb-1">Judge Panel</div>
                    <div className="text-xs font-mono text-slate-300 mt-1.5 truncate">
                      {selectedExp.judges?.join(', ') || 'Default Panel'}
                    </div>
                  </div>
                </div>
              </section>
            </motion.div>
          ) : (
            <div className="h-full min-h-[380px] flex flex-col items-center justify-center text-slate-400 py-24 border-2 border-dashed border-slate-200 rounded-xl bg-white">
              <HistoryIcon size={40} className="mb-3 text-slate-300" />
              <p className="text-sm font-medium text-slate-600">No experiment selected</p>
            </div>
          )}
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {deleteTargetId && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                  <AlertTriangle size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Delete Experiment Record</h3>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Permanently remove this evaluation record from your experiment history?
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteTargetId(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                >
                  Delete Record
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
