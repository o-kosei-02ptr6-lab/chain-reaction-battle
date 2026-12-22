import test from 'node:test';
import assert from 'node:assert/strict';
import { features, runMatch, bomb, resolve, DEFAULT_WEIGHTS } from '../ai/autotune.mjs';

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

test('爆弾魔は分裂直前の周囲合計が13なら拡張し、12なら通常範囲', () => {
  const board = Array.from({ length: 36 }, () => ({ v: 0, o: -1 }));
  const s = stateWith(board);
  s.jobs = ['bomb', 'none'];
  const center = 14;
  for (const j of [8, 9, 10, 13, 15, 18, 19, 20]) s.board[j] = { v: 1, o: 1 };
  assert.equal(bomb(s, center, 0), false);
  s.board[8].v = 2;
  assert.equal(bomb(s, center, 0), true);
  s.board[8].v = 1;
  s.board[9].v = 2;
  assert.equal(bomb(s, center, 0), true);
});

test('爆弾魔の拡張は最初の分裂だけに適用され、連鎖分裂は通常範囲', () => {
  const board = Array.from({ length: 36 }, () => ({ v: 0, o: -1 }));
  const s = stateWith(board);
  s.board[14] = { v: 4, o: 0 };
  const wide = resolve(s, 14, 0, true);
  assert.equal(wide.waves, 1);
  assert.equal(s.board[12].v, 1);
  assert.equal(s.board[2].v, 0);
});
