import React, { useState, useEffect } from 'react';
import { collection, addDoc, onSnapshot, query, where, orderBy, limit, serverTimestamp } from 'firebase/firestore';
import { db, auth } from '../lib/firebase';
import { useStore } from '../store/useStore';
import { evaluateResponses, runInference } from '../services/geminiService';
import { TEMPLATES } from '../data/templates';
import {
  Play,
  Loader2,
  CheckCircle2,
  ChevronRight,
  FlaskConical,
  AlertTriangle,
  Radio,
  Bell,
  Zap,
  Cpu,
  Scale,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { cn } from '../lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import { broadcastExperimentUpdate, subscribeToExperimentUpdates } from '../lib/realtime';

interface TestCard {
  id: string;
  name: string;
  description: string;
  hypothesis: string;
  independent_variable: string;
  variants: Array<{ id: string; label: string; prompt_template: string }>;
  evaluation_rubric: Record<string, any>;
  input_schema: Record<string, any>;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderPromptTemplate(template: string, variableMap: Record<string, any>): string {
  let rendered = template || '';
  Object.entries(variableMap || {}).forEach(([key, val]) => {
    rendered = rendered.replace(new RegExp(`\\{${escapeRegex(key)}\\}`, 'g'), String(val ?? ''));
  });
  return rendered;
}

const TIEBREAKER_LABELS: Record<string, string> = {
  keep_tie: 'Keep Tie (Strict Consensus)',
  weighted_rubric: 'Weighted Rubric Delta',
  escalate_pro: 'Escalate to Pro Judge',
};

export function Arena() {
  const { user, mockMode, toggleMockMode, tiebreakerStrategy } = useStore();
  const [testCards, setTestCards] = useState<TestCard[]>([]);
  const [selectedCard, setSelectedCard] = useState<TestCard | null>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [isRunning, setIsRunning] = useState(false);
  const [outputs, setOutputs] = useState<Record<string, string>>({});
  const [verdict, setVerdict] = useState<any>(null);
  const [step, setStep] = useState<'IDLE' | 'EXECUTING' | 'EVALUATING' | 'COMPLETED'>('IDLE');
  const [selectedJudges, setSelectedJudges] = useState<string[]>(['gemini-3.5-flash']);
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'info' } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Batch Mode state
  const [isBatchMode, setIsBatchMode] = useState(false);
  const [batchRawData, setBatchRawData] = useState<string>(`[
  { "idea": "Self-cleaning titanium water bottle with integrated purification", "constraint": "Targeting elite mountain athletes" },
  { "idea": "AI-powered hands-free kitchen cooking voice assistant", "constraint": "Works completely offline for privacy" }
]`);
  const [batchResults, setBatchResults] = useState<any[]>([]);
  const [batchStep, setBatchStep] = useState<number>(0);
  const [batchTotal, setBatchTotal] = useState<number>(0);

  const judgeModels = [
    { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro (Preview)', type: 'Pro Arbiter' },
    { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', type: 'Balanced' },
    { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', type: 'Fast' },
  ];

  useEffect(() => {
    if (!user) return;
    let unsubFirestore = () => {};

    if (auth.currentUser && auth.currentUser.uid === user.id) {
      const q = query(
        collection(db, 'test_cards'),
        where('ownerId', '==', user.id),
        orderBy('createdAt', 'desc'),
        limit(50)
      );
      unsubFirestore = onSnapshot(
        q,
        (snapshot) => {
          const cards = snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as TestCard));
          setTestCards(cards.length > 0 ? cards : (TEMPLATES as any));
        },
        (error) => {
          console.warn('Firestore test_cards snapshot fallback:', error.message);
          setTestCards(TEMPLATES as any);
        }
      );
    } else {
      setTestCards(TEMPLATES as any);
    }

    const unsubRealtime = subscribeToExperimentUpdates(user.id, (data) => {
      setNotification({ message: `Synchronized update: ${data.protocolName} complete`, type: 'info' });
    });

    return () => {
      unsubFirestore();
      unsubRealtime();
    };
  }, [user]);

  useEffect(() => {
    if (!notification) return;
    const timer = setTimeout(() => setNotification(null), 5000);
    return () => clearTimeout(timer);
  }, [notification]);

  const handleSelectCard = (card: TestCard) => {
    setSelectedCard(card);
    setErrorMessage(null);
    const initialInputs: Record<string, string> = {};
    Object.keys(card.input_schema || {}).forEach((k) => {
      initialInputs[k] = card.input_schema[k]?.default || '';
    });
    setInputs(initialInputs);
    setVerdict(null);
    setOutputs({});
    setBatchResults([]);
    setStep('IDLE');
  };

  const handleRun = async () => {
    if (!selectedCard || isRunning || selectedJudges.length === 0) return;

    setErrorMessage(null);
    setIsRunning(true);
    setStep('EXECUTING');
    setOutputs({});
    setVerdict(null);

    try {
      const results: Record<string, string> = {};

      for (const variant of selectedCard.variants) {
        const renderedPrompt = renderPromptTemplate(variant.prompt_template, inputs);
        const response = await runInference(renderedPrompt, undefined, undefined, { mockMode });
        results[variant.id] = response;
        setOutputs((prev) => ({ ...prev, [variant.id]: response }));
      }

      setStep('EVALUATING');
      const evaluation = await evaluateResponses(
        results['A'],
        results['B'],
        selectedCard.evaluation_rubric as any,
        selectedCard.hypothesis,
        selectedJudges,
        { mockMode, tiebreakerStrategy }
      );

      setVerdict(evaluation);

      if (auth.currentUser && user?.id === auth.currentUser.uid) {
        try {
          const cleanVerdict = JSON.parse(JSON.stringify(evaluation));
          await addDoc(collection(db, 'experiments'), {
            testCardId: selectedCard.id,
            input: inputs,
            results,
            verdict: cleanVerdict,
            ownerId: user.id,
            createdAt: serverTimestamp(),
            judges: selectedJudges,
          });
        } catch (dbErr) {
          console.warn('Could not persist experiment to Firestore:', dbErr);
        }
      }

      if (user) {
        broadcastExperimentUpdate(user.id, {
          testCardId: selectedCard.id,
          protocolName: selectedCard.name,
          timestamp: Date.now(),
        });
      }

      setNotification({ message: 'Experiment evaluation completed.', type: 'success' });
      setStep('COMPLETED');
    } catch (error: any) {
      console.error('Experiment failed:', error);
      setErrorMessage(error?.message || 'Experiment failed. Check your API configuration or enable Offline Mock Mode.');
      setStep('IDLE');
    } finally {
      setIsRunning(false);
    }
  };

  const handleRunBatch = async () => {
    if (!selectedCard || isRunning || selectedJudges.length === 0) return;

    setErrorMessage(null);
    let parsedData: any[] = [];
    try {
      parsedData = JSON.parse(batchRawData);
      if (!Array.isArray(parsedData) || parsedData.length === 0) {
        throw new Error('Batch data must be a non-empty JSON array of objects.');
      }
    } catch (e: any) {
      setErrorMessage(`Invalid batch JSON format: ${e.message}`);
      return;
    }

    setIsRunning(true);
    setBatchTotal(parsedData.length);
    setBatchStep(0);
    setBatchResults([]);
    setStep('EXECUTING');

    try {
      const resultsAccumulator: any[] = [];

      for (let index = 0; index < parsedData.length; index++) {
        setBatchStep(index + 1);
        const rowInputs = parsedData[index];

        setStep('EXECUTING');
        const outputsMap: Record<string, string> = {};
        for (const variant of selectedCard.variants) {
          const renderedPrompt = renderPromptTemplate(variant.prompt_template, rowInputs);
          const response = await runInference(renderedPrompt, undefined, undefined, { mockMode });
          outputsMap[variant.id] = response;
        }

        setStep('EVALUATING');
        const evaluation = await evaluateResponses(
          outputsMap['A'],
          outputsMap['B'],
          selectedCard.evaluation_rubric as any,
          selectedCard.hypothesis,
          selectedJudges,
          { mockMode, tiebreakerStrategy }
        );

        const record = {
          input: rowInputs,
          results: outputsMap,
          verdict: evaluation,
          judges: selectedJudges,
        };

        resultsAccumulator.push(record);
        setBatchResults([...resultsAccumulator]);

        if (auth.currentUser && user?.id === auth.currentUser.uid) {
          try {
            const cleanVerdict = JSON.parse(JSON.stringify(evaluation));
            await addDoc(collection(db, 'experiments'), {
              testCardId: selectedCard.id,
              input: rowInputs,
              results: outputsMap,
              verdict: cleanVerdict,
              ownerId: user.id,
              createdAt: serverTimestamp(),
              judges: selectedJudges,
              batchIndex: index,
            });
          } catch (dbErr) {
            console.warn('Could not persist batch experiment to Firestore:', dbErr);
          }
        }
      }

      setStep('COMPLETED');
      setNotification({ message: `Completed batch of ${parsedData.length} evaluations.`, type: 'success' });
    } catch (error: any) {
      console.error('Batch failed:', error);
      setErrorMessage(`Batch processing interrupted: ${error?.message || error}`);
      setStep('IDLE');
    } finally {
      setIsRunning(false);
    }
  };

  const toggleJudge = (id: string) => {
    setSelectedJudges((prev) => {
      if (prev.includes(id)) {
        return prev.length <= 1 ? prev : prev.filter((m) => m !== id);
      }
      return [...prev, id];
    });
  };

  const schemaEntries = Object.entries(selectedCard?.input_schema || {});
  const canExecute =
    Boolean(selectedCard) &&
    !isRunning &&
    selectedJudges.length > 0 &&
    (!isBatchMode || Boolean(batchRawData.trim()));

  return (
    <div className="flex flex-col gap-6 pb-16">
      <AnimatePresence>
        {notification && (
          <motion.div
            initial={{ opacity: 0, y: -12, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: -12, x: '-50%' }}
            className={cn(
              'fixed top-6 left-1/2 z-50 px-5 py-2.5 rounded-lg shadow-lg flex items-center gap-2.5 text-xs font-semibold border',
              notification.type === 'success'
                ? 'bg-slate-900 text-white border-slate-800'
                : 'bg-indigo-600 text-white border-indigo-500'
            )}
          >
            <Bell size={14} />
            <span>{notification.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Offline Mock Mode Banner */}
      {mockMode && (
        <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900">
          <div className="flex items-center gap-2.5">
            <Cpu size={16} className="text-amber-600 shrink-0" />
            <span>
              <strong>Offline Simulation Active:</strong> Evaluations run deterministically without consuming Gemini API tokens.
            </span>
          </div>
          <button
            type="button"
            onClick={toggleMockMode}
            className="px-3 py-1.5 bg-amber-600 text-white rounded-md text-xs font-semibold hover:bg-amber-700 transition-colors whitespace-nowrap self-start sm:self-auto"
          >
            Switch to Live API
          </button>
        </div>
      )}

      {/* Inline Error Alert */}
      {errorMessage && (
        <div
          role="alert"
          className="p-3.5 bg-red-50 border border-red-200 rounded-xl flex items-start justify-between gap-3 text-xs text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={16} className="text-red-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            aria-label="Dismiss error"
            className="text-red-500 hover:text-red-800 shrink-0"
          >
            <X size={15} />
          </button>
        </div>
      )}

      <header className="flex flex-col sm:flex-row sm:justify-between sm:items-end gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">Evaluation Arena</h2>
          <p className="text-sm text-slate-500 mt-1">
            Execute side-by-side prompt comparisons and score responses with multi-judge consensus.
          </p>
        </div>

        {selectedCard && (
          <button
            type="button"
            onClick={isBatchMode ? handleRunBatch : handleRun}
            disabled={!canExecute}
            className="lab-button flex items-center justify-center gap-2 w-full sm:w-auto"
          >
            {isRunning ? <Loader2 className="animate-spin" size={16} /> : <Play size={16} />}
            {isBatchMode ? 'Run Batch Evaluation' : 'Run Evaluation'}
          </button>
        )}
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <aside className="lg:col-span-1 space-y-6">
          <section className="lab-card space-y-4">
            <div className="grid-header">Select Protocol</div>
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1 custom-scrollbar">
              {testCards.map((card) => (
                <button
                  type="button"
                  key={card.id}
                  onClick={() => handleSelectCard(card)}
                  className={cn(
                    'w-full text-left p-3 rounded-lg border transition-colors text-xs flex items-center justify-between gap-2',
                    selectedCard?.id === card.id
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-200 hover:border-slate-300 bg-white text-slate-800'
                  )}
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{card.name}</div>
                    <div
                      className={cn(
                        'text-[11px] truncate mt-0.5 capitalize',
                        selectedCard?.id === card.id ? 'text-indigo-100' : 'text-slate-500'
                      )}
                    >
                      {String(card.independent_variable).replace(/_/g, ' ')}
                    </div>
                  </div>
                  <ChevronRight
                    size={14}
                    className={cn('shrink-0', selectedCard?.id === card.id ? 'opacity-100' : 'opacity-40')}
                  />
                </button>
              ))}
            </div>
          </section>

          {selectedCard && (
            <>
              {/* Evaluation Mode Switcher */}
              <div className="lab-card flex items-center justify-between gap-3 bg-slate-50/70">
                <div>
                  <div className="text-xs font-semibold text-slate-900">Execution Mode</div>
                  <div className="text-xs text-slate-500">Single prompt or JSON dataset</div>
                </div>
                <div className="flex border border-slate-200 rounded-lg p-0.5 bg-white shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsBatchMode(false);
                      setBatchResults([]);
                      setErrorMessage(null);
                    }}
                    className={cn(
                      'px-3 py-1 text-xs font-semibold rounded-md transition-colors',
                      !isBatchMode ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    Single
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsBatchMode(true);
                      setVerdict(null);
                      setErrorMessage(null);
                    }}
                    className={cn(
                      'px-3 py-1 text-xs font-semibold rounded-md transition-colors',
                      isBatchMode ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    Batch
                  </button>
                </div>
              </div>

              {!isBatchMode ? (
                <div className="lab-card space-y-4">
                  <div className="grid-header">Template Variables</div>
                  {schemaEntries.length > 0 ? (
                    schemaEntries.map(([key, schema]: [string, any]) => (
                      <div key={key} className="space-y-1.5">
                        <label className="text-xs font-semibold text-slate-700 flex justify-between">
                          <span>{key}</span>
                          <span className="text-slate-400 font-mono font-normal">
                            {typeof schema === 'string' ? schema : schema?.type || 'string'}
                          </span>
                        </label>
                        <textarea
                          value={inputs[key] || ''}
                          onChange={(e) => setInputs((prev) => ({ ...prev, [key]: e.target.value }))}
                          placeholder={
                            typeof schema === 'object' && schema?.description
                              ? schema.description
                              : `Enter value for {${key}}...`
                          }
                          className="lab-input text-xs font-mono min-h-[72px] resize-y bg-slate-50"
                        />
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-slate-500">
                      This protocol has no template variables and is ready to run directly.
                    </p>
                  )}
                </div>
              ) : (
                <div className="lab-card space-y-3 border-indigo-200 bg-indigo-50/20">
                  <div className="flex justify-between items-center">
                    <div className="text-xs font-bold uppercase tracking-wider text-indigo-950">JSON Batch Dataset</div>
                    <span className="text-[11px] font-mono text-indigo-700 font-medium">Array</span>
                  </div>
                  <p className="text-xs text-slate-600">
                    Provide a JSON array of records matching variables:{' '}
                    <code className="font-mono text-slate-800">
                      {schemaEntries.length > 0 ? schemaEntries.map(([k]) => k).join(', ') : 'none'}
                    </code>
                  </p>
                  <textarea
                    value={batchRawData}
                    onChange={(e) => setBatchRawData(e.target.value)}
                    rows={8}
                    className="lab-input text-xs font-mono bg-white resize-y"
                    placeholder="[ { ... }, { ... } ]"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        const keys = schemaEntries.map(([k]) => k);
                        const example =
                          keys.length > 0
                            ? [
                                Object.fromEntries(keys.map((k, idx) => [k, `Sample ${k} input ${idx + 1}A`])),
                                Object.fromEntries(keys.map((k, idx) => [k, `Sample ${k} input ${idx + 1}B`])),
                              ]
                            : [{}];
                        setBatchRawData(JSON.stringify(example, null, 2));
                      }}
                      className="text-xs text-indigo-600 hover:underline font-semibold"
                    >
                      Generate Schema Example
                    </button>
                  </div>
                </div>
              )}

              {/* Consensus Judges & Tiebreaker */}
              <div className="lab-card space-y-3">
                <div className="flex justify-between items-center">
                  <div className="grid-header border-none pb-0">Consensus Judges</div>
                  <span className="text-xs text-slate-500 tabular-metrics">{selectedJudges.length} selected</span>
                </div>
                <div className="space-y-2">
                  {judgeModels.map((m) => {
                    const active = selectedJudges.includes(m.id);
                    return (
                      <button
                        type="button"
                        key={m.id}
                        onClick={() => toggleJudge(m.id)}
                        className={cn(
                          'w-full text-left px-3 py-2.5 border rounded-lg text-xs flex items-center justify-between transition-colors',
                          active
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300'
                        )}
                      >
                        <div>
                          <div className="font-semibold">{m.name}</div>
                          <div className={cn('text-[11px]', active ? 'text-slate-300' : 'text-slate-500')}>
                            {m.type}
                          </div>
                        </div>
                        {active && <CheckCircle2 size={14} />}
                      </button>
                    );
                  })}
                </div>
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <Scale size={13} className="text-indigo-600" />
                    Tiebreaker
                  </span>
                  <span className="font-medium text-slate-700">
                    {TIEBREAKER_LABELS[tiebreakerStrategy] || 'Keep Tie'}
                  </span>
                </div>
              </div>
            </>
          )}
        </aside>

        <div className="lg:col-span-2 space-y-6">
          {!selectedCard ? (
            <div className="h-full min-h-[400px] flex flex-col items-center justify-center text-slate-400 py-20 border-2 border-dashed border-slate-200 rounded-xl bg-white">
              <FlaskConical size={40} className="mb-3 text-slate-300" />
              <p className="text-sm font-semibold text-slate-600">Select a protocol to begin</p>
              <p className="text-xs text-slate-400 mt-1">
                Choose an evaluation protocol from the left panel to test variants A and B.
              </p>
            </div>
          ) : isBatchMode ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="lab-card bg-slate-50">
                  <div className="grid-header mb-2">Batch Hypothesis</div>
                  <p className="text-xs italic text-slate-600">"{selectedCard.hypothesis}"</p>
                </div>
                <div className="lab-card bg-slate-50 tabular-metrics">
                  <div className="grid-header mb-2">Batch Progress</div>
                  {isRunning ? (
                    <div className="space-y-2">
                      <div className="flex justify-between items-center text-xs font-semibold text-indigo-600">
                        <span>
                          Running {batchStep} of {batchTotal}
                        </span>
                        <span>{Math.round((batchStep / (batchTotal || 1)) * 100)}%</span>
                      </div>
                      <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-indigo-600 transition-all duration-300"
                          style={{ width: `${(batchStep / (batchTotal || 1)) * 100}%` }}
                        />
                      </div>
                    </div>
                  ) : batchResults.length > 0 ? (
                    <div className="text-xs font-semibold text-emerald-700 flex items-center gap-2">
                      <CheckCircle2 size={15} /> Completed {batchResults.length} of {batchTotal} evaluations
                    </div>
                  ) : (
                    <div className="text-xs text-slate-500">Ready to process JSON dataset rows.</div>
                  )}
                </div>
              </div>

              <div className="space-y-4">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-2 tabular-metrics">
                  Batch Results ({batchResults.length})
                </div>

                {batchResults.length === 0 && !isRunning && (
                  <div className="py-16 flex flex-col items-center justify-center border border-dashed border-slate-200 rounded-xl bg-white text-slate-500">
                    <Radio size={28} className="mb-3 text-slate-300" />
                    <p className="text-sm font-semibold text-slate-700">Batch pipeline ready</p>
                    <p className="text-xs text-slate-400 mt-1">
                      Review your JSON dataset on the left and click Run Batch Evaluation.
                    </p>
                  </div>
                )}

                {isRunning && batchResults.length === 0 && (
                  <div className="py-16 flex flex-col items-center justify-center border border-dashed border-slate-200 rounded-xl bg-white">
                    <Loader2 size={28} className="mb-3 text-indigo-600 animate-spin" />
                    <p className="text-sm font-semibold text-slate-700">Running Consensus Judges...</p>
                    <p className="text-xs text-slate-400 mt-1">Processing dataset rows sequentially.</p>
                  </div>
                )}

                {batchResults.map((res, index) => (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    key={index}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                  >
                    <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-6 h-6 rounded-full bg-slate-900 text-white flex items-center justify-center text-xs font-mono font-bold shrink-0 tabular-metrics">
                          {index + 1}
                        </span>
                        <div className="text-xs font-medium text-slate-800 truncate">
                          {Object.entries(res.input || {})
                            .map(([k, v]) => `${k}: "${String(v).slice(0, 40)}${String(v).length > 40 ? '...' : ''}"`)
                            .join(' · ') || 'Default input'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {res.verdict?.cached && (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-semibold flex items-center gap-1">
                            <Zap size={10} /> Cached
                          </span>
                        )}
                        {res.verdict?.tiebreakerApplied && (
                          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-semibold flex items-center gap-1">
                            <Scale size={10} /> Tiebreaker
                          </span>
                        )}
                        <span
                          className={cn(
                            'px-2.5 py-1 rounded text-xs font-semibold',
                            res.verdict?.winner === 'Tie'
                              ? 'bg-slate-200 text-slate-700'
                              : 'bg-indigo-600 text-white'
                          )}
                        >
                          {res.verdict?.winner === 'Tie' ? 'Tie' : `Variant ${res.verdict?.winner}`}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                      {['A', 'B'].map((variantKey) => (
                        <div key={variantKey} className="p-4 space-y-2">
                          <div className="flex justify-between items-center text-xs font-semibold">
                            <span className="text-slate-500">Variant {variantKey}</span>
                            {res.verdict?.winner === variantKey && (
                              <span className="text-emerald-700 font-bold">Winner</span>
                            )}
                          </div>
                          <div className="text-xs leading-relaxed text-slate-700 bg-slate-50 p-3 rounded-lg border border-slate-100 max-h-48 overflow-y-auto">
                            {res.results[variantKey] || 'No output'}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="px-5 py-3 bg-slate-900 text-slate-300 text-xs font-mono flex flex-wrap justify-between items-center gap-2 tabular-metrics">
                      <div className="flex items-center gap-4">
                        <span>
                          Confidence: <strong className="text-indigo-400">{Math.round((res.verdict?.confidence || 0) * 100)}%</strong>
                        </span>
                        <span>
                          Tally: A({res.verdict?.majority_vote_tally?.A || 0}) B({res.verdict?.majority_vote_tally?.B || 0}) Tie({res.verdict?.majority_vote_tally?.Tie || 0})
                        </span>
                      </div>
                      <div className="text-slate-400 truncate max-w-md font-sans">
                        {res.verdict?.reasoning?.slice(0, 100)}...
                      </div>
                    </div>
                  </motion.div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Protocol Summary */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="lab-card bg-slate-50">
                  <div className="grid-header mb-1.5">Hypothesis</div>
                  <p className="text-xs italic text-slate-600 leading-relaxed">"{selectedCard.hypothesis}"</p>
                </div>
                <div className="lab-card bg-slate-50">
                  <div className="grid-header mb-1.5">Independent Variable</div>
                  <p className="text-xs font-semibold text-slate-900 capitalize">
                    {String(selectedCard.independent_variable).replace(/_/g, ' ')}
                  </p>
                </div>
                <div className="lab-card bg-slate-50">
                  <div className="grid-header mb-1.5">Pipeline Status</div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    {isRunning && <Loader2 size={14} className="animate-spin text-indigo-600" />}
                    {!isRunning && step === 'COMPLETED' && <CheckCircle2 size={14} className="text-emerald-600" />}
                    <span>
                      {step === 'IDLE' && 'Ready'}
                      {step === 'EXECUTING' && 'Generating variant outputs...'}
                      {step === 'EVALUATING' && 'Scoring with consensus judges...'}
                      {step === 'COMPLETED' && 'Completed'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Outputs Comparison */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {selectedCard.variants.map((v) => (
                  <div
                    key={v.id}
                    className={cn(
                      'flex flex-col bg-white rounded-xl border overflow-hidden transition-colors',
                      outputs[v.id] ? 'border-slate-200' : 'border-slate-200/70',
                      verdict?.winner === v.id && 'ring-2 ring-indigo-500 border-indigo-500'
                    )}
                  >
                    <div
                      className={cn(
                        'px-4 py-3 border-b flex justify-between items-center',
                        verdict?.winner === v.id ? 'bg-indigo-50 border-indigo-100' : 'bg-slate-50 border-slate-200'
                      )}
                    >
                      <span className="text-xs font-bold text-slate-800">
                        Variant {v.id}: {v.label}
                      </span>
                      {verdict?.winner === v.id && (
                        <span className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[11px] font-semibold">
                          Winner
                        </span>
                      )}
                    </div>
                    <div className="p-5 min-h-[260px] max-h-[480px] overflow-y-auto text-sm leading-relaxed text-slate-700 prose prose-slate prose-sm max-w-none custom-scrollbar">
                      {outputs[v.id] ? (
                        <ReactMarkdown>{outputs[v.id]}</ReactMarkdown>
                      ) : (
                        <div className="h-full py-16 flex flex-col items-center justify-center text-slate-400">
                          {isRunning ? <Loader2 size={22} className="mb-2 animate-spin text-indigo-600" /> : null}
                          <p className="text-xs font-medium">
                            {isRunning ? 'Generating response...' : 'Awaiting evaluation run'}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Consensus Verdict */}
              {verdict && (
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="bg-slate-900 rounded-xl overflow-hidden border border-slate-800 shadow-lg"
                >
                  <div className="p-6 sm:p-8 border-b border-slate-800">
                    <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                            Consensus Verdict
                          </span>
                          {verdict.cached && (
                            <span className="px-2 py-0.5 rounded bg-emerald-900/80 text-emerald-300 border border-emerald-500/40 text-[11px] font-semibold flex items-center gap-1">
                              <Zap size={11} /> Cached
                            </span>
                          )}
                          {verdict.isMock && (
                            <span className="px-2 py-0.5 rounded bg-amber-900/80 text-amber-300 border border-amber-500/40 text-[11px] font-semibold flex items-center gap-1">
                              <Cpu size={11} /> Offline Simulation
                            </span>
                          )}
                          {verdict.tiebreakerApplied && (
                            <span className="px-2 py-0.5 rounded bg-indigo-900/80 text-indigo-300 border border-indigo-500/40 text-[11px] font-semibold flex items-center gap-1">
                              <Scale size={11} /> Tiebreaker: {verdict.tiebreakerApplied.resolvedBy}
                            </span>
                          )}
                        </div>
                        <div className="text-3xl font-bold text-white tracking-tight">
                          {verdict.winner === 'Tie' ? 'Tie (Equilibrium)' : `Variant ${verdict.winner}`}
                        </div>
                      </div>
                      <div className="sm:text-right tabular-metrics">
                        <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">
                          Inter-Rater Reliability
                        </div>
                        <div className="text-2xl font-bold text-indigo-400">
                          {((verdict.inter_rater_reliability || 0) * 100).toFixed(0)}%
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 border-b border-slate-800">
                    <div className="p-6 border-b md:border-b-0 md:border-r border-slate-800">
                      <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Rationale</div>
                      <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">{verdict.reasoning}</p>
                    </div>
                    <div className="p-6 border-b md:border-b-0 md:border-r border-slate-800 tabular-metrics">
                      <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">
                        Vote Tally & Confidence
                      </div>
                      <div className="space-y-3">
                        <div className="flex justify-between text-xs text-slate-300 font-mono">
                          <span>A: {verdict.majority_vote_tally?.A ?? 0}</span>
                          <span>B: {verdict.majority_vote_tally?.B ?? 0}</span>
                          <span>Tie: {verdict.majority_vote_tally?.Tie ?? 0}</span>
                        </div>
                        {['A', 'B'].map((vId) => (
                          <div key={vId} className="space-y-1">
                            <div className="flex justify-between text-xs font-medium text-slate-400">
                              <span>Variant {vId}</span>
                              <span>{((verdict.confidence || 0) * 100).toFixed(0)}%</span>
                            </div>
                            <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                              <div
                                className={cn('h-full', verdict.winner === vId ? 'bg-indigo-500' : 'bg-slate-600')}
                                style={{ width: `${(verdict.confidence || 0) * 100}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="p-6">
                      <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                        Signals & Bias Flags
                      </div>
                      <div className="space-y-2">
                        {verdict.bias_flags?.map((f: string) => (
                          <div
                            key={f}
                            className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 text-xs font-medium"
                          >
                            <AlertTriangle size={12} className="shrink-0" /> {f}
                          </div>
                        ))}
                        {!verdict.bias_flags?.length && (
                          <div className="text-xs text-slate-500">No bias anomalies detected.</div>
                        )}
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
