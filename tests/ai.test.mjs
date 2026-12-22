import test from 'node:test';
import assert from 'node:assert/strict';
import { features, runMatch, DEFAULT_WEIGHTS } from '../ai/autotune.mjs';

function stateWith(board) {
  return { n: 6, board, ammo: [0, 0], jobs: ['none', 'none'], ply: 0, turn: 0 };
}

test('危険度特徴は増えるほど評価を下げる符号になる', () => {
  const board = Array.from({ length: 36 }, () => ({ v: 0, o: -1 }));
  board[14] = { v: 3, o: 0 };
  board[15] = { v: 1, o: 1 };
  const f = features(stateWith(board), 0);
  assert.ok(f[5] < 0);
  assert.ok(f[8] < 0);
  assert.ok(DEFAULT_WEIGHTS.exposureRisk > 0 && DEFAULT_WEIGHTS.ownColorLossRisk > 0);
});

test('孤立は敵との隣接ではなく味方との隣接数で判定する', () => {
  const board = Array.from({ length: 36 }, () => ({ v: 0, o: -1 }));
  board[14] = { v: 1, o: 0 };
  board[15] = { v: 1, o: 1 };
  board[30] = { v: 1, o: 0 };
  const isolated = features(stateWith(board), 0)[6];
  board[15] = { v: 1, o: 0 };
  const connected = features(stateWith(board), 0)[6];
  assert.ok(isolated < connected);
});

test('無職・爆弾魔・スナイパーの2人戦シミュレーションが有限手数で終了する', () => {
  const cases = [['none','none'], ['bomb','none'], ['sniper','none'], ['bomb','sniper']];
  for (let i = 0; i < cases.length; i++) {
    const result = runMatch({ weightsA: DEFAULT_WEIGHTS, weightsB: DEFAULT_WEIGHTS, seed: 20261222 + i, jobs: cases[i] });
    assert.ok(result.plies >= 0 && result.plies <= 240);
    assert.ok(Number.isFinite(result.scoreA) && Number.isFinite(result.scoreB));
  }
});
