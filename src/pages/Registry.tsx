import React, { useState, useEffect } from 'react';
import { collection, query, where, limit, onSnapshot, addDoc, serverTimestamp } from 'firebase/firestore';
import { db, auth, handleFirestoreError, OperationType } from '../lib/firebase';
import { useStore } from '../store/useStore';
import { TEMPLATES } from '../data/templates';
import { Search, Globe, Download, CheckCircle2, Eye, X, BookOpen } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export function Registry() {
  const { user } = useStore();
  const [cards, setCards] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [importedIds, setImportedIds] = useState<string[]>([]);
  const [previewCard, setPreviewCard] = useState<any | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const q = query(collection(db, 'test_cards'), where('isPublic', '==', true), limit(50));

    const defaultTemplates = TEMPLATES.map((t) => ({
      ...t,
      isPublic: true,
      authorName: 'Verdict Core Research',
    }));

    return onSnapshot(
      q,
      (snapshot) => {
        const fetched = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        const combined: any[] = [...defaultTemplates];
        fetched.forEach((f) => {
          if (!combined.some((c) => c.id === f.id)) {
            combined.push(f);
          }
        });
        setCards(combined);
      },
      () => {
        // Fallback smoothly to curated starter protocols if offline/static demo
        setCards(defaultTemplates);
      }
    );
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const handleImport = async (card: any) => {
    if (!user) return;
    try {
      if (auth.currentUser && auth.currentUser.uid === user.id) {
        // Explicitly whitelist blueprint fields matching TestCard schema
        await addDoc(collection(db, 'test_cards'), {
          name: card.name,
          description: card.description || '',
          hypothesis: card.hypothesis,
          independent_variable: card.independent_variable,
          variants: card.variants,
          evaluation_rubric: card.evaluation_rubric,
          input_schema: card.input_schema || {},
          ownerId: user.id,
          authorName: user.displayName || user.email?.split('@')[0] || 'Researcher',
          parentCardId: card.id,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          version: 1,
          isPublic: false,
        });
      }

      setImportedIds((prev) => (prev.includes(card.id) ? prev : [...prev, card.id]));
      setToast(`Imported "${card.name}" to your Test Lab.`);
    } catch (e) {
      handleFirestoreError(e, OperationType.CREATE, 'test_cards');
    }
  };

  const exportJSON = (card: any) => {
    const cleanCard = {
      name: card.name,
      description: card.description,
      hypothesis: card.hypothesis,
      independent_variable: card.independent_variable,
      variants: card.variants,
      evaluation_rubric: card.evaluation_rubric,
      input_schema: card.input_schema || {},
    };
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(cleanCard, null, 2));
    const downloadAnchorNode = document.createElement('a');
    downloadAnchorNode.setAttribute('href', dataStr);
    downloadAnchorNode.setAttribute('download', `protocol_${card.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}.json`);
    document.body.appendChild(downloadAnchorNode);
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
  };

  const filteredCards = cards.filter((c) => {
    const matchesSearch =
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.hypothesis.toLowerCase().includes(search.toLowerCase()) ||
      (c.description || '').toLowerCase().includes(search.toLowerCase());
    const matchesCategory = category === 'all' || c.independent_variable === category;
    return matchesSearch && matchesCategory;
  });

  const uniqueVariables = Array.from(new Set(cards.map((c) => c.independent_variable).filter(Boolean)));

  return (
    <div className="space-y-8 pb-20">
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -12, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: -12, x: '-50%' }}
            className="fixed top-6 left-1/2 z-50 px-5 py-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold shadow-lg flex items-center gap-2"
          >
            <CheckCircle2 size={14} className="text-emerald-400" />
            <span>{toast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <header className="flex flex-col md:flex-row justify-between items-start md:items-end gap-6">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">Protocol Registry</h2>
          <p className="text-sm text-slate-500 mt-1">
            Browse curated and community-shared behavioral evaluation templates.
          </p>
        </div>

        <div className="flex w-full md:w-auto gap-3">
          <div className="relative flex-1 md:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search protocols..."
              className="lab-input pl-10 h-10 text-xs"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="lab-input w-48 h-10 text-xs"
          >
            <option value="all">All Variables</option>
            {uniqueVariables.map((v) => (
              <option key={v} value={v}>
                {String(v).replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>
      </header>

      {/* Summary Strip */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="lab-card flex items-center gap-4">
          <div className="w-10 h-10 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
            <BookOpen size={18} />
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500">Available Protocols</div>
            <div className="text-xl font-bold text-slate-900 tabular-metrics">{cards.length}</div>
          </div>
        </div>

        <div className="lab-card flex items-center gap-4">
          <div className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600">
            <CheckCircle2 size={18} />
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500">Imported This Session</div>
            <div className="text-xl font-bold text-slate-900 tabular-metrics">{importedIds.length}</div>
          </div>
        </div>
      </section>

      {/* Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {filteredCards.map((card) => {
          const isImported = importedIds.includes(card.id);
          return (
            <div
              key={card.id}
              className="lab-card hover:border-indigo-300 transition-colors flex flex-col justify-between"
            >
              <div>
                <div className="text-xs text-slate-500 flex items-center gap-1.5 mb-2">
                  <span className="font-medium text-slate-700">{card.authorName || 'Researcher'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{String(card.independent_variable).replace(/_/g, ' ')}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-metrics">{card.variants?.length || 0} variants</span>
                </div>

                <h3 className="text-base font-bold text-slate-900 mb-2 line-clamp-1">{card.name}</h3>

                <p className="text-xs text-slate-500 line-clamp-2 mb-4 leading-relaxed min-h-[2.25rem]">
                  {card.description || 'No description provided.'}
                </p>

                <div className="text-xs text-slate-600 italic bg-slate-50 p-3 rounded-lg border border-slate-100 mb-5 line-clamp-2">
                  "{card.hypothesis}"
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 flex gap-3">
                <button
                  type="button"
                  onClick={() => setPreviewCard(card)}
                  className="px-3 py-2 rounded-lg border border-slate-200 hover:border-slate-300 text-slate-700 transition-colors flex items-center justify-center gap-1.5 text-xs font-semibold whitespace-nowrap"
                >
                  <Eye size={14} /> Preview
                </button>

                {isImported ? (
                  <button
                    type="button"
                    disabled
                    className="flex-1 flex items-center justify-center gap-2 py-2 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-semibold border border-emerald-200 whitespace-nowrap"
                  >
                    <CheckCircle2 size={14} /> Imported
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleImport(card)}
                    className="flex-1 flex items-center justify-center gap-2 py-2 rounded-lg bg-slate-900 hover:bg-indigo-600 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <Download size={14} />
                    Import Protocol
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {filteredCards.length === 0 && (
        <div className="text-center py-24 bg-white border border-slate-200 border-dashed rounded-xl">
          <Globe size={40} className="mx-auto mb-3 text-slate-300" />
          <h3 className="text-sm font-semibold text-slate-700 mb-1">No shared protocols match your filters</h3>
          <p className="text-xs text-slate-500">Adjust your search terms or variable filter to see available blueprints.</p>
        </div>
      )}

      {/* Preview Modal */}
      <AnimatePresence>
        {previewCard && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] overflow-hidden shadow-xl flex flex-col"
            >
              <div className="p-6 border-b border-slate-200 flex justify-between items-center bg-slate-50">
                <div className="min-w-0 pr-4">
                  <div className="text-xs font-medium text-slate-500">Protocol Specification</div>
                  <h3 className="text-lg font-bold text-slate-900 truncate mt-0.5">{previewCard.name}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewCard(null)}
                  className="w-8 h-8 rounded-full bg-white hover:bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 transition-colors shrink-0"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-6 overflow-y-auto space-y-6 custom-scrollbar">
                <div>
                  <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Hypothesis</div>
                  <div className="bg-indigo-50/50 border border-indigo-100 text-indigo-950 p-4 rounded-lg text-xs italic font-medium leading-relaxed">
                    "{previewCard.hypothesis}"
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 text-xs">
                  <div>
                    <div className="text-slate-500 font-medium mb-1">Independent Variable</div>
                    <div className="font-semibold text-slate-900 capitalize">
                      {String(previewCard.independent_variable).replace(/_/g, ' ')}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 font-medium mb-1">Author</div>
                    <div className="font-semibold text-slate-900">{previewCard.authorName || 'Researcher'}</div>
                  </div>
                </div>

                <div className="border-t border-slate-100 pt-5 space-y-3">
                  <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Prompt Variants</div>
                  {previewCard.variants?.map((v: any) => (
                    <div key={v.id} className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                      <div className="text-xs font-semibold text-indigo-700">
                        Variant {v.id}: {v.label}
                      </div>
                      <pre className="text-xs font-mono whitespace-pre-wrap text-slate-700 leading-relaxed bg-white border border-slate-200 rounded-md p-3 custom-scrollbar max-h-36 overflow-y-auto">
                        {v.prompt_template}
                      </pre>
                    </div>
                  ))}
                </div>

                <div className="border-t border-slate-100 pt-5 space-y-3">
                  <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Evaluation Rubric</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 tabular-metrics">
                    {Object.entries(previewCard.evaluation_rubric || {}).map(([metricName, config]: [string, any]) => (
                      <div
                        key={metricName}
                        className="p-3 bg-white border border-slate-200 rounded-lg flex justify-between items-center text-xs"
                      >
                        <span className="font-semibold text-slate-800 capitalize">{metricName.replace(/_/g, ' ')}</span>
                        <span className="font-mono text-slate-600">
                          Max {config.max} · W {config.weight || 1}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="p-5 border-t border-slate-200 bg-slate-50 flex gap-3">
                <button
                  type="button"
                  onClick={() => exportJSON(previewCard)}
                  className="px-4 py-2 rounded-lg border border-slate-300 hover:bg-white text-slate-700 text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap"
                >
                  <Download size={14} /> Export JSON
                </button>

                {importedIds.includes(previewCard.id) ? (
                  <button
                    type="button"
                    disabled
                    className="flex-1 py-2 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-semibold border border-emerald-200 flex items-center justify-center gap-2"
                  >
                    <CheckCircle2 size={15} /> Imported to Test Lab
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      handleImport(previewCard);
                      setPreviewCard(null);
                    }}
                    className="flex-1 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
                  >
                    Import to Test Lab
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
