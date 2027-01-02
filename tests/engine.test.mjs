import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, livingPlayers, isBombSplit, resolveBoard, playMove,
  legalShotTargets, playSniperShot, retainSniperShot, sniperPower
} from '../ai/engine.mjs';

test('2・3・4人戦の盤面寸法と初期配置が正しい', () => {
  for (const [players,n] of [[2,6],[3,8],[4,9]]) {
    const s=createGame({players,seed:20261222});
    assert.equal(s.n,n);
    assert.equal(s.board.length,n*n);
    assert.equal(s.centres.length,players);
    for (let a=0;a<players;a++) for(let b=a+1;b<players;b++) {
      const ar=Math.floor(s.centres[a]/n), ac=s.centres[a]%n;
      const br=Math.floor(s.centres[b]/n), bc=s.centres[b]%n;
      assert.ok(Math.abs(ar-br)>1 || Math.abs(ac-bc)>1);
    }
    const expected=Array.from({length:n*n},()=>({v:0,o:-1}));
    for(let p=0;p<players;p++) {
      const r=Math.floor(s.centres[p]/n),c=s.centres[p]%n;
      for(const [y,x] of [[r-1,c],[r+1,c],[r,c-1],[r,c+1]]) {
        if(y>=0&&x>=0&&y<n&&x<n) expected[y*n+x]={v:1,o:p};
      }
      assert.deepEqual(expected[s.centres[p]],{v:0,o:-1});
    }
    assert.deepEqual(s.board,expected);
  }
});

test('爆弾魔の周囲8マス合計は12で不発、13で発動し中心値は含めない', () => {
  const s=createGame({players:2,seed:3,jobs:['bomb','none']});
  s.board=Array.from({length:36},()=>({v:0,o:-1}));
  s.board[14]={v:3,o:0};
  const around=[7,8,9,13,15,19,20,21];
  for(let k=0;k<around.length;k++)s.board[around[k]]={v:k<4?2:1,o:1};
  assert.equal(isBombSplit(s,14,0),false);
  s.board[around[4]].v=2;
  assert.equal(isBombSplit(s,14,0),true);
});

test('爆弾魔の初回拡張は上下左右2マスで、斜めは含まない', () => {
  const board=Array.from({length:36},()=>({v:0,o:-1}));
  board[14]={v:4,o:0};
  resolveBoard(board,6,14,0,true);
  // All eight orthogonal cells at distance one or two must receive exactly one increment.
  for(const i of [2,8,12,13,15,16,20,26]) assert.equal(board[i].v,1,`expected expanded cell ${i}`);
  // Diagonal cells are outside the bomb's cross-shaped range.
  for(const i of [7,9,19,21]) assert.equal(board[i].v,0,`diagonal cell ${i} must remain untouched`);
});

test('3人戦で敗退済みプレイヤーの手番を飛ばす', () => {
  const s=createGame({players:3,seed:12});
  for(const c of s.board) if(c.o===1)c.o=-1,c.v=0;
  s.turn=0;
  const i=s.board.findIndex(c=>c.o===0&&c.v<3);
  const result=playMove(s,i);
  assert.equal(result.state.turn,2);
  assert.deepEqual(livingPlayers(result.state),[0,2]);
});

test('スナイパーは通常連鎖3段階後に弾を得て、追加攻撃で再発動しない', () => {
  const s=createGame({players:2,seed:9,jobs:['sniper','none']});
  s.board=Array.from({length:36},()=>({v:0,o:-1}));
  s.board[14]={v:3,o:0};
  s.board[15]={v:3,o:1};
  s.board[16]={v:3,o:1};
  s.board[23]={v:3,o:1};
  s.board[35]={v:1,o:1};
  const moved=playMove(s,14);
  assert.equal(moved.split.waves,3);
  assert.equal(moved.state.ammo[0],1);
  assert.deepEqual(moved.state.pendingShot,{player:0,power:1});
  assert.ok(legalShotTargets(moved.state,0).includes(23));
  const shot=playSniperShot(moved.state,23);
  assert.deepEqual(shot.board[23],{v:0,o:-1});
  assert.equal(shot.ammo[0],0);
  assert.equal(shot.pendingShot,null);
  assert.equal(shot.turn,1);
});

test('通常連鎖で勝利した場合、スナイパーの弾を獲得しない', () => {
  const s=createGame({players:2,seed:11,jobs:['sniper','none']});
  s.board=Array.from({length:36},()=>({v:0,o:-1}));
  s.board[14]={v:3,o:0};
  s.board[15]={v:3,o:1};
  const result=playMove(s,14);
  assert.equal(result.state.gameOver,true);
  assert.equal(result.state.winner,0);
  assert.equal(result.state.ammo[0],0);
  assert.equal(result.state.pendingShot,null);
});

test('攻撃対象がない場合は弾を保持して次の生存プレイヤーへ進む', () => {
  const s=createGame({players:2,seed:14,jobs:['sniper','none']});
  s.board=Array.from({length:36},()=>({v:0,o:-1}));
  s.board[14]={v:3,o:0};s.board[15]={v:3,o:1};s.board[16]={v:3,o:1};s.board[35]={v:1,o:1};
  const moved=playMove(s,14);
  assert.equal(moved.state.pendingShot,null);
  assert.equal(moved.state.ammo[0],1);
  assert.equal(moved.state.turn,1);
});

test('追加攻撃を温存しても弾を保持する', () => {
  const s=createGame({players:2,seed:15,jobs:['sniper','none']});
  s.board=Array.from({length:36},()=>({v:0,o:-1}));
  s.board[14]={v:3,o:0};s.board[15]={v:3,o:1};s.board[16]={v:3,o:1};s.board[23]={v:1,o:1};
  const moved=playMove(s,14);
  assert.ok(moved.state.pendingShot);
  const retained=retainSniperShot(moved.state);
  assert.equal(retained.ammo[0],1);
  assert.equal(retained.turn,1);
});

test('爆弾魔の拡張範囲は最初の分裂だけで、連鎖分裂は通常範囲', () => {
  const board=Array.from({length:36},()=>({v:0,o:-1}));
  board[14]={v:4,o:0}; // first split at row 2, col 2
  board[12]={v:3,o:1}; // two cells left: reaches 4 in the expanded first wave
  const result=resolveBoard(board,6,14,0,true);
  assert.equal(result.waves,2);
  assert.equal(board[0].v,0); // two cells above the chain source: not reached by normal chain radius
  assert.equal(board[6].v,1); // one cell above the chain source: reached
});

// Two diagonal chain sources increment one shared target; its stale duplicate queue entry is not a new wave.
test('同じマスへの重複キューは空の連鎖段階として数えず、分裂段階を正確に返す', () => {
  const board=Array.from({length:36},()=>({v:0,o:-1}));
  board[14]={v:4,o:0};
  board[8]={v:3,o:1};
  board[13]={v:3,o:1};
  board[7]={v:2,o:1};
  const result=resolveBoard(board,6,14,0,false);
  assert.equal(result.waves,3);
  assert.equal(result.total,4);
  assert.equal(sniperPower(result.waves),1);
});
