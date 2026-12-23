import React, { useState, useEffect } from 'react';
import {
  collection,
  addDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  deleteDoc,
  doc,
  serverTimestamp,
  updateDoc,
  limit,
} from 'firebase/firestore';
import { db, auth } from '../lib/firebase';
import { useStore } from '../store/useStore';
import {
  Plus,
  Trash2,
  Save,
  X,
  Quote,
  Share2,
  History,
  ChevronRight,
  GripVertical,
  Library,
  Edit3,
  Code,
  AlertTriangle,
  Copy,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { motion, AnimatePresence, Reorder } from 'motion/react';
import { TEMPLATES, TestCardTemplate } from '../data/templates';
import { PromptEditor } from '../components/PromptEditor';

interface RubricMetric {
  id: string;
  name: string;
  max: number;
  weight: number;
}

function DiffLines({ legacy, current }: { legacy: string; current: string }) {
  const legacyLines = (legacy || '').split('\n');
  const currentLines = (current || '').split('\n');

  const diffs: Array<{ type: 'unchanged' | 'added' | 'removed'; text: string; lineNum: number }> = [];
  let i = 0;
  let j = 0;

  while (i < legacyLines.length || j < currentLines.length) {
    const lLine = legacyLines[i];
    const cLine = currentLines[j];

    if (lLine === cLine) {
      diffs.push({ type: 'unchanged', text: lLine, lineNum: i + 1 });
      i++;
      j++;
    } else if (lLine !== undefined && (cLine === undefined || !currentLines.slice(j).includes(lLine))) {
      diffs.push({ type: 'removed', text: lLine, lineNum: i + 1 });
      i++;
    } else if (cLine !== undefined && (lLine === undefined || !legacyLines.slice(i).includes(cLine))) {
      diffs.push({ type: 'added', text: cLine, lineNum: j + 1 });
      j++;
    } else {
      diffs.push({ type: 'removed', text: lLine, lineNum: i + 1 });
      diffs.push({ type: 'added', text: cLine, lineNum: j + 1 });
      i++;
      j++;
    }
  }

  return (
    <div className="font-mono text-xs leading-relaxed border border-slate-800 rounded-xl overflow-hidden bg-slate-950 text-slate-100 w-full tabular-metrics">
      <div className="bg-slate-900 border-b border-slate-800 px-4 py-2 text-[11px] font-semibold uppercase text-slate-400 tracking-wider">
        Line-by-Line Prompt Diff
      </div>
      <div className="p-4 max-h-[350px] overflow-y-auto custom-scrollbar space-y-0.5">
        {diffs.map((d, idx) => (
          <div
            key={idx}
            className={cn(
              'flex gap-3 px-2 py-0.5 rounded font-mono',
              d.type === 'added'
                ? 'bg-emerald-950/80 text-emerald-300'
                : d.type === 'removed'
                ? 'bg-rose-950/80 text-rose-300 line-through'
                : 'text-slate-400 opacity-85'
            )}
          >
            <span className="w-8 select-none text-slate-500 text-right shrink-0">{d.lineNum}</span>
            <span className="select-none w-3 text-center shrink-0">
              {d.type === 'added' ? '+' : d.type === 'removed' ? '-' : ' '}
            </span>
            <span className="whitespace-pre-wrap break-all">{d.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TestLab() {
  const { user } = useStore();
  const [testCards, setTestCards] = useState<any[]>([]);
  const [isAdding, setIsAdding] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState<string | null>(null);
  const [versions, setVersions] = useState<any[]>([]);
  const [comparingWith, setComparingWith] = useState<any | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [hypothesis, setHypothesis] = useState('');
  const [independentVar, setIndependentVar] = useState('prompt');
  const [rubric, setRubric] = useState<RubricMetric[]>([
    { id: '1', name: 'clarity', max: 10, weight: 1 },
    { id: '2', name: 'accuracy', max: 10, weight: 1 },
  ]);
  const [variants, setVariants] = useState<{ id: string; label: string; prompt_template: string }[]>([
    { id: 'A', label: 'Zero Shot', prompt_template: '' },
    { id: 'B', label: 'Few Shot', prompt_template: '' },
  ]);
  const [inputVariables, setInputVariables] = useState<string[]>(['idea']);
  const [isPublic, setIsPublic] = useState(false);

  useEffect(() => {
    if (!user) return;
    let unsub = () => {};

    if (auth.currentUser && auth.currentUser.uid === user.id) {
      const q = query(
        collection(db, 'test_cards'),
        where('ownerId', '==', user.id),
        orderBy('createdAt', 'desc'),
        limit(50)
      );
      unsub = onSnapshot(
        q,
        (snapshot) => {
          const cards = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
          setTestCards(cards.length > 0 ? cards : (TEMPLATES as any));
        },
        (err) => {
          console.warn('Firestore test_cards listener fallback:', err.message);
          setTestCards(TEMPLATES as any);
        }
      );
    } else {
      setTestCards(TEMPLATES as any);
    }
    return unsub;
  }, [user]);

  useEffect(() => {
    if (!showHistory || !user) return;
    let unsub = () => {};

    if (auth.currentUser && auth.currentUser.uid === user.id) {
      const q = query(
        collection(db, 'test_card_versions'),
        where('testCardId', '==', showHistory),
        where('ownerId', '==', user.id),
        orderBy('version', 'desc'),
        limit(50)
      );
      unsub = onSnapshot(
        q,
        (snap) => {
          setVersions(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        },
        (err) => {
          console.warn('Firestore test_card_versions listener fallback:', err.message);
          setVersions([]);
        }
      );
    }
    return unsub;
  }, [showHistory, user]);

  const handleSave = async () => {
    setErrorMessage(null);
    if (!name.trim() || !hypothesis.trim()) {
      setErrorMessage('Protocol name and hypothesis are required.');
      return;
    }

    if (!auth.currentUser || auth.currentUser.uid !== user?.id) {
      setErrorMessage('Sign in with a standard or anonymous Firebase session to save custom protocols.');
      return;
    }

    const cleanRubricEntries = rubric.filter((r) => r.name.trim().length > 0);
    if (cleanRubricEntries.length === 0) {
      setErrorMessage('Add at least one named rubric metric.');
      return;
    }

    setIsSaving(true);
    try {
      const rubricObj = cleanRubricEntries.reduce(
        (acc, r) => ({
          ...acc,
          [r.name.trim()]: {
            max: Number.isFinite(r.max) && r.max > 0 ? r.max : 10,
            weight: Number.isFinite(r.weight) && r.weight > 0 ? r.weight : 1,
          },
        }),
        {}
      );

      const cleanVars = inputVariables.map((v) => v.trim()).filter(Boolean);
      const inputSchema = cleanVars.reduce((acc, v) => ({ ...acc, [v]: 'string' }), {});

      const cardData: any = {
        name: name.trim(),
        description: description.trim(),
        hypothesis: hypothesis.trim(),
        independent_variable: independentVar,
        variants,
        evaluation_rubric: rubricObj,
        input_schema: inputSchema,
        ownerId: user.id,
        authorName: user.displayName || user.email?.split('@')[0] || 'Researcher',
        isPublic,
        updatedAt: serverTimestamp(),
      };

      if (editingId) {
        const currentCard = testCards.find((c) => c.id === editingId);
        const newVersion = (currentCard?.version || 1) + 1;

        if (currentCard?.ownerId === user.id) {
          await addDoc(collection(db, 'test_card_versions'), {
            testCardId: editingId,
            version: currentCard.version || 1,
            ownerId: user.id,
            data: {
              name: currentCard.name,
              description: currentCard.description || '',
              hypothesis: currentCard.hypothesis,
              independent_variable: currentCard.independent_variable,
              variants: currentCard.variants,
              evaluation_rubric: currentCard.evaluation_rubric,
              input_schema: currentCard.input_schema || {},
              isPublic: currentCard.isPublic || false,
            },
            createdAt: serverTimestamp(),
          });

          await updateDoc(doc(db, 'test_cards', editingId), {
            ...cardData,
            version: newVersion,
          });
        }
      } else {
        await addDoc(collection(db, 'test_cards'), {
          ...cardData,
          version: 1,
          createdAt: serverTimestamp(),
        });
      }

      resetForm();
    } catch (error: any) {
      console.error('Failed to save test card:', error);
      setErrorMessage(error?.message || 'Unable to save protocol to Firestore.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSelectTemplate = (template: TestCardTemplate) => {
    setEditingId(null);
    setErrorMessage(null);
    setName(template.name);
    setDescription(template.description);
    setHypothesis(template.hypothesis);
    setIndependentVar(template.independent_variable);
    setVariants(template.variants.map((v) => ({ ...v })));

    const rubricArr = Object.entries(template.evaluation_rubric).map(([metricName, config], idx) => ({
      id: `${idx}-${metricName}`,
      name: metricName,
      max: config.max,
      weight: config.weight,
    }));
    setRubric(rubricArr);
    setInputVariables(Object.keys(template.input_schema || {}));
    setShowTemplates(false);
    setIsAdding(true);
  };

  const resetForm = () => {
    setIsAdding(false);
    setEditingId(null);
    setErrorMessage(null);
    setShowHistory(null);
    setName('');
    setDescription('');
    setHypothesis('');
    setIndependentVar('prompt');
    setInputVariables(['idea']);
    setRubric([
      { id: '1', name: 'clarity', max: 10, weight: 1 },
      { id: '2', name: 'accuracy', max: 10, weight: 1 },
    ]);
    setVariants([
      { id: 'A', label: 'Zero Shot', prompt_template: '' },
      { id: 'B', label: 'Few Shot', prompt_template: '' },
    ]);
    setIsPublic(false);
  };

  const handleEdit = (card: any) => {
    const isOwnedRecord = Boolean(card.ownerId && user?.id && card.ownerId === user.id);
    setEditingId(isOwnedRecord ? card.id : null);
    setErrorMessage(null);
    setName(isOwnedRecord ? card.name : `${card.name} (Custom)`);
    setDescription(card.description || '');
    setHypothesis(card.hypothesis || '');
    setIndependentVar(card.independent_variable || 'prompt');
    setIsPublic(isOwnedRecord ? Boolean(card.isPublic) : false);
    setVariants((card.variants || []).map((v: any) => ({ ...v })));
    setInputVariables(Object.keys(card.input_schema || {}));

    const rubricArr = Object.entries(card.evaluation_rubric || {}).map(([metricName, config]: [string, any], idx) => ({
      id: String(idx),
      name: metricName,
      max: config?.max ?? 10,
      weight: config?.weight ?? 1,
    }));
    setRubric(rubricArr);
    setIsAdding(true);
  };

  const handleRevert = (versionData: any) => {
    if (!editingId) return;

    setName(versionData.name || '');
    setDescription(versionData.description || '');
    setHypothesis(versionData.hypothesis || '');
    setIndependentVar(versionData.independent_variable || 'prompt');
    setIsPublic(Boolean(versionData.isPublic));
    setVariants((versionData.variants || []).map((v: any) => ({ ...v })));

    const rubricArr = Object.entries(versionData.evaluation_rubric || {}).map(([metricName, config]: [string, any], idx) => ({
      id: `${idx}-${metricName}`,
      name: metricName,
      max: config?.max ?? 10,
      weight: config?.weight ?? 1,
    }));
    setRubric(rubricArr);

    const placeholders = Object.keys(versionData.input_schema || {});
    setInputVariables(placeholders.length > 0 ? placeholders : ['idea']);
    setShowHistory(null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteDoc(doc(db, 'test_cards', deleteTarget.id));
      setDeleteTarget(null);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Could not delete protocol.');
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-8 pb-16">
      <header className="flex flex-col sm:flex-row sm:justify-between sm:items-end gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">Test Lab</h2>
          <p className="text-sm text-slate-500 mt-1">
            Design reproducible A/B prompt protocols, weighted rubrics, and versioned templates.
          </p>
        </div>
        {!isAdding && !showTemplates && (
          <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setShowTemplates(true)}
              className="px-4 py-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-indigo-600 transition-colors text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Library size={15} />
              Browse Templates
            </button>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setIsAdding(true);
              }}
              className="lab-button flex items-center justify-center gap-2 w-full sm:w-auto"
            >
              <Plus size={16} />
              New Protocol
            </button>
          </div>
        )}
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
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            aria-label="Dismiss error"
            className="text-red-500 hover:text-red-800"
          >
            <X size={15} />
          </button>
        </div>
      )}

      <AnimatePresence>
        {showTemplates && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="space-y-5"
          >
            <div className="flex justify-between items-center">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Library size={15} className="text-indigo-600" />
                  Protocol Blueprint Library
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Select a starter blueprint to customize in your workspace.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowTemplates(false)}
                className="text-slate-400 hover:text-slate-900 p-1"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {TEMPLATES.map((template) => (
                <div
                  key={template.id}
                  className="lab-card hover:border-indigo-300 transition-colors group flex flex-col"
                >
                  <div className="text-xs font-semibold text-indigo-600 mb-2 capitalize">
                    {template.category.toLowerCase()}
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 mb-2 line-clamp-1 group-hover:text-indigo-600 transition-colors">
                    {template.name}
                  </h4>
                  <p className="text-xs text-slate-500 leading-relaxed mb-6 flex-1 line-clamp-3">
                    {template.description}
                  </p>

                  <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                    <span className="text-xs text-slate-500 tabular-metrics">{template.variants.length} variants</span>
                    <button
                      type="button"
                      onClick={() => handleSelectTemplate(template)}
                      className="text-xs font-semibold text-indigo-600 hover:underline flex items-center gap-1"
                    >
                      Use Blueprint <ChevronRight size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        <AnimatePresence>
          {isAdding && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              className="md:col-span-2 lg:col-span-3 lab-card border-indigo-200 bg-white p-5 sm:p-8 relative overflow-hidden"
            >
              <div className="flex justify-between items-start mb-6 gap-4">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <h3 className="text-lg font-bold text-slate-900">
                    {editingId ? 'Modify Protocol' : 'Create Protocol'}
                  </h3>
                  {editingId && (
                    <button
                      type="button"
                      onClick={() => setShowHistory(editingId)}
                      className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 transition-colors text-xs font-semibold w-fit"
                    >
                      <History size={13} /> Version History
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={resetForm}
                  aria-label="Close editor"
                  className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-slate-100 transition-colors text-slate-400 hover:text-slate-900 shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-10">
                <div className="space-y-5">
                  <div className="grid-header">Protocol Definitions</div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-semibold text-slate-600 block mb-1.5">Protocol Name</label>
                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="lab-input text-xs"
                        placeholder="e.g. Structured JSON Extractor v1"
                      />
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="flex items-center gap-3 cursor-pointer">
                        <div
                          className={cn(
                            'w-10 h-5 rounded-full transition-colors relative border',
                            isPublic ? 'bg-indigo-600 border-indigo-600' : 'bg-slate-100 border-slate-300'
                          )}
                        >
                          <div
                            className={cn(
                              'absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white transition-all shadow-sm',
                              isPublic ? 'left-5' : 'left-0.5'
                            )}
                          />
                        </div>
                        <input
                          type="checkbox"
                          className="hidden"
                          checked={isPublic}
                          onChange={(e) => setIsPublic(e.target.checked)}
                        />
                        <div className="flex flex-col">
                          <span className="text-xs font-semibold text-slate-800">Publish to Registry</span>
                          <span className="text-[11px] text-slate-500">Allow others to import this blueprint</span>
                        </div>
                      </label>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1.5">Description</label>
                    <input
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="lab-input text-xs"
                      placeholder="Short summary of what this experiment tests..."
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1.5">Hypothesis</label>
                    <textarea
                      value={hypothesis}
                      onChange={(e) => setHypothesis(e.target.value)}
                      className="lab-input min-h-[80px] text-xs text-slate-700"
                      placeholder="e.g. Few-shot prompting improves schema adherence and structural accuracy..."
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-semibold text-slate-600 block mb-1.5">
                        Independent Variable
                      </label>
                      <select
                        value={independentVar}
                        onChange={(e) => setIndependentVar(e.target.value)}
                        className="lab-input h-10 text-xs font-medium text-slate-700"
                      >
                        {[
                          { id: 'prompt', label: 'Prompt Structure' },
                          { id: 'model', label: 'Model Architecture' },
                          { id: 'role', label: 'System Persona' },
                          { id: 'reasoning_strategy', label: 'Reasoning Strategy' },
                          { id: 'parameter', label: 'Hyperparameters' },
                        ].map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-slate-600 block mb-1.5">
                        Template Placeholders
                      </label>
                      <input
                        value={inputVariables.join(', ')}
                        onChange={(e) => setInputVariables(e.target.value.split(',').map((s) => s.trim()))}
                        className="lab-input h-10 text-xs font-mono"
                        placeholder="idea, constraint"
                      />
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="grid-header flex justify-between items-center">
                      <span>Evaluation Rubric (Weighted)</span>
                      <button
                        type="button"
                        onClick={() =>
                          setRubric([...rubric, { id: String(Date.now()), name: '', max: 10, weight: 1 }])
                        }
                        className="text-xs font-semibold text-indigo-600 hover:underline normal-case tracking-normal"
                      >
                        + Add Metric
                      </button>
                    </div>

                    <Reorder.Group axis="y" values={rubric} onReorder={setRubric} className="space-y-2">
                      {rubric.map((r, i) => (
                        <Reorder.Item
                          key={r.id}
                          value={r}
                          className="flex gap-2 items-center bg-slate-50 p-2 rounded-lg border border-slate-200 tabular-metrics"
                        >
                          <div className="cursor-grab active:cursor-grabbing text-slate-400">
                            <GripVertical size={14} />
                          </div>
                          <input
                            value={r.name}
                            onChange={(e) => {
                              const next = [...rubric];
                              next[i] = { ...next[i], name: e.target.value };
                              setRubric(next);
                            }}
                            className="lab-input text-xs font-medium flex-1"
                            placeholder="Metric name"
                          />
                          <div className="flex items-center gap-1">
                            <span className="text-[11px] font-medium text-slate-500">Max</span>
                            <input
                              type="number"
                              min={1}
                              value={r.max}
                              onChange={(e) => {
                                const next = [...rubric];
                                next[i] = { ...next[i], max: Number(e.target.value) || 1 };
                                setRubric(next);
                              }}
                              className="lab-input w-16 text-xs font-mono"
                            />
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="text-[11px] font-medium text-slate-500">Weight</span>
                            <input
                              type="number"
                              step="0.1"
                              min={0.1}
                              value={r.weight}
                              onChange={(e) => {
                                const next = [...rubric];
                                next[i] = { ...next[i], weight: Number(e.target.value) || 1 };
                                setRubric(next);
                              }}
                              className="lab-input w-16 text-xs font-mono"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => setRubric(rubric.filter((_, idx) => idx !== i))}
                            aria-label="Remove metric"
                            className="text-slate-400 hover:text-red-600 transition-colors px-1"
                          >
                            <Trash2 size={14} />
                          </button>
                        </Reorder.Item>
                      ))}
                    </Reorder.Group>
                  </div>
                </div>

                <div className="space-y-6">
                  <div className="grid-header">Prompt Variants</div>
                  <div className="space-y-8">
                    {variants.map((v, i) => (
                      <PromptEditor
                        key={v.id}
                        label={`Variant ${v.id}: ${v.label}`}
                        value={v.prompt_template}
                        knownVariables={inputVariables.filter(Boolean)}
                        onChange={(val) => {
                          const next = [...variants];
                          next[i] = { ...next[i], prompt_template: val };
                          setVariants(next);
                        }}
                        placeholder={`Enter prompt template for ${v.label}...`}
                      />
                    ))}
                  </div>

                  <div className="pt-2 flex flex-col sm:flex-row gap-3">
                    <button
                      type="button"
                      onClick={handleSave}
                      disabled={isSaving}
                      className="lab-button flex-1 flex items-center justify-center gap-2 py-2.5 text-xs font-semibold"
                    >
                      <Save size={15} />
                      {isSaving
                        ? 'Saving...'
                        : editingId
                        ? 'Save Changes & Increment Version'
                        : 'Create Protocol'}
                    </button>
                    <button
                      type="button"
                      onClick={resetForm}
                      className="px-4 py-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>

              {/* Version History Drawer */}
              <AnimatePresence>
                {showHistory && (
                  <motion.div
                    initial={{ x: '100%' }}
                    animate={{ x: 0 }}
                    exit={{ x: '100%' }}
                    className="absolute inset-y-0 right-0 w-80 bg-slate-900 shadow-2xl z-40 p-6 flex flex-col border-l border-slate-800"
                  >
                    <div className="flex justify-between items-center mb-6">
                      <h4 className="text-sm font-bold text-white">Version History</h4>
                      <button
                        type="button"
                        onClick={() => setShowHistory(null)}
                        className="text-slate-400 hover:text-white"
                      >
                        <X size={18} />
                      </button>
                    </div>
                    <div className="flex-1 overflow-y-auto custom-scrollbar space-y-3">
                      {versions.map((v) => (
                        <div key={v.id} className="p-4 rounded-xl bg-slate-800 border border-slate-700 space-y-3">
                          <div className="flex justify-between items-center text-xs tabular-metrics">
                            <span className="font-bold text-indigo-400">Version {v.version}</span>
                            <span className="text-slate-400">
                              {v.createdAt?.toDate ? v.createdAt.toDate().toLocaleDateString() : ''}
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 line-clamp-2 italic">"{v.data?.hypothesis}"</p>
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => handleRevert(v.data)}
                              className="py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-semibold text-white transition-colors"
                            >
                              Restore
                            </button>
                            <button
                              type="button"
                              onClick={() => setComparingWith(v.data)}
                              className="py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition-colors"
                            >
                              Compare
                            </button>
                          </div>
                        </div>
                      ))}
                      {versions.length === 0 && (
                        <div className="text-center py-16 text-slate-500">
                          <History size={28} className="mx-auto mb-2 opacity-50" />
                          <p className="text-xs font-medium">No previous versions recorded</p>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {testCards.map((card) => {
            const isOwned = Boolean(card.ownerId && user?.id && card.ownerId === user.id);
            return (
              <motion.div
                layout
                key={card.id}
                className="lab-card group relative hover:border-indigo-300 transition-colors flex flex-col"
              >
                <div className="flex justify-between items-start mb-3">
                  <div className="flex items-center gap-2 text-xs text-slate-500 tabular-metrics">
                    <span className="font-mono font-semibold text-slate-700">v{card.version || 1}</span>
                    {card.isPublic && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-indigo-600 font-medium inline-flex items-center gap-1">
                          <Share2 size={11} /> Public
                        </span>
                      </>
                    )}
                    {!isOwned && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Starter Blueprint</span>
                      </>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleEdit(card)}
                      title={isOwned ? 'Edit protocol' : 'Clone & customize starter'}
                      className="text-slate-400 hover:text-indigo-600 transition-colors p-1"
                    >
                      {isOwned ? <Edit3 size={14} /> : <Copy size={14} />}
                    </button>
                    {isOwned && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ id: card.id, name: card.name })}
                        title="Delete protocol"
                        className="text-slate-400 hover:text-red-600 transition-colors p-1"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>

                <h3 className="text-base font-bold text-slate-900 mb-1.5 truncate">{card.name}</h3>
                <p className="text-xs text-slate-500 mb-4 line-clamp-2 min-h-[2.25rem] leading-relaxed">
                  {card.description || 'No description provided.'}
                </p>

                <div className="flex items-start gap-2 bg-slate-50 p-3 rounded-lg border border-slate-100 italic text-xs text-slate-600 leading-relaxed mb-5 flex-1">
                  <Quote size={12} className="text-indigo-500 shrink-0 mt-0.5" />
                  <span className="line-clamp-3">{card.hypothesis}</span>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs text-slate-500 capitalize tabular-metrics">
                  <span>{String(card.independent_variable).replace(/_/g, ' ')}</span>
                  <span>
                    {Object.values(card.evaluation_rubric || {}).some((r: any) => (r?.weight ?? 1) !== 1)
                      ? 'Weighted Rubric'
                      : 'Equal Rubric'}
                  </span>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {deleteTarget && (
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
                  <h3 className="text-base font-bold text-slate-900">Delete Protocol</h3>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Are you sure you want to permanently remove <strong>{deleteTarget.name}</strong>? Existing history
                    records remain intact, but this protocol cannot be recovered.
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                >
                  Delete Protocol
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Comparison Modal */}
      <AnimatePresence>
        {comparingWith && (
          <div className="fixed inset-0 bg-slate-900/75 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[90vh] overflow-hidden shadow-2xl flex flex-col"
            >
              <div className="p-5 border-b border-slate-200 flex justify-between items-center bg-slate-50">
                <div>
                  <div className="text-xs font-medium text-slate-500">Protocol Version Diff</div>
                  <h3 className="text-base font-bold text-slate-900 mt-0.5">Current Draft vs Saved Version</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setComparingWith(null)}
                  className="w-8 h-8 rounded-full bg-white hover:bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 transition-colors"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6 bg-slate-50/40 space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="p-4 rounded-xl bg-white border border-slate-200">
                    <div className="text-xs font-semibold text-slate-500 mb-1">Saved Hypothesis</div>
                    <p className="text-xs text-slate-600 italic leading-relaxed">"{comparingWith.hypothesis}"</p>
                  </div>
                  <div
                    className={cn(
                      'p-4 rounded-xl border',
                      hypothesis !== comparingWith.hypothesis
                        ? 'bg-indigo-50/60 border-indigo-200 text-indigo-950'
                        : 'bg-white border-slate-200'
                    )}
                  >
                    <div className="text-xs font-semibold text-slate-500 mb-1">Current Draft Hypothesis</div>
                    <p className="text-xs leading-relaxed font-medium text-slate-800">"{hypothesis}"</p>
                  </div>
                </div>

                <div className="space-y-5">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-2 flex items-center gap-2">
                    <Code size={13} /> Prompt Template Diff
                  </div>
                  {variants.map((v, i) => {
                    const legacyV =
                      comparingWith.variants?.find((lv: any) => lv.id === v.id) || comparingWith.variants?.[i];
                    const isChanged = v.prompt_template !== legacyV?.prompt_template;
                    return (
                      <div key={v.id} className="space-y-2">
                        <div className="flex justify-between items-center text-xs">
                          <span className="font-bold text-slate-800">
                            Variant {v.id}: {v.label}
                          </span>
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded text-[11px] font-semibold',
                              isChanged ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-500'
                            )}
                          >
                            {isChanged ? 'Modified' : 'Unchanged'}
                          </span>
                        </div>
                        <DiffLines legacy={legacyV?.prompt_template || ''} current={v.prompt_template} />
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="p-5 border-t border-slate-200 bg-slate-50 flex gap-3">
                <button
                  type="button"
                  onClick={() => setComparingWith(null)}
                  className="flex-1 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                >
                  Close Comparison
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleRevert(comparingWith);
                    setComparingWith(null);
                  }}
                  className="flex-1 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
                >
                  Restore Saved Version
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
