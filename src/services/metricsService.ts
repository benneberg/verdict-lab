import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';

export interface ModelStats {
  modelName: string;
  totalEvaluations: number;
  wins: number;
  losses: number;
  ties: number;
  winRate: number;
  averageConfidence: number;
  peakConfidence: number;
}

interface RawStatAcc {
  wins: number;
  losses: number;
  ties: number;
  totalConf: number;
  maxConf: number;
  count: number;
}

function accumulateModelStat(
  statsMap: Record<string, RawStatAcc>,
  model: string,
  winner: string | undefined,
  confidence: number
) {
  if (!model) return;
  if (!statsMap[model]) {
    statsMap[model] = { wins: 0, losses: 0, ties: 0, totalConf: 0, maxConf: 0, count: 0 };
  }
  const stats = statsMap[model];
  stats.count++;
  stats.totalConf += confidence;
  if (confidence > stats.maxConf) stats.maxConf = confidence;

  if (winner === 'Tie') {
    stats.ties++;
  } else if (winner === 'A' || winner === 'B') {
    stats.wins++;
  }
}

export async function calculateLeaderboardStats(): Promise<ModelStats[]> {
  const statsMap: Record<string, RawStatAcc> = {};

  // 1. Aggregate authenticated user's own Firestore experiments (enforced by firestore.rules)
  if (auth.currentUser) {
    try {
      const q = query(
        collection(db, 'experiments'),
        where('ownerId', '==', auth.currentUser.uid),
        limit(200)
      );
      const snapshot = await getDocs(q);
      snapshot.docs.forEach((docSnap) => {
        const exp = docSnap.data();
        const winner = exp.verdict?.winner;
        const confidence = Number(exp.verdict?.confidence) || 0;
        const judges = Array.isArray(exp.judges) ? exp.judges : [];
        judges.forEach((model: string) => {
          accumulateModelStat(statsMap, model, winner, confidence);
        });
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'experiments');
    }
  }

  // 2. Also fetch anonymized server-side session stats if API gateway is available
  try {
    const response = await fetch('/api/leaderboard');
    if (response.ok) {
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const serverStats: ModelStats[] = await response.json();
        if (Array.isArray(serverStats)) {
          serverStats.forEach((s) => {
            if (!statsMap[s.modelName]) {
              statsMap[s.modelName] = {
                wins: s.wins,
                losses: s.losses,
                ties: s.ties,
                totalConf: s.averageConfidence * s.totalEvaluations,
                maxConf: s.peakConfidence,
                count: s.totalEvaluations,
              };
            }
          });
        }
      }
    }
  } catch {
    // Gracefully ignore network errors on static hosts (e.g. GitHub Pages)
  }

  return Object.entries(statsMap)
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
}

