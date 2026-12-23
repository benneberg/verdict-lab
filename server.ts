import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import helmet from "helmet";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { evalCache, type TiebreakerStrategy } from "./src/server/evalCache.js";
import { generateMockEvaluation, generateMockInference } from "./src/server/mockEngine.js";

dotenv.config();

export const app = express();
const PORT = 3000;

const VALID_TIEBREAKERS: TiebreakerStrategy[] = ["keep_tie", "weighted_rubric", "escalate_pro"];
const ESCALATION_JUDGE_MODEL = "gemini-3.1-pro-preview";

// Trust the first reverse proxy hop (e.g. Cloud Run / Envoy) so req.ip reflects X-Forwarded-For
app.set("trust proxy", 1);

function logEvent(level: "INFO" | "WARN" | "ERROR", message: string, metadata: Record<string, any> = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...metadata,
  };
  console.log(JSON.stringify(entry));
}

function createGenAIClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

// Configure Helmet security headers
app.use(
  helmet({
    contentSecurityPolicy: false, // Allows Vite development workflow and embedded iframe preview
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    xFrameOptions: false, // Required for preview iframe rendering
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  })
);

// Restrict request payload size
app.use(express.json({ limit: "1mb" }));

// Rate limiting middleware (skip in test environment)
const isTestEnv = process.env.NODE_ENV === "test" || process.env.VITEST === "true";

function extractClientIp(req: express.Request): string {
  if (req.ip && req.ip !== req.socket?.remoteAddress) {
    return req.ip;
  }
  const forwarded = req.headers.forwarded;
  if (typeof forwarded === "string") {
    const match = forwarded.match(/for=(?:"?\[?([^;\],"]+)\]?"?)/i);
    if (match && match[1] && match[1] !== "unknown" && !match[1].startsWith("_")) {
      const candidate = match[1].trim();
      const colonCount = (candidate.match(/:/g) || []).length;
      return colonCount === 1 ? candidate.replace(/:\d+$/, "") : candidate;
    }
  }
  return req.ip || req.socket?.remoteAddress || "127.0.0.1";
}

const generalApiLimiter = isTestEnv
  ? (req: any, res: any, next: any) => next()
  : rateLimit({
      windowMs: 60 * 1000,
      max: 120,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(extractClientIp(req)),
      message: { error: "Too many requests. Please slow down and retry in a minute." },
    });

const aiEvaluationLimiter = isTestEnv
  ? (req: any, res: any, next: any) => next()
  : rateLimit({
      windowMs: 60 * 1000,
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(extractClientIp(req)),
      message: { error: "AI inference rate limit reached. Please wait a moment before running more evaluations." },
    });

app.use("/api/", generalApiLimiter);
app.use("/api/evaluate", aiEvaluationLimiter);
app.use("/api/inference", aiEvaluationLimiter);

// Health Check Endpoint
app.get("/api/health", async (req, res) => {
  const stats = await evalCache.getStatsAsync();
  res.json({
    status: "ok",
    environment: process.env.NODE_ENV || "development",
    hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    cacheSize: stats.size,
    cacheBackend: stats.backend,
    redisConnected: stats.redisConnected,
  });
});

// Cache Telemetry & Invalidation Endpoints
app.get("/api/cache/stats", async (req, res) => {
  const stats = await evalCache.getStatsAsync();
  res.json(stats);
});

app.post("/api/cache/clear", async (req, res) => {
  await evalCache.clearAsync();
  logEvent("INFO", "Evaluation cache cleared");
  const stats = await evalCache.getStatsAsync();
  res.json({ message: "Cache cleared successfully", stats });
});

// Anonymized in-memory model benchmark aggregator (populated by /api/evaluate)
interface ModelAggregate {
  wins: number;
  losses: number;
  ties: number;
  totalConf: number;
  maxConf: number;
  count: number;
}
const leaderboardStatsMap: Record<string, ModelAggregate> = {};

function recordLeaderboardEvaluation(judges: string[], winner: "A" | "B" | "Tie", confidence: number) {
  if (!Array.isArray(judges)) return;
  const safeConf = Number.isFinite(confidence) ? confidence : 0;
  judges.forEach((model) => {
    if (typeof model !== "string" || !model) return;
    if (!leaderboardStatsMap[model]) {
      leaderboardStatsMap[model] = { wins: 0, losses: 0, ties: 0, totalConf: 0, maxConf: 0, count: 0 };
    }
    const stats = leaderboardStatsMap[model];
    stats.count++;
    stats.totalConf += safeConf;
    if (safeConf > stats.maxConf) stats.maxConf = safeConf;
    if (winner === "Tie") {
      stats.ties++;
    } else if (winner === "A" || winner === "B") {
      stats.wins++;
    }
  });
}

