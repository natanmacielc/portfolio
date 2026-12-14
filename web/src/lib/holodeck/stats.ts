// What GET /api/holodeck/stats answers (HolodeckStats in the API), for the control room. Every number comes from the
// traces the turns leave in S3; a null is "not measured" (no turns of that kind in the window).
import type { Scene } from './scene';

export interface TraceTurn {
  n: number;
  status: 'open' | 'done' | 'failed' | 'abandoned';
  startedAt: number;
  /** The request after the public filter, or absent when the filter hid it. */
  request?: string;
  hidden: boolean;
  toolCalls: number;
  blocked: number;
  checkScore?: number;
  checkScoreAfter?: number;
  fixed: boolean;
  latencyMs?: number;
  costUsd: number;
  steps: { stage: string; tool: string; ok: boolean }[];
  result?: Scene;
  /** Signed link to `result` ("s=…"); absent when the API has no share key. */
  share?: string;
}

export interface TraceSession { id: string; day: string; createdAt: number; turnsUsed: number; turns: TraceTurn[] }

export interface Stats {
  generatedAt: number;
  windowDays: number;
  today: { sessions: number; turns: number };
  week: {
    sessions: number;
    turns: number;
    costPerSessionUsd: number | null;
    latencyP50Ms: number | null;
    latencyP95Ms: number | null;
    firstTryPassRate: number | null;
    meanFixUplift: number | null;
    toolCalls: number;
    blockedToolCalls: number;
    hiddenRequests: number;
    capHits: number;
  };
  /** The last 20 sessions, newest first. */
  sessions: TraceSession[];
}
