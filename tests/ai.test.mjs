import test from 'node:test';
import assert from 'node:assert/strict';
import { features, move, runMatch, bomb, resolve, sniperPower, DEFAULT_WEIGHTS, choose, benchmarkSearch } from '../ai/autotune.mjs';

function stateWith(board) {
  return { n: 6, board, ammo: [0, 0], jobs: ['none', 'none'], ply: 0, turn: 0 };
}
function emptyBoard() {
  return Array.from({ length: 36 }, () => ({ v: 0, o: -1 }));
}

test('危険度特徴は増えるほど評価を下げる符号になる', () => {
  const board = emptyBoard();
  board[14] = { v: 3, o: 0 };
  board[15] = { v: 1, o: 1 };
  const f = features(stateWith(board), 0);
  assert.ok(f[5] < 0);
  assert.ok(f[8] < 0);
  assert.ok(DEFAULT_WEIGHTS.exposureRisk > 0 && DEFAULT_WEIGHTS.ownColorLossRisk > 0);
});

test('孤立は敵との隣接ではなく味方との隣接数で判定する', () => {
  const board = emptyBoard();
  board[14] = { v: 1, o: 0 };
  board[15] = { v: 1, o: 1 };
  board[30] = { v: 1, o: 0 };
  const isolated = features(stateWith(board), 0)[6];
  board[15] = { v: 1, o: 0 };
  const connected = features(stateWith(board), 0)[6];
  assert.ok(isolated < connected);
});


test('相手の即時分裂にさらされた自軍マスほど損失リスクが高くなる', () => {
  const safe=emptyBoard();
  safe[14]={v:1,o:0};
  safe[15]={v:1,o:1};
  const exposed=emptyBoard();
  exposed[14]={v:1,o:0};
  exposed[15]={v:3,o:1};
  assert.ok(features(stateWith(exposed),0)[8] < features(stateWith(safe),0)[8]);
});

test('相手の即時除去可能性は、隣接する自軍レベル3マスがあると上がる', () => {
  const threatened=emptyBoard();
  threatened[14]={v:3,o:0};
  threatened[15]={v:2,o:1};
  const remote=emptyBoard();
  remote[14]={v:1,o:0};
  remote[15]={v:2,o:1};
  assert.ok(features(stateWith(threatened),0)[7] > features(stateWith(remote),0)[7]);
});

test('機動力はレベル3の即時分裂可能マスも合法手として数える', () => {
  const board=emptyBoard();
  board[14]={v:1,o:0};
  const low=features(stateWith(board),0)[4];
  board[14]={v:3,o:0};
  const ready=features(stateWith(board),0)[4];
  assert.equal(ready,low);
});

test('相手除去の脅威と勝利までの距離は別の情報を表す', () => {
  const board=emptyBoard();
  board[14]={v:3,o:0};
  board[15]={v:2,o:1};
  const f=features(stateWith(board),0);
  assert.notEqual(f[7],f[9]);
});

test('通常分裂は上下左右1マスだけに加算する', () => {
  const s = stateWith(emptyBoard());
  s.board[14] = { v: 4, o: 0 };
  const result = resolve(s, 14, 0, false);
  assert.equal(result.waves, 1);
  for (const i of [8, 13, 15, 20]) assert.deepEqual(s.board[i], { v: 1, o: 0 });
  for (const i of [7, 9, 19, 21]) assert.deepEqual(s.board[i], { v: 0, o: -1 });
});

test('爆弾魔は分裂直前の周囲合計が12なら通常、13なら拡張', () => {
  const s = stateWith(emptyBoard());
  s.jobs = ['bomb', 'none'];
  const around = [7, 8, 9, 13, 15, 19, 20, 21];
  for (let k = 0; k < around.length; k++) s.board[around[k]] = { v: k < 4 ? 2 : 1, o: 1 };
  assert.equal(bomb(s, 14, 0), false);
  s.board[around[4]].v = 2;
  assert.equal(bomb(s, 14, 0), true);
});

test('爆弾魔の初回拡張は上下左右2マスに適用し、斜め方向には適用しない', () => {
  const s = stateWith(emptyBoard());
  s.board[14] = { v: 4, o: 0 };
  const result = resolve(s, 14, 0, true);
  assert.equal(result.waves, 1);
  assert.equal(s.board[2].v, 1);
  assert.equal(s.board[9].v, 0);
  assert.equal(s.board[8].v, 1);
  assert.equal(s.board[13].v, 1);
  assert.equal(s.board[0].v, 0);
});

