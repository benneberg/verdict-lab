import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';

const { mockGenerateContent } = vi.hoisted(() => ({
  mockGenerateContent: vi.fn(),
}));

vi.mock('@google/genai', async () => {
  const actual = await vi.importActual<typeof import('@google/genai')>('@google/genai');
  return {
    ...actual,
    GoogleGenAI: vi.fn().mockImplementation(function GoogleGenAIMock() {
      return {
        models: {
          generateContent: mockGenerateContent,
        },
      };
    }),
  };
});

import { app } from '../../server.js';
import { evalCache } from '../server/evalCache.js';

describe('Express API Gateway Integration Tests', () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    evalCache.clear();
    mockGenerateContent.mockReset();
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    if (originalGeminiKey !== undefined) {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  });

  describe('GET /api/health', () => {
    it('should return 200 OK with server status and cache telemetry', async () => {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('status', 'ok');
      expect(res.body).toHaveProperty('cacheSize');
      expect(res.body).toHaveProperty('cacheBackend', 'memory');
      expect(res.body).toHaveProperty('redisConnected', false);
    });
  });

  describe('POST /api/evaluate — Input Validation & Error Handling', () => {
    it('should return 400 when body is missing or empty', async () => {
      const res = await request(app).post('/api/evaluate').send({});
      expect(res.status).toBe(400);
      expect(res.body).toHaveProperty('error');
      expect(res.body.error).toContain('variantA is required');
    });

    it('should return 400 when variantA is missing or whitespace', async () => {
      const res = await request(app)
        .post('/api/evaluate')
        .send({
          variantA: '   ',
          variantB: 'Valid variant B output',
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('variantA is required');
    });

    it('should return 400 when variantB is missing', async () => {
      const res = await request(app)
        .post('/api/evaluate')
        .send({
          variantA: 'Valid variant A output',
          variantB: '',
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('variantB is required');
    });

    it('should return 400 when variantA exceeds 50,000 characters', async () => {
      const longText = 'A'.repeat(50001);
      const res = await request(app)
        .post('/api/evaluate')
        .send({
          variantA: longText,
          variantB: 'Valid variant B',
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('exceeds maximum character limit');
    });

    it('should return 400 when rubric contains invalid structure', async () => {
      const res = await request(app)
        .post('/api/evaluate')
        .send({
          variantA: 'Valid variant A',
          variantB: 'Valid variant B',
          rubric: {
            Accuracy: 'invalid-structure' as any,
          },
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Invalid rubric structure');
    });

    it('should return 400 when tiebreakerStrategy is invalid', async () => {
      const res = await request(app)
        .post('/api/evaluate')
        .send({
          variantA: 'Valid variant A',
          variantB: 'Valid variant B',
          tiebreakerStrategy: 'random_coin_flip',
        });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Invalid tiebreakerStrategy');
    });
  });

  describe('POST /api/inference — Input Validation', () => {
    it('should return 400 when prompt is empty', async () => {
      const res = await request(app).post('/api/inference').send({ prompt: '' });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('prompt is required');
    });

    it('should return 400 when prompt exceeds 50,000 characters', async () => {
      const longPrompt = 'P'.repeat(50001);
      const res = await request(app).post('/api/inference').send({ prompt: longPrompt });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('exceeds maximum character limit');
    });
  });

  describe('Offline / Mock Evaluation Mode', () => {
    it('should execute deterministic evaluation in mock mode with complete schema', async () => {
      const payload = {
        variantA: 'Brief and structured response with key takeaways:\n- Feature 1\n- Feature 2',
        variantB: 'An overly verbose paragraph that wanders off topic and lacks structured points.',
        hypothesis: 'Bullet points improve readability and user comprehension.',
        rubric: {
          Conciseness: { max: 10, weight: 0.6 },
          Clarity: { max: 10, weight: 0.4 },
        },
        models: ['gemini-3.5-flash'],
        mockMode: true,
      };

      const res = await request(app).post('/api/evaluate').send(payload);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('winner');
      expect(['A', 'B', 'Tie']).toContain(res.body.winner);
      expect(res.body).toHaveProperty('confidence');
      expect(res.body).toHaveProperty('majority_vote_tally');
      expect(res.body).toHaveProperty('scores');
      expect(res.body.scores).toHaveProperty('A');
      expect(res.body.scores).toHaveProperty('B');
      expect(res.body).toHaveProperty('reasoning');
      expect(res.body.isMock).toBe(true);
    });

    it('should support mock mode via X-Mock-Mode request header', async () => {
      const payload = {
        variantA: 'Candidate A response',
        variantB: 'Candidate B response',
        hypothesis: 'Header test',
      };

      const res = await request(app)
        .post('/api/evaluate')
        .set('X-Mock-Mode', 'true')
        .send(payload);

      expect(res.status).toBe(200);
      expect(res.body.isMock).toBe(true);
    });

    it('should generate simulated inference text in mock mode', async () => {
      const res = await request(app)
        .post('/api/inference')
        .send({
          prompt: 'Explain quantum computing in one sentence.',
          systemInstruction: 'You are a physicist.',
          mockMode: true,
        });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('text');
      expect(res.body.text).toContain('Simulation / Offline Mode');
      expect(res.body.isMock).toBe(true);
    });
  });

  describe('Live @google/genai SDK Integration & Error Branches (Mocked SDK)', () => {
    it('should return 500 when GEMINI_API_KEY is missing in live evaluation mode', async () => {
      const res = await request(app)
        .post('/api/evaluate')
        .send({
          variantA: 'Live candidate A',
          variantB: 'Live candidate B',
          mockMode: false,
        });

      expect(res.status).toBe(500);
      expect(res.body.error).toContain('No API key configured');
      expect(mockGenerateContent).not.toHaveBeenCalled();
    });

    it('should return 500 when GEMINI_API_KEY is missing in live inference mode', async () => {
      const res = await request(app)
        .post('/api/inference')
        .send({
          prompt: 'Summarize recent AI safety benchmarks.',
          mockMode: false,
        });

      expect(res.status).toBe(500);
      expect(res.body.error).toContain('No API key configured');
    });

    it('should aggregate multi-judge consensus and normalize scores in live mode', async () => {
      process.env.GEMINI_API_KEY = 'test-live-key';

      mockGenerateContent
        .mockResolvedValueOnce({
          text: JSON.stringify({
            winner: 'A',
            confidence: 0.9,
            scores: { A: { accuracy: 9 }, B: { accuracy: 6 } },
            bias_flags: ['Verbosity Checked'],
            reasoning: 'Variant A answered directly.',
          }),
        })
        .mockResolvedValueOnce({
          text: JSON.stringify({
            winner: 'A',
            confidence: 0.85,
            scores: { A: { accuracy: 8 }, B: { accuracy: 7 } },
            bias_flags: [],
            reasoning: 'Variant A had better structure.',
          }),
        });

      const res = await request(app)
        .post('/api/evaluate')
        .send({
          variantA: 'Clear answer A',
          variantB: 'Vague answer B',
          hypothesis: 'Direct answers outperform vague ones',
          rubric: { accuracy: { max: 10, weight: 1 } },
          models: ['gemini-3.5-flash', 'gemini-2.5-flash'],
        });

      expect(res.status).toBe(200);
      expect(mockGenerateContent).toHaveBeenCalledTimes(2);
      expect(res.body.winner).toBe('A');
      expect(res.body.isMock).toBe(false);
      expect(res.body.majority_vote_tally).toEqual({ A: 2, B: 0, Tie: 0 });
      expect(res.body.scores.A.accuracy).toBe(8.5);
      expect(res.body.scores.B.accuracy).toBe(6.5);
      expect(res.body.bias_flags).toContain('Verbosity Checked');
      expect(res.body.reasoning).toContain('[Judge gemini-3.5-flash]');
      expect(res.body.reasoning).toContain('[Judge gemini-2.5-flash]');
    });

    it('should succeed with partial consensus when one judge rejects and another succeeds', async () => {
      process.env.GEMINI_API_KEY = 'test-live-key';

      mockGenerateContent
        .mockRejectedValueOnce(new Error('Upstream timeout from judge 1'))
        .mockResolvedValueOnce({
          text: JSON.stringify({
            winner: 'B',
            confidence: 0.92,
            scores: { A: { clarity: 6 }, B: { clarity: 9 } },
            bias_flags: [],
            reasoning: 'Variant B is cleaner.',
          }),
        });

      const res = await request(app)
        .post('/api/evaluate')
        .send({
          variantA: 'Response A',
          variantB: 'Response B',
          rubric: { clarity: { max: 10, weight: 1 } },
          models: ['gemini-3.5-flash', 'gemini-2.5-flash'],
        });

      expect(res.status).toBe(200);
      expect(res.body.winner).toBe('B');
      expect(res.body.judges).toEqual(['gemini-2.5-flash']);
      expect(res.body.majority_vote_tally).toEqual({ A: 0, B: 1, Tie: 0 });
    });

    it('should return 502 when all evaluation judges fail', async () => {
      process.env.GEMINI_API_KEY = 'test-live-key';
      mockGenerateContent.mockRejectedValue(new Error('503 Service Unavailable'));

      const res = await request(app)
        .post('/api/evaluate')
        .send({
          variantA: 'Response A',
          variantB: 'Response B',
          models: ['gemini-3.5-flash', 'gemini-2.5-flash'],
        });

      expect(res.status).toBe(502);
      expect(res.body.error).toContain('unable to reach a decision');
    });

    it('should preserve Tie under keep_tie and resolve deadlocks under weighted_rubric and escalate_pro', async () => {
      process.env.GEMINI_API_KEY = 'test-live-key';

      const splitResponses = () => {
        mockGenerateContent
          .mockResolvedValueOnce({
            text: JSON.stringify({
              winner: 'A',
              confidence: 0.7,
              scores: { A: { accuracy: 7, clarity: 6 }, B: { accuracy: 8, clarity: 9 } },
              bias_flags: [],
              reasoning: 'Judge 1 leaned A.',
            }),
          })
          .mockResolvedValueOnce({
            text: JSON.stringify({
              winner: 'B',
              confidence: 0.8,
              scores: { A: { accuracy: 7, clarity: 6 }, B: { accuracy: 9, clarity: 9 } },
              bias_flags: [],
              reasoning: 'Judge 2 leaned B.',
            }),
          });
      };

      const basePayload = {
        variantA: 'Split candidate A',
        variantB: 'Split candidate B',
        rubric: {
          accuracy: { max: 10, weight: 2 },
          clarity: { max: 10, weight: 1 },
        },
        models: ['gemini-3.5-flash', 'gemini-2.5-flash'],
      };

      // 1. keep_tie preserves Tie
      splitResponses();
      const keepRes = await request(app)
        .post('/api/evaluate')
        .send({ ...basePayload, tiebreakerStrategy: 'keep_tie' });

      expect(keepRes.status).toBe(200);
      expect(keepRes.body.winner).toBe('Tie');
      expect(keepRes.body.tiebreakerApplied).toBeUndefined();

      // 2. weighted_rubric breaks tie cleanly without triggering cache from keep_tie
      splitResponses();
      const weightedRes = await request(app)
        .post('/api/evaluate')
        .send({ ...basePayload, tiebreakerStrategy: 'weighted_rubric' });

      expect(weightedRes.status).toBe(200);
      expect(weightedRes.header['x-cache']).toBe('MISS');
      expect(weightedRes.body.winner).toBe('B');
      expect(weightedRes.body.tiebreakerApplied).toMatchObject({
        strategy: 'weighted_rubric',
        resolvedBy: 'Weighted Rubric Score Delta',
        originalTally: { A: 1, B: 1, Tie: 0 },
      });

      // 3. escalate_pro invokes Pro judge to resolve deadlock
      splitResponses();
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          winner: 'A',
          confidence: 0.95,
          scores: { A: { accuracy: 9, clarity: 9 }, B: { accuracy: 8, clarity: 8 } },
          bias_flags: ['Tiebreak Arbiter'],
          reasoning: 'Pro escalation judged Variant A more faithful to constraints.',
        }),
      });

      const escalateRes = await request(app)
        .post('/api/evaluate')
        .send({ ...basePayload, tiebreakerStrategy: 'escalate_pro' });

      expect(escalateRes.status).toBe(200);
      expect(mockGenerateContent).toHaveBeenLastCalledWith(
        expect.objectContaining({
          model: 'gemini-3.1-pro-preview',
        })
      );
      expect(escalateRes.body.winner).toBe('A');
      expect(escalateRes.body.judges).toContain('gemini-3.1-pro-preview');
      expect(escalateRes.body.tiebreakerApplied).toMatchObject({
        strategy: 'escalate_pro',
        originalTally: { A: 1, B: 1, Tie: 0 },
      });
    });

    it('should execute live /api/inference with allowlisted hyperparameters and handle SDK failures', async () => {
      process.env.GEMINI_API_KEY = 'test-live-key';

      mockGenerateContent.mockResolvedValueOnce({
        text: 'Quantum bits utilize superposition and entanglement.',
      });

      const okRes = await request(app)
        .post('/api/inference')
        .send({
          prompt: 'Explain qubits concisely.',
          systemInstruction: 'Be concise.',
          config: {
            model: 'gemini-3.5-flash',
            temperature: 0.3,
            topP: 0.9,
            maxOutputTokens: 256,
            unsafeArbitraryFlag: 'should-be-stripped',
          },
        });

      expect(okRes.status).toBe(200);
      expect(okRes.body.isMock).toBe(false);
      expect(okRes.body.text).toContain('Quantum bits');

      const passedCall = mockGenerateContent.mock.calls[0][0];
      expect(passedCall.config).toEqual({
        systemInstruction: 'Be concise.',
        temperature: 0.3,
        topP: 0.9,
        maxOutputTokens: 256,
      });
      expect(passedCall.config).not.toHaveProperty('unsafeArbitraryFlag');

      mockGenerateContent.mockRejectedValueOnce(new Error('Quota exceeded'));
      const errRes = await request(app)
        .post('/api/inference')
        .send({ prompt: 'Explain qubits concisely.' });

      expect(errRes.status).toBe(500);
      expect(errRes.body.error).toContain('error occurred during inference generation');
    });
  });

  describe('Evaluation Cache Layer & Telemetry', () => {
    const testPayload = {
      variantA: 'Deterministic output for caching test A',
      variantB: 'Deterministic output for caching test B',
      hypothesis: 'Cache verification',
      rubric: {
        Quality: { max: 10, weight: 1.0 },
      },
      mockMode: true,
    };

    it('should return X-Cache: MISS on first call and X-Cache: HIT on second identical call', async () => {
      const res1 = await request(app).post('/api/evaluate').send(testPayload);

      expect(res1.status).toBe(200);
      expect(res1.header['x-cache']).toBe('MISS');
      expect(res1.body.cached).toBe(false);

      const res2 = await request(app).post('/api/evaluate').send(testPayload);

      expect(res2.status).toBe(200);
      expect(res2.header['x-cache']).toBe('HIT');
      expect(res2.body.cached).toBe(true);
      expect(res2.body.winner).toBe(res1.body.winner);
    });

    it('should bypass cache when X-Bypass-Cache header is present', async () => {
      await request(app).post('/api/evaluate').send(testPayload);

      const res = await request(app)
        .post('/api/evaluate')
        .set('X-Bypass-Cache', 'true')
        .send(testPayload);

      expect(res.status).toBe(200);
      expect(res.header['x-cache']).toBe('MISS');
      expect(res.body.cached).toBe(false);
    });

    it('should expose telemetry on GET /api/cache/stats and allow clearing', async () => {
      await request(app).post('/api/evaluate').send(testPayload);
      await request(app).post('/api/evaluate').send(testPayload);

      const statsRes = await request(app).get('/api/cache/stats');
      expect(statsRes.status).toBe(200);
      expect(statsRes.body.hits).toBeGreaterThanOrEqual(1);
      expect(statsRes.body.size).toBeGreaterThanOrEqual(1);
      expect(statsRes.body.backend).toBe('memory');

      const clearRes = await request(app).post('/api/cache/clear');
      expect(clearRes.status).toBe(200);
      expect(clearRes.body.stats.size).toBe(0);
    });

    it('should gracefully retain memory backend when Redis URL is empty or disabled', () => {
      evalCache.configureRedis('');
      const stats = evalCache.getStats();
      expect(stats.backend).toBe('memory');
      expect(stats.redisConnected).toBe(false);
    });
  });

  describe('GET /api/leaderboard & Reverse Proxy Headers', () => {
    it('should return 200 OK with aggregated leaderboard stats without permission errors', async () => {
      await request(app)
        .post('/api/evaluate')
        .send({
          variantA: 'Concise structured summary',
          variantB: 'Verbose unstructured text',
          models: ['gemini-3.5-flash'],
          mockMode: true,
        });

      const res = await request(app).get('/api/leaderboard');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThanOrEqual(1);
      expect(res.body[0]).toHaveProperty('modelName');
      expect(res.body[0]).toHaveProperty('winRate');
    });

    it('should safely accept X-Forwarded-For and Forwarded proxy headers', async () => {
      const res = await request(app)
        .get('/api/health')
        .set('X-Forwarded-For', '203.0.113.42')
        .set('Forwarded', 'for=203.0.113.42;proto=https');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
    });
  });
});