// Input validation helper for evaluate request
function validateEvaluateBody(body: any): { valid: boolean; error?: string } {
  if (!body || typeof body !== "object") {
    return { valid: false, error: "Request body must be a JSON object" };
  }
  const { variantA, variantB, rubric, hypothesis, tiebreakerStrategy } = body;

  if (typeof variantA !== "string" || variantA.trim().length === 0) {
    return { valid: false, error: "variantA is required and must be a non-empty string" };
  }
  if (variantA.length > 50000) {
    return { valid: false, error: "variantA exceeds maximum character limit of 50,000" };
  }

  if (typeof variantB !== "string" || variantB.trim().length === 0) {
    return { valid: false, error: "variantB is required and must be a non-empty string" };
  }
  if (variantB.length > 50000) {
    return { valid: false, error: "variantB exceeds maximum character limit of 50,000" };
  }

  if (hypothesis && (typeof hypothesis !== "string" || hypothesis.length > 5000)) {
    return { valid: false, error: "hypothesis must be a string up to 5,000 characters" };
  }

  if (tiebreakerStrategy !== undefined && !VALID_TIEBREAKERS.includes(tiebreakerStrategy)) {
    return {
      valid: false,
      error: `Invalid tiebreakerStrategy. Must be one of: ${VALID_TIEBREAKERS.join(", ")}`,
    };
  }

  if (rubric && typeof rubric === "object") {
    const keys = Object.keys(rubric);
    if (keys.length > 15) {
      return { valid: false, error: "rubric cannot contain more than 15 metrics" };
    }
    for (const key of keys) {
      const metric = rubric[key];
      if (typeof metric !== "object" || metric === null || typeof metric.max !== "number" || typeof metric.weight !== "number") {
        return { valid: false, error: `Invalid rubric structure for metric: ${key}` };
      }
    }
  }

  return { valid: true };
}

// Input validation helper for inference request
function validateInferenceBody(body: any): { valid: boolean; error?: string } {
  if (!body || typeof body !== "object") {
    return { valid: false, error: "Request body must be a JSON object" };
  }
  const { prompt, systemInstruction } = body;

  if (typeof prompt !== "string" || prompt.trim().length === 0) {
    return { valid: false, error: "prompt is required and must be a non-empty string" };
  }
  if (prompt.length > 50000) {
    return { valid: false, error: "prompt exceeds maximum character limit of 50,000" };
  }

  if (systemInstruction && (typeof systemInstruction !== "string" || systemInstruction.length > 15000)) {
    return { valid: false, error: "systemInstruction must be a string up to 15,000 characters" };
  }

  return { valid: true };
}

function computeWeightedRubricTotals(
  avgScores: { A: Record<string, number>; B: Record<string, number> },
  rubric: Record<string, { max?: number; weight?: number }> = {}
): { totalA: number; totalB: number } {
  const rubricKeys = Object.keys(rubric || {});
  if (rubricKeys.length === 0) {
    const sumA = Object.values(avgScores.A).reduce((s, n) => s + (Number(n) || 0), 0);
    const sumB = Object.values(avgScores.B).reduce((s, n) => s + (Number(n) || 0), 0);
    return { totalA: sumA, totalB: sumB };
  }

  let totalA = 0;
  let totalB = 0;
  let totalWeight = 0;
  for (const key of rubricKeys) {
    const cfg = rubric[key] || {};
    const max = cfg.max && cfg.max > 0 ? cfg.max : 10;
    const weight = cfg.weight && cfg.weight > 0 ? cfg.weight : 1;
    totalWeight += weight;
    totalA += ((Number(avgScores.A[key]) || 0) / max) * weight;
    totalB += ((Number(avgScores.B[key]) || 0) / max) * weight;
  }

  if (totalWeight > 0) {
    return { totalA: totalA / totalWeight, totalB: totalB / totalWeight };
  }
  return { totalA, totalB };
}