test('爆弾魔の拡張は最初の分裂だけ。後続の連鎖分裂は通常範囲', () => {
  const s = stateWith(emptyBoard());
  s.board[14] = { v: 4, o: 0 };
  s.board[15] = { v: 3, o: 1 };
  const result = resolve(s, 14, 0, true);
  assert.equal(result.waves, 2);
  assert.equal(s.board[15].v, 0);
  assert.deepEqual(s.board[10], { v: 0, o: -1 });
  assert.deepEqual(s.board[22], { v: 0, o: -1 });
});

test('スナイパーは3段階で弾Lv.1、4段階でLv.2、5段階以上でLv.3を獲得する条件を持つ', () => {
  const s = stateWith(emptyBoard());
  s.jobs = ['sniper', 'none'];
  s.board[14] = { v: 3, o: 0 };
  // 3段階連鎖を作る。隣接する3マスが同時に4になる配置。
  s.board[15] = { v: 3, o: 1 };
  s.board[16] = { v: 3, o: 1 };
  s.board[35] = { v: 1, o: 1 };
  const result = move(s, 14, 0);
  assert.ok(result.res.waves >= 3);
  assert.equal(result.state.ammo[0], result.res.waves >= 5 ? 3 : result.res.waves === 4 ? 2 : 1);
});

test('スナイパーの弾威力は3段階で1、4段階で2、5段階以上で3', () => {
  assert.equal(sniperPower(2), 0);
  assert.equal(sniperPower(3), 1);
  assert.equal(sniperPower(4), 2);
  assert.equal(sniperPower(5), 3);
  assert.equal(sniperPower(8), 3);
});

test('上限手数で終了した未決着対局は引き分けとして0.5点ずつ扱う', () => {
  const result = runMatch({ weightsA: DEFAULT_WEIGHTS, weightsB: DEFAULT_WEIGHTS, seed: 1, maxPly: 0 });
  assert.equal(result.draw, true);
  assert.equal(result.scoreA, 0.5);
  assert.equal(result.scoreB, 0.5);
  assert.ok(result.drawAdjustedScoreA>=0.25&&result.drawAdjustedScoreA<=0.75);
  assert.ok(result.drawAdjustedScoreB>=0.25&&result.drawAdjustedScoreB<=0.75);
  assert.ok(Math.abs(result.drawAdjustedScoreA+result.drawAdjustedScoreB-1)<1e-9);
});

test('無職・爆弾魔・スナイパーの2人戦シミュレーションは有限手数で終了する', () => {
  const cases = [['none','none'], ['bomb','none'], ['sniper','none'], ['bomb','sniper']];
  for (let i = 0; i < cases.length; i++) {
    const result = runMatch({ weightsA: DEFAULT_WEIGHTS, weightsB: DEFAULT_WEIGHTS, seed: 20261222 + i, jobs: cases[i] });
    assert.ok(result.plies >= 0 && result.plies <= 240);
    assert.ok(Number.isFinite(result.scoreA) && Number.isFinite(result.scoreB));
  }
});

test('2人戦の探索AIは合法手を返し、同じ局面では決定的に選択する', async () => {
  const { createGame } = await import('../ai/engine.mjs');
  const s=createGame({players:2,seed:20261222});
  const first=choose(s, s.turn, DEFAULT_WEIGHTS, {depth:2,nodeLimit:250});
  const second=choose(s, s.turn, DEFAULT_WEIGHTS, {depth:2,nodeLimit:250});
  assert.ok(s.board[first]?.o===s.turn);
  assert.equal(first,second);
});


test('探索AIは探索ノード数・候補数・所要時間を計測できる', async () => {
  const { createGame } = await import('../ai/engine.mjs');
  const s=createGame({players:2,seed:20261222});
  const stats={};
  const selected=choose(s,s.turn,DEFAULT_WEIGHTS,{depth:2,nodeLimit:250,stats});
  assert.ok(s.board[selected]?.o===s.turn);
  assert.ok(stats.nodes>0 && stats.nodes<=250);
  assert.ok(stats.candidates>0);
  assert.ok(stats.elapsedMs>=0);
  assert.equal(stats.depth,2);
});

test('探索深度の比較は同じ初期局面で先後を入れ替えて実施する', () => {
  const result=benchmarkSearch({seeds:[20261222],maxPly:4,nodeLimit:80});
  assert.equal(result.games,2);
  assert.equal(result.pairedSeeds,1);
  assert.ok(Number.isFinite(result.candidateScore));
  assert.ok(Number.isFinite(result.baselineScore));
  assert.ok(Math.abs(result.candidateScore+result.baselineScore-1)<1e-9);
  assert.equal(result.gamesDetail[0].seed,result.gamesDetail[1].seed);
  assert.notEqual(result.gamesDetail[0].swap,result.gamesDetail[1].swap);
  assert.ok(result.candidateMetrics.moves>0);
  assert.ok(result.baselineMetrics.moves>0);
  assert.ok(result.candidateMetrics.averageMsPerMove>=0);
  assert.ok(result.baselineMetrics.averageNodesPerMove>=0);
  for (const side of ['first','second']) {
    assert.ok(result.seatScores.candidate[side]>=0 && result.seatScores.candidate[side]<=1);
    assert.ok(result.seatScores.baseline[side]>=0 && result.seatScores.baseline[side]<=1);
    assert.ok(Math.abs(result.seatScores.candidate[side]+result.seatScores.baseline[side]-1)<1e-9);
  }
});

