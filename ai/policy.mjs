// Outcome-trained tactical policy: exact states, local patterns, and observed split transitions.
import { playMove } from './engine.mjs';

let learnedPolicy = {};
export function setLearnedPolicy(policy = {}) {
  learnedPolicy = policy && typeof policy === 'object' ? policy : {};
}
export function movePattern(board, n, index, player) {
  const row=Math.floor(index/n), col=index%n, parts=[];
  for(let dr=-1;dr<=1;dr++) for(let dc=-1;dc<=1;dc++) {
    const r=row+dr,c=col+dc;
    if(r<0||c<0||r>=n||c>=n){parts.push('x');continue;}
    const cell=board[r*n+c];
    if(!cell || cell.o<0){parts.push('0');continue;}
    parts.push(String((cell.o===player?0:3)+Math.max(0,Math.min(3,cell.v))));
  }
  return parts.join('');
}
function decodeBoard(values) {
  return values.map(v=>v===0?{o:-1,v:0}:{o:v<=4?0:1,v:(v-1)%4});
}
function encodeLocal(board,n,index,player) {
  const row=Math.floor(index/n),col=index%n,parts=[];
  for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++){
    const r=row+dr,c=col+dc;
    if(r<0||c<0||r>=n||c>=n){parts.push('x');continue;}
    const cell=board[r*n+c];
    parts.push(!cell||cell.o<0?'0':String((cell.o===player?0:4)+Math.max(0,Math.min(3,cell.v))));
  }
  return parts.join('');
}
function transitionPattern(before,after,n,index,player,waves) {
  return encodeLocal(before,n,index,player)+'>'+encodeLocal(after,n,index,player)+':'+Math.min(5,waves??0);
}
function addOutcome(stats,key,score) {
  const row=stats[key]??(stats[key]={wins:0,draws:0,losses:0});
  if(score>=.999)row.wins++;
  else if(score<=.001)row.losses++;
  else row.draws++;
}
function preference(row) {
  if(!row)return 0;
  const total=row.wins+row.draws+row.losses;
  if(total<2)return 0;
  return (row.wins+0.5*row.draws+1)/(total+2)-0.5;
}
export function recordPolicyGame(stats,moves,n,scoreA) {
  for(const move of moves??[]) {
    if(!Array.isArray(move.before) || !Number.isInteger(move.cell) || !Number.isInteger(move.player)) continue;
    const board=decodeBoard(move.before);
    const score=move.player===0?scoreA:1-scoreA;
    addOutcome(stats,'p:'+movePattern(board,n,move.cell,move.player),score);
    addOutcome(stats,'s:'+n+':'+move.player+':'+move.before.join('')+':'+move.cell,score);
    // Learn the observed local consequence of this concrete action, including
    // the cascade depth. This is more specific than a static board-only weight.
    if(Array.isArray(move.after)) {
      const after=decodeBoard(move.after);
      addOutcome(stats,'t:'+transitionPattern(board,after,n,move.cell,move.player,move.splitWaves),score);
    }
    // Counterfactual credit: compare the played action with legal alternatives
    // evaluated from the same pre-move position. The policy learns which local
    // actions beat plausible alternatives, rather than copying the game result
    // onto every action in the trajectory.
    for (const alternative of move.counterfactual ?? []) {
      if (!Number.isInteger(alternative.cell) || !Number.isFinite(alternative.value)) continue;
      const playedValue = move.counterfactualPlayedValue;
      if (!Number.isFinite(playedValue)) continue;
      const margin = playedValue - alternative.value;
      const result = margin > 0.25 ? 1 : margin < -0.25 ? 0 : 0.5;
      addOutcome(stats, 'c:' + movePattern(board,n,move.cell,move.player) + ':' + move.cell, result);
    }
  }
}
export function policyPreference(board,n,index,player) {
  const stateKey=board.map(cell=>cell.o<0?'0':String(cell.o*4+cell.v+1)).join('');
  const exact=learnedPolicy['s:'+n+':'+player+':'+stateKey+':'+index];
  if(exact)return preference(exact);
  const pattern=movePattern(board,n,index,player);
  const base=preference(learnedPolicy['p:'+pattern]);
  const counterfactual=preference(learnedPolicy['c:'+pattern+':'+index]);
  // Reconstruct the move's immediate cascade to query learned before/after
  // transition patterns. Sniper shot decisions remain handled by the caller.
  let transition=0;
  try {
    const result=playMove({n,players:2,centres:[],board:board.map(c=>({...c})),
      jobs:['none','none'],ammo:[0,0],turn:player,ply:0,
      gameOver:false,winner:null,draw:false,pendingShot:null},index);
    const key='t:'+transitionPattern(board,result.state.board,n,index,player,result.split?.waves??0);
    transition=preference(learnedPolicy[key]);
  } catch { /* Ignore unavailable or non-legal reconstructed actions. */ }
  return base*0.25+transition*0.50+counterfactual*0.25;
}
