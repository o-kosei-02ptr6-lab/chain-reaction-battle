import fs from 'node:fs';
import { createGame, playMove } from '../ai/engine.mjs';
import { DEFAULT_WEIGHTS, choose } from '../ai/autotune.mjs';
import { policyPreference, setLearnedPolicy } from '../ai/policy.mjs';

const policy = JSON.parse(fs.readFileSync('ai/policy.json', 'utf8'));
setLearnedPolicy(policy);
const rng = seed => {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
};
const samplePly = new Set([4, 8, 12, 16]);
const rows = [];
let positionsWithPolicyEvidence = 0;
let positionsWithChangedMove = 0;
let totalSupportedMoves = 0;
let totalNonzeroPreferences = 0;
let totalAbsolutePreference = 0;
let maxAbsolutePreference = 0;

for (let seed = 1; seed <= 40; seed++) {
  const random = rng(seed * 7919);
  let state = createGame({ players: 2, seed: seed * 104729, jobs: ['none', 'none'] });
  while (!state.gameOver && state.ply < 20) {
    if (samplePly.has(state.ply)) {
      const player = state.turn;
      const legal = state.board.map((cell, i) => cell.o === player ? i : -1).filter(i => i >= 0);
      const preferences = legal.map(i => policyPreference(state.board, state.n, i, player));
      const supported = preferences.filter(value => value !== 0);
      if (supported.length) positionsWithPolicyEvidence++;
      totalSupportedMoves += supported.length;
      for (const value of preferences) {
        if (value !== 0) totalNonzeroPreferences++;
        totalAbsolutePreference += Math.abs(value);
        maxAbsolutePreference = Math.max(maxAbsolutePreference, Math.abs(value));
      }
      setLearnedPolicy({});
      const baselineMove = choose(state, player, DEFAULT_WEIGHTS, { depth: 2, nodeLimit: 1800 });
      setLearnedPolicy(policy);
      const learnedMove = choose(state, player, DEFAULT_WEIGHTS, { depth: 2, nodeLimit: 1800 });
      const changed = baselineMove !== learnedMove;
      if (changed) positionsWithChangedMove++;
      rows.push({ seed, ply: state.ply, player, legalMoves: legal.length, supportedMoves: supported.length, meanAbsPreference: preferences.reduce((sum, value) => sum + Math.abs(value), 0) / Math.max(1, preferences.length), baselineMove, learnedMove, changed });
    }
    const legal = state.board.map((cell, i) => cell.o === state.turn ? i : -1).filter(i => i >= 0);
    if (!legal.length) break;
    state = playMove(state, legal[Math.floor(random() * legal.length)]).state;
  }
}
setLearnedPolicy(policy);
const report = {
  generatedAt: new Date().toISOString(),
  policyEntries: Object.keys(policy).length,
  sampledPositions: rows.length,
  positionsWithPolicyEvidence,
  totalSupportedMoves,
  totalNonzeroPreferences,
  meanAbsolutePreference: totalAbsolutePreference / Math.max(1, rows.reduce((sum, row) => sum + row.legalMoves, 0)),
  maxAbsolutePreference,
  positionsWithChangedMove,
  changedMoveRate: rows.length ? positionsWithChangedMove / rows.length : 0,
  rows
};
fs.mkdirSync('artifacts', { recursive: true });
fs.writeFileSync('artifacts/policy-runtime-ablation.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({
  policyEntries: report.policyEntries,
  sampledPositions: report.sampledPositions,
  positionsWithPolicyEvidence,
  totalSupportedMoves,
  totalNonzeroPreferences,
  meanAbsolutePreference: report.meanAbsolutePreference,
  maxAbsolutePreference,
  positionsWithChangedMove,
  changedMoveRate: report.changedMoveRate
}, null, 2));
