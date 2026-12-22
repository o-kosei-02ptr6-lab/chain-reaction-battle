import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, livingPlayers, playMove } from '../ai/engine.mjs';

test('4人戦で複数の敗退者を飛ばし、次の生存者へ手番を渡す', () => {
  const s=createGame({players:4,seed:20261222});
  s.board=Array.from({length:81},()=>({v:0,o:-1}));
  s.board[0]={v:1,o:0};
  s.board[80]={v:1,o:3};
  s.turn=0;
  const result=playMove(s,0);
  assert.deepEqual(livingPlayers(result.state),[0,3]);
  assert.equal(result.state.turn,3);
  assert.equal(result.state.gameOver,false);
});

test('ゲーム終了後の手は拒否し、元の状態を変更しない', () => {
  const s=createGame({players:2,seed:7});
  s.gameOver=true;
  const before=structuredClone(s);
  const index=s.board.findIndex(c=>c.o===s.turn);
  assert.throws(()=>playMove(s,index),/game is over/);
  assert.deepEqual(s,before);
});
