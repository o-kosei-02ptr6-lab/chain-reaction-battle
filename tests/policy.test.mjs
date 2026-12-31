import test from 'node:test';
import assert from 'node:assert/strict';
import { movePattern, recordPolicyGame, setLearnedPolicy, policyPreference } from '../ai/policy.mjs';

test('move policy records outcome statistics for concrete positions and local patterns',()=>{
  const stats={};
  const before=Array(36).fill(0);
  before[14]=2; before[15]=7; before[20]=3;
  const moves=[{before,cell:14,player:0},{before,cell:14,player:0}];
  recordPolicyGame(stats,moves,6,1);
  const pattern=movePattern(before.map(v=>v===0?{o:-1,v:0}:{o:v<=4?0:1,v:(v-1)%4}),6,14,0);
  assert.equal(stats['p:'+pattern].wins,2);
  assert.equal(stats['s:6:0:'+before.join('')+':14'].wins,2);
});

test('learned move policy returns a positive preference for a repeatedly successful move pattern',()=>{
  const board=Array.from({length:36},()=>({o:-1,v:0}));
  board[14]={o:0,v:1}; board[15]={o:1,v:3};
  const pattern=movePattern(board,6,14,0);
  setLearnedPolicy({['p:'+pattern]:{wins:8,draws:0,losses:0}});
  assert.ok(policyPreference(board,6,14,0)>0);
  setLearnedPolicy({});
});