// API routes for Gemini invocation & consensus evaluation
app.post("/api/evaluate", async (req, res) => {
  try {
    const validation = validateEvaluateBody(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.error });
    }

    const {
      variantA,
      variantB,
      rubric,
      hypothesis,
      models = ["gemini-3.5-flash"],
      bypassCache = false,
      mockMode = false,
      tiebreakerStrategy = "keep_tie",
    } = req.body;

    const isMockRequested = mockMode || req.headers["x-mock-mode"] === "true" || req.query.mock === "true";
    const shouldBypassCache = bypassCache || req.headers["x-bypass-cache"] === "true";
    const apiKey = process.env.GEMINI_API_KEY;

    // 1. Check Evaluation Cache (Redis when connected, else in-memory LRU)
    const cacheKey = evalCache.generateKey({
      variantA,
      variantB,
      rubric,
      hypothesis,
      models,
      tiebreakerStrategy,
    });

    if (!shouldBypassCache) {
      const cachedResult = await evalCache.getAsync<Record<string, any>>(cacheKey);
      if (cachedResult) {
        res.setHeader("X-Cache", "HIT");
        return res.json({
          ...cachedResult,
          cached: true,
        });
      }
    }

    // 2. Handle Mock / Offline Mode
    if (isMockRequested || (!apiKey && req.headers["x-mock-fallback"] === "true")) {
      const mockResult = generateMockEvaluation({
        variantA,
        variantB,
        rubric,
        hypothesis,
        models,
        tiebreakerStrategy,
      });
      await evalCache.setAsync(cacheKey, mockResult);
      recordLeaderboardEvaluation(mockResult.judges, mockResult.winner, mockResult.confidence);
      res.setHeader("X-Cache", "MISS");
      return res.json({
        ...mockResult,
        cached: false,
      });
    }

    if (!apiKey) {
      logEvent("ERROR", "GEMINI_API_KEY missing from environment configuration");
      return res.status(500).json({
        error: "Evaluation engine is currently unavailable. No API key configured. Enable Mock Mode for offline demonstrations.",
      });
    }

    const ai = createGenAIClient(apiKey);

    const metricsList = Object.entries(rubric || {})
      .map(([k, v]: [string, any]) => `- ${k} (Max: ${v.max}, Weight: ${v.weight})`)
      .join("\n");

    const systemInstruction = `You are a bias-aware evaluation judge for AI behavior experiments (JDay Engine).
Your goal is to evaluate two AI responses (Variant A and Variant B) against a specific weighted rubric.

STRATEGY:
1. STYLE NORMALIZATION: Do not reward a variant simply because it matches your preferred writing style or length. Evaluate purely on the metric definitions.
2. POSITION BIAS: Be aware that you might favor the first response you read. Read both critically twice.
3. VERBOSITY BIAS: Do not give higher scores to longer answers if the content is fluff.

Hypothesis being tested: ${hypothesis || "Comparative Behavioral Assessment"}

Rubric:
${metricsList}

Respond ONLY with a JSON object following the schema.`;

    const prompt = `Variant A:
${variantA}

---
Variant B:
${variantB}

Evaluate these two variants based on the weighted rubric. Provide scores, a clear winner (considering weights), and detailed cross-model reasoning.`;

    const evaluationSchema = {
      type: Type.OBJECT,
      properties: {
        winner: { type: Type.STRING, enum: ["A", "B", "Tie"] },
        confidence: { type: Type.NUMBER },
        scores: {
          type: Type.OBJECT,
          properties: {
            A: { type: Type.OBJECT },
            B: { type: Type.OBJECT },
          },
          required: ["A", "B"],
        },
        bias_flags: { type: Type.ARRAY, items: { type: Type.STRING } },
        reasoning: { type: Type.STRING },
      },
      required: ["winner", "confidence", "scores", "bias_flags", "reasoning"],
    };

    const activeModels = (Array.isArray(models) && models.length > 0 ? models.slice(0, 3) : ["gemini-3.5-flash"]).map(
      (m: string) => {
        if (m.includes("1.5-pro") || m.includes("1.5-flash") || m === "gemini-pro") {
          return "gemini-3.1-pro-preview";
        }
        if (m === "gemini-3-flash-preview") {
          return "gemini-3.5-flash";
        }
        return m;
      }
    );

    logEvent("INFO", "Initiating evaluation judges", { judges: activeModels, tiebreakerStrategy });

    const judgePromises = activeModels.map(async (model: string) => {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: evaluationSchema as any,
          },
        });
        const parsed = JSON.parse(response.text || "{}");
        return { model, result: parsed };
      } catch (e: any) {
        logEvent("WARN", `Judge ${model} execution error`, { error: e?.message });
        return null;
      }
    });

    const rawEntries = (await Promise.all(judgePromises)).filter(
      (entry): entry is { model: string; result: any } => entry !== null
    );

    if (rawEntries.length === 0) {
      logEvent("ERROR", "All evaluation judges failed to return valid outputs");
      return res.status(502).json({ error: "The evaluation judges were unable to reach a decision. Please retry." });
    }

    // Aggregate results (Majority Vote & Score Averaging)
    const tally = { A: 0, B: 0, Tie: 0 };
    const avgScores: { A: Record<string, number>; B: Record<string, number> } = { A: {}, B: {} };
    const allBiasFlags = new Set<string>();
    const respondingModels: string[] = [];
    let compositeReasoning = "";

    rawEntries.forEach(({ model, result }) => {
      respondingModels.push(model);
      const rawWinner = result.winner === "A" || result.winner === "B" || result.winner === "Tie" ? result.winner : "Tie";
      tally[rawWinner]++;

      if (Array.isArray(result.bias_flags)) {
        result.bias_flags.forEach((f: string) => allBiasFlags.add(f));
      }
      compositeReasoning += `[Judge ${model}]: ${result.reasoning || "No reasoning provided."}\n\n`;

      ["A", "B"].forEach((v) => {
        const key = v as "A" | "B";
        if (result.scores && result.scores[key]) {
          Object.entries(result.scores[key]).forEach(([metric, score]) => {
            avgScores[key][metric] = (avgScores[key][metric] || 0) + Number(score);
          });
        }
      });
    });

    ["A", "B"].forEach((v) => {
      const key = v as "A" | "B";
      Object.keys(avgScores[key]).forEach((metric) => {
        avgScores[key][metric] = Number((avgScores[key][metric] / rawEntries.length).toFixed(2));
      });
    });

    let finalWinner: "A" | "B" | "Tie" = "Tie";
    if (tally.A > tally.B && tally.A > tally.Tie) finalWinner = "A";
    else if (tally.B > tally.A && tally.B > tally.Tie) finalWinner = "B";

    let tiebreakerApplied:
      | {
          strategy: TiebreakerStrategy;
          resolvedBy: string;
          originalTally: { A: number; B: number; Tie: number };
        }
      | undefined;

    // Configurable Tiebreaker Resolution when consensus yields a Tie
    if (finalWinner === "Tie" && tiebreakerStrategy !== "keep_tie") {
      const originalTally = { ...tally };

      if (tiebreakerStrategy === "weighted_rubric") {
        const { totalA, totalB } = computeWeightedRubricTotals(avgScores, rubric);
        if (totalA > totalB) {
          finalWinner = "A";
        } else if (totalB > totalA) {
          finalWinner = "B";
        }

        if (finalWinner !== "Tie") {
          tiebreakerApplied = {
            strategy: "weighted_rubric",
            resolvedBy: "Weighted Rubric Score Delta",
            originalTally,
          };
          compositeReasoning += `[Tiebreaker (Weighted Rubric)]: Split consensus resolved in favor of Variant ${finalWinner} (${totalA.toFixed(3)} vs ${totalB.toFixed(3)}).\n\n`;
        }
      } else if (tiebreakerStrategy === "escalate_pro") {
        try {
          logEvent("INFO", "Consensus yielded tie; invoking escalation judge", { model: ESCALATION_JUDGE_MODEL });
          const escalationResponse = await ai.models.generateContent({
            model: ESCALATION_JUDGE_MODEL,
            contents: prompt,
            config: {
              systemInstruction: `${systemInstruction}\n\nTIEBREAKER DIRECTIVE: Primary judges were deadlocked. Choose the single stronger variant ("A" or "B") unless quality is strictly indistinguishable.`,
              responseMimeType: "application/json",
              responseSchema: evaluationSchema as any,
            },
          });
          const escalationParsed = JSON.parse(escalationResponse.text || "{}");
          const escalatedWinner = escalationParsed.winner;
          if (escalatedWinner === "A" || escalatedWinner === "B") {
            finalWinner = escalatedWinner;
            tally[escalatedWinner]++;
            if (!respondingModels.includes(ESCALATION_JUDGE_MODEL)) {
              respondingModels.push(ESCALATION_JUDGE_MODEL);
            }
            if (Array.isArray(escalationParsed.bias_flags)) {
              escalationParsed.bias_flags.forEach((f: string) => allBiasFlags.add(f));
            }
            tiebreakerApplied = {
              strategy: "escalate_pro",
              resolvedBy: `${ESCALATION_JUDGE_MODEL} (Escalation Judge)`,
              originalTally,
            };
            compositeReasoning += `[Tiebreaker Judge (${ESCALATION_JUDGE_MODEL})]: ${escalationParsed.reasoning || `Resolved deadlock in favor of Variant ${escalatedWinner}.`}\n\n`;
          }
        } catch (escalationError: any) {
          logEvent("WARN", "Escalation tiebreaker judge failed; keeping consensus Tie", {
            error: escalationError?.message,
          });
        }
      }
    }

    const totalVotes = tally.A + tally.B + tally.Tie || rawEntries.length;
    const agreement = Number((Math.max(tally.A, tally.B, tally.Tie) / totalVotes).toFixed(4));

    const evaluationResult = {
      winner: finalWinner,
      confidence: agreement,
      majority_vote_tally: tally,
      scores: avgScores,
      bias_flags: Array.from(allBiasFlags),
      reasoning: compositeReasoning.trim(),
      inter_rater_reliability: agreement,
      judges: respondingModels,
      tiebreakerApplied,
      isMock: false,
    };

    await evalCache.setAsync(cacheKey, evaluationResult);
    recordLeaderboardEvaluation(respondingModels, finalWinner, agreement);
    res.setHeader("X-Cache", "MISS");

    logEvent("INFO", "Evaluation completed successfully", {
      winner: finalWinner,
      confidence: agreement,
      tiebreakerApplied: tiebreakerApplied?.strategy,
    });

    res.json({
      ...evaluationResult,
      cached: false,
    });
  } catch (error: any) {
    logEvent("ERROR", "Unhandled exception in /api/evaluate", { error: error?.message, stack: error?.stack });
    res.status(500).json({ error: "An unexpected error occurred during evaluation execution. Please retry." });
  }
});

