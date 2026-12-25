// Rule-faithful multiplayer engine for 2–4 player Chain Reaction Battle.
const SIZE = {2:6,3:8,4:9};
const cloneBoard = b => b.map(x=>({...x}));
export function neighbors(n,i,diagonal=true,range=1){
  const r=Math.floor(i/n),c=i%n,out=[];
  for(let dr=-range;dr<=range;dr++)for(let dc=-range;dc<=range;dc++){
    if(!dr&&!dc)continue;
    if(!diagonal && dr!==0 && dc!==0)continue;
    if(!diagonal && Math.abs(dr)+Math.abs(dc)>range)continue;
    const y=r+dr,x=c+dc;
    if(y>=0&&x>=0&&y<n&&x<n)out.push(y*n+x);
  }
  return out;
}
const rng32=seed=>{let x=seed>>>0||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/4294967296}};
export function livingPlayers(s){return Array.from({length:s.players},(_,p)=>p).filter(p=>s.board.some(c=>c.o===p))}
export function isBombSplit(s,i,p){
  return s.jobs[p]==='bomb' && neighbors(s.n,i,true).reduce((sum,j)=>sum+s.board[j].v,0)>=13;
}
export function sniperPower(waves){return waves>=5?3:waves===4?2:waves>=3?1:0}
export function resolveBoard(board,n,start,p,wide=false){
  let queue=[{i:start,wide}],waves=0,total=0;
  while(queue.length){
    const next=[];
    let splitThisWave=0;
    for(const item of queue){
      const cell=board[item.i];
      if(cell.v<4)continue;
      const range=item.wide?2:1;
      cell.v=0;cell.o=-1;total++;splitThisWave++;
      for(const j of neighbors(n,item.i,false,range)){
        board[j].v++;board[j].o=p;
        if(board[j].v>=4)next.push({i:j,wide:false});
      }
    }
    if(splitThisWave>0)waves++;
    queue=next;
    if(waves>n*n*4)throw new Error('split loop safety guard');
  }
  return {waves,total};
}
function blockedByCentre(n,centres,i){
  const r=Math.floor(i/n),c=i%n;
  return centres.some(j=>Math.abs(Math.floor(j/n)-r)<=1&&Math.abs(j%n-c)<=1);
}
export function createGame({players=2,seed=1,jobs=[]}={}){
  if(!SIZE[players])throw new RangeError('players must be 2, 3, or 4');
  const n=SIZE[players],rnd=rng32(seed),centres=[];
  for(let p=0;p<players;p++){
    const options=[];
    for(let i=0;i<n*n;i++)if(!blockedByCentre(n,centres,i))options.push(i);
    if(!options.length)throw new Error('no legal centre remains');
    centres.push(options[Math.floor(rnd()*options.length)]);
  }
  const board=Array.from({length:n*n},()=>({v:0,o:-1}));
  for(let p=0;p<players;p++)for(const i of neighbors(n,centres[p],false))board[i]={v:1,o:p};
  return {n,players,centres,board,jobs:Array.from({length:players},(_,p)=>jobs[p]??'none'),
    ammo:Array(players).fill(0),turn:0,ply:0,gameOver:false,winner:null,draw:false,pendingShot:null};
}
function cloneState(s){return {...s,board:cloneBoard(s.board),jobs:[...s.jobs],ammo:[...s.ammo],centres:[...s.centres],pendingShot:s.pendingShot?{...s.pendingShot}:null}}
function checkWinner(s){
  const alive=livingPlayers(s);
  if(alive.length<=1){s.gameOver=true;s.winner=alive[0]??null;s.draw=alive.length===0;return true}
  return false;
}
function advance(s){
  s.pendingShot=null;
  if(checkWinner(s))return s;
  for(let k=1;k<=s.players;k++){
    const p=(s.turn+k)%s.players;
    if(livingPlayers(s).includes(p)){s.turn=p;return s}
  }
  s.gameOver=true;s.draw=true;s.winner=null;
  return s;
}
export function legalShotTargets(s,p=s.turn){
  return s.board.map((b,i)=>b.o>=0&&b.o!==p&&neighbors(s.n,i,false).some(j=>s.board[j].o===p)?i:-1).filter(i=>i>=0);
}
export function playMove(state,index){
  if(state.gameOver)throw new Error('game is over');
  if(state.pendingShot)throw new Error('resolve or retain the pending sniper shot first');
  const p=state.turn;
  if(!Number.isInteger(index)||index<0||index>=state.board.length||state.board[index].o!==p)throw new Error('illegal move');
  const s=cloneState(state),wide=isBombSplit(s,index,p);
  s.board[index].v++;
  let split={waves:0,total:0};
  if(s.board[index].v>=4)split=resolveBoard(s.board,s.n,index,p,wide);
  s.ply++;
  // Victory is checked before sniper ammo is earned, as in the browser rules.
  if(checkWinner(s))return {state:s,split};
  if(s.jobs[p]==='sniper'&&split.waves>=3)s.ammo[p]=Math.max(s.ammo[p],sniperPower(split.waves));
  if(s.jobs[p]==='sniper'&&s.ammo[p]>0&&legalShotTargets(s,p).length){
    s.pendingShot={player:p,power:s.ammo[p]};
  }else{
    advance(s);
  }
  return {state:s,split};
}
export function retainSniperShot(state){
  if(!state.pendingShot)throw new Error('no pending sniper shot');
  const s=cloneState(state);
  advance(s);
  return s;
}
export function playSniperShot(state,index){
  if(!state.pendingShot)throw new Error('no pending sniper shot');
  const {player:p,power}=state.pendingShot;
  if(!legalShotTargets(state,p).includes(index))throw new Error('illegal sniper target');
  const s=cloneState(state),cell=s.board[index];
  cell.v+=power;cell.o=p;s.ammo[p]=0;s.pendingShot=null;
  if(cell.v>=4)resolveBoard(s.board,s.n,index,p,false);
  if(!checkWinner(s))advance(s);
  return s;
}