test('スナイパーAIは合法な追加攻撃先を返し、保留状態を保持して評価する', async () => {
  const board=emptyBoard();
  board[14]={v:1,o:0};
  board[15]={v:2,o:1};
  const state={n:6,players:2,board,jobs:['sniper','none'],ammo:[1,0],turn:0,ply:8,
    centres:[],pendingShot:{player:0,power:1}};
  const target=(await import('../ai/autotune.mjs')).chooseShot(state,0);
  assert.equal(target,15);
});


test('MCTS実験AIは共有ルール上の合法手を返し、探索統計を記録する', async () => {
  const { createGame } = await import('../ai/engine.mjs');
  const { chooseMcts } = await import('../ai/mcts.mjs');
  const s=createGame({players:2,seed:20261224});
  const stats={};
  const selected=chooseMcts(s,s.turn,{iterations:24,rolloutPlies:8,seed:7,stats});
  assert.ok(s.board[selected]?.o===s.turn);
  assert.equal(stats.iterations,24);
  assert.ok(stats.rootChildren>0);
  assert.ok(stats.elapsedMs>=0);
});

test('αβ探索は置換表とカットオフ統計を返す', async () => {
  const { createGame } = await import('../ai/engine.mjs');
  const s=createGame({players:2,seed:20261224});
  const stats={};
  const selected=choose(s,s.turn,DEFAULT_WEIGHTS,{depth:3,nodeLimit:600,stats});
  assert.ok(s.board[selected]?.o===s.turn);
  assert.ok(Number.isInteger(stats.transpositionHits));
  assert.ok(Number.isInteger(stats.cutoffs));
  assert.ok(Number.isInteger(stats.quiescenceNodes));
});

test('MCTSは同じseedと局面で再現可能な合法手を返す', async () => {
  const { createGame } = await import('../ai/engine.mjs');
  const { chooseMcts } = await import('../ai/mcts.mjs');
  const s=createGame({players:2,seed:991});
  const a=chooseMcts(s,s.turn,{iterations:40,rolloutPlies:10,seed:123});
  const b=chooseMcts(s,s.turn,{iterations:40,rolloutPlies:10,seed:123});
  assert.equal(a,b);
  assert.ok(s.board[a]?.o===s.turn);
});


test('静止探索は有効・無効を切り替えられ、無効時は追加ノードを使わない', async () => {
  const { createGame } = await import('../ai/engine.mjs');
  const s=createGame({players:2,seed:20261224});
  const stats={};
  const selected=choose(s,s.turn,DEFAULT_WEIGHTS,{depth:2,nodeLimit:250,quiescenceEnabled:false,stats});
  assert.ok(s.board[selected]?.o===s.turn);
  assert.equal(stats.quiescenceNodes,0);
});

test('静止探索の読みの深さを指定できる', async () => {
  const { createGame } = await import('../ai/engine.mjs');
  const s=createGame({players:2,seed:20261225});
  const stats={};
  const selected=choose(s,s.turn,DEFAULT_WEIGHTS,{depth:1,nodeLimit:500,quiescenceDepth:3,stats});
  assert.ok(s.board[selected]?.o===s.turn);
  assert.equal(stats.quiescenceDepth,3);
  assert.ok(stats.nodes<=500);
  assert.ok(stats.quiescenceNodes>=0);
});


test('置換表の最善手を探索順序に使う設定を切り替えられる', async () => {
  const { createGame } = await import('../ai/engine.mjs');
  const s=createGame({players:2,seed:20261226});
  const enabledStats={},disabledStats={};
  const enabled=choose(s,s.turn,DEFAULT_WEIGHTS,{depth:3,nodeLimit:900,transpositionMoveOrdering:true,stats:enabledStats});
  const disabled=choose(s,s.turn,DEFAULT_WEIGHTS,{depth:3,nodeLimit:900,transpositionMoveOrdering:false,stats:disabledStats});
  assert.ok(s.board[enabled]?.o===s.turn);
  assert.ok(s.board[disabled]?.o===s.turn);
  assert.ok(Number.isInteger(enabledStats.transpositionMoveOrders));
  assert.equal(disabledStats.transpositionMoveOrders,0);
});