app.post("/api/inference", async (req, res) => {
  try {
    const validation = validateInferenceBody(req.body);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.error });
    }

    const { prompt, systemInstruction, config = {}, mockMode = false } = req.body;
    const isMockRequested = mockMode || req.headers["x-mock-mode"] === "true" || req.query.mock === "true";
    const apiKey = process.env.GEMINI_API_KEY;

    if (isMockRequested || (!apiKey && req.headers["x-mock-fallback"] === "true")) {
      const mockText = generateMockInference(prompt, systemInstruction);
      return res.json({ text: mockText, isMock: true });
    }

    if (!apiKey) {
      logEvent("ERROR", "GEMINI_API_KEY missing from environment configuration");
      return res.status(500).json({
        error: "Inference service is currently unavailable. No API key configured. Enable Mock Mode for offline demonstrations.",
      });
    }

    const ai = createGenAIClient(apiKey);

    let model = config?.model || "gemini-3.5-flash";
    if (model.includes("1.5") || model === "gemini-pro" || model === "gemini-3-flash-preview") {
      model = "gemini-3.5-flash";
    }

    const safeConfig: Record<string, any> = {
      systemInstruction: typeof systemInstruction === "string" ? systemInstruction : undefined,
    };
    if (typeof config?.temperature === "number") safeConfig.temperature = config.temperature;
    if (typeof config?.topP === "number") safeConfig.topP = config.topP;
    if (typeof config?.topK === "number") safeConfig.topK = config.topK;
    if (typeof config?.maxOutputTokens === "number") safeConfig.maxOutputTokens = config.maxOutputTokens;

    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: safeConfig,
    });

    res.json({ text: response.text || "", isMock: false });
  } catch (error: any) {
    logEvent("ERROR", "Unhandled exception in /api/inference", { error: error?.message });
    res.status(500).json({ error: "An error occurred during inference generation. Please retry." });
  }
});

// Anonymized Server-Side Leaderboard Aggregation Endpoint
app.get("/api/leaderboard", (req, res) => {
  const result = Object.entries(leaderboardStatsMap)
    .map(([model, s]) => ({
      modelName: model,
      totalEvaluations: s.count,
      wins: s.wins,
      losses: s.losses,
      ties: s.ties,
      winRate: s.count > 0 ? (s.wins / s.count) * 100 : 0,
      averageConfidence: s.count > 0 ? s.totalConf / s.count : 0,
      peakConfidence: s.maxConf,
    }))
    .sort((a, b) => b.winRate - a.winRate);

  res.json(result);
});

// Start express server with Vite integrated when running standalone
export async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  return app.listen(PORT, "0.0.0.0", () => {
    logEvent("INFO", `Server running on http://localhost:${PORT}`);
  });
}

// Automatically start server unless running in test suite
if (process.env.NODE_ENV !== "test" && process.env.VITEST !== "true") {
  startServer();
}
