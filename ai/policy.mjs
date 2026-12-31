// Outcome-trained move policy: exact position/action continuations plus generalized local patterns.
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
function addOutcome(stats,key,score) {
  const row=stats[key]??(stats[key]={wins:0,draws:0,losses:0});
  if(score>=.999)row.wins++;
  else if(score<=.001)row.losses++;
  else row.draws++;
}
export function recordPolicyGame(stats, moves, n, scoreA) {
  for(const move of moves??[]) {
    const board=decodeBoard(move.before);
    const score=move.player===0?scoreA:1-scoreA;
    addOutcome(stats,'p:'+movePattern(board,n,move.cell,move.player),score);
    const stateKey=move.before.join('');
    addOutcome(stats,'s:'+n+':'+move.player+':'+stateKey+':'+move.cell,score);
  }
}
export function policyPreference(board,n,index,player) {
  const stateKey=board.map(cell=>cell.o<0?'0':String(cell.o*4+cell.v+1)).join('');
  const exact=learnedPolicy['s:'+n+':'+player+':'+stateKey+':'+index];
  const row=exact??learnedPolicy['p:'+movePattern(board,n,index,player)];
  if(!row)return 0;
  const total=row.wins+row.draws+row.losses;
  if(total<2)return 0;
  return (row.wins+0.5*row.draws+1)/(total+2)-0.5;
}
