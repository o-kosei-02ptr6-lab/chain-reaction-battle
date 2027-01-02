/* Two-player prototype tuner. All state transitions delegate to the shared rule engine. */
import { policyPreference, recordPolicyGame } from './policy.mjs';
import {
  createGame, livingPlayers, isBombSplit, resolveBoard, sniperPower,
  playMove, legalShotTargets, playSniperShot, retainSniperShot
} from './engine.mjs';

export const DEFAULT_WEIGHTS = Object.freeze({
  material: 8, energy: 1.15, splitThreat: 1.4, ammo: 1.8,
  mobility: .45, exposureRisk: 1.35, isolationRisk: .8,
  opponentElimination: 2, ownColorLossRisk: 2, winDistance: 1
});
const KEYS = Object.keys(DEFAULT_WEIGHTS);
const BOUNDS = {
  material:[2,16],energy:[.2,3],splitThreat:[.2,5],ammo:[0,5],mobility:[0,3],
  exposureRisk:[0,5],isolationRisk:[0,4],opponentElimination:[0,8],ownColorLossRisk:[0,8],winDistance:[.1,4]
};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const POLICY_MOVE_BONUS=4;
const rng32=seed=>{let x=seed>>>0||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/4294967296}};
export { sniperPower };
export const bomb=(s,i,p)=>isBombSplit(s,i,p);
export function resolve(s,i,p,wide=false){return resolveBoard(s.board,s.n,i,p,wide)}
const alive=s=>livingPlayers(s);
function normalizeState(s,p){
  return {
    n:s.n, players:2, centres:[...(s.centres??[])],
    board:s.board.map(c=>({...c})), jobs:[...(s.jobs??['none','none'])],
    ammo:[...(s.ammo??[0,0])], turn:p, ply:s.ply??0,
    gameOver:false,winner:null,draw:false,pendingShot:s.pendingShot?{...s.pendingShot}:null
  };
}
function evalScore(s,p,w){
  const f=features(s,p);
  return KEYS.reduce((a,k,i)=>a+f[i]*w[k],0);
}
export function move(s,i,p,w=DEFAULT_WEIGHTS){
  let result=playMove(normalizeState(s,p),i);
  if(result.state.pendingShot){
    const targets=legalShotTargets(result.state,p);
    let best=null,bestValue=-Infinity;
    for(const target of targets){
      const candidate=playSniperShot(result.state,target);
      const value=evalScore(candidate,p,w);
      if(value>bestValue){bestValue=value;best=candidate}
    }
    result={state:best??retainSniperShot(result.state),split:result.split};
  }
  return {state:result.state,res:result.split};
}
export function features(s,p){
  const me=s.board.filter(c=>c.o===p),opp=s.board.filter(c=>c.o===1-p);
  const cnt=me.length,oc=opp.length,energy=me.reduce((a,c)=>a+c.v,0);
  let threat=0,exposure=0,isolation=0,mobility=0,lossRisk=0,eliminationThreat=0;
  const orthogonal=i=>{
    const r=Math.floor(i/s.n),c=i%s.n,out=[];
    for(const [dr,dc] of [[-1,0],[1,0],[0,-1],[0,1]]){
      const y=r+dr,x=c+dc;
      if(y>=0&&x>=0&&y<s.n&&x<s.n)out.push(y*s.n+x);
    }
    return out;
  };
  for(let i=0;i<s.board.length;i++){
    const b=s.board[i];if(b.o!==p)continue;
    const ns=orthogonal(i);
    const enemy=ns.filter(j=>s.board[j].o===1-p);
    const friendly=ns.filter(j=>s.board[j].o===p);
    const enemyAdj=enemy.length;
    if(b.v===3)threat+=2.8;else if(b.v===2)threat+=.8;
    threat+=enemyAdj*.16;
    exposure+=enemyAdj*(b.v>=3?2:b.v===2?1:.35);
    if(cnt>1&&friendly.length===0)isolation++;
    // Every owned cell is a legal action, including level-3 cells that
    // can trigger a split immediately. Exposed actions remain discounted.
    mobility+=enemyAdj===0?1:.25;
    // Loss risk is driven by enemy cells that can split immediately,
    // rather than merely by the number of adjacent enemy cells.
    const immediateEnemyThreats=enemy.filter(j=>s.board[j].v===3).length;
    lossRisk+=immediateEnemyThreats*(b.v>=3?2.5:b.v===2?1.4:.8);
  }
  // A level-3 friendly cell can immediately convert adjacent enemy cells
  // when it splits. Count distinct targets, not attackers, to avoid double-counting.
  for(let i=0;i<s.board.length;i++){
    const b=s.board[i];if(b.o!==1-p)continue;
    const attackers=orthogonal(i).filter(j=>s.board[j].o===p&&s.board[j].v===3).length;
    if(attackers>0)eliminationThreat+=Math.min(1,attackers*.5)*(b.v>=2?1.25:1);
  }
  const elim=eliminationThreat;
  const distance=1/(1+oc);
  return [cnt,energy,threat,s.ammo?.[p]??0,mobility,-exposure,-isolation,elim,-lossRisk,distance];
}
export function evaluatePosition(s,p,w=DEFAULT_WEIGHTS){return evalScore(s,p,w)}
function terminalScore(s,root,ply){
  if(!s.gameOver)return null;
  if(s.winner===root)return 1e8-ply;
  if(s.winner===null)return 0;
  return -1e8+ply;
}
function positionScore(s,root,w){
  const terminal=terminalScore(s,root,0);
  if(terminal!==null)return terminal;
  return evalScore(s,root,w)-evalScore(s,1-root,w);
}
function orderedMoves(s,p,w,budget=null,preferredMove=null){
  const out=[];
  // Generate and score every legal move before applying the search budget.
  // A node limit must never silently exclude moves based on board index.
  for(let i=0;i<s.board.length;i++)if(s.board[i].o===p){
    const next=move(s,i,p,w).state;
    const policy=policyPreference(s.board,s.n,i,p);
    out.push({i,next,policy,order:positionScore(next,p,w)+policy*POLICY_MOVE_BONUS});
  }
  out.sort((a,b)=>{
    const ah=budget?.history.get(p+':'+a.i)??0,bh=budget?.history.get(p+':'+b.i)??0;
    const ak=budget?.killers.get(p+':'+(s.ply??0))===a.i?1:0;
    const bk=budget?.killers.get(p+':'+(s.ply??0))===b.i?1:0;
    const ap=a.i===preferredMove?1:0,bp=b.i===preferredMove?1:0;
    return (bp-ap)||(b.order-a.order)||(bk-ak)||(bh-ah)||(a.i-b.i);
  });
  return out;
}
function quiescence(s,root,w,alpha,beta,budget,ply=0,qDepth=budget.quiescenceDepth){
  const terminal=terminalScore(s,root,ply);
  if(terminal!==null)return {value:terminal,complete:true};
  const standPat=positionScore(s,root,w);
  if(qDepth<=0||budget.nodes>=budget.limit)return {value:standPat,complete:budget.nodes<budget.limit};
  const maximizing=s.turn===root;
  if(maximizing){
    if(standPat>=beta)return {value:standPat,complete:true};
    alpha=Math.max(alpha,standPat);
  }else{
    if(standPat<=alpha)return {value:standPat,complete:true};
    beta=Math.min(beta,standPat);
  }
  const forcing=[];
  for(let i=0;i<s.board.length;i++){
    const cell=s.board[i];
    if(cell.o!==s.turn||cell.v!==3)continue;
    const next=move(s,i,s.turn,w).state;
    forcing.push({i,next,order:positionScore(next,root,w)});
  }
  forcing.sort((a,b)=>maximizing?b.order-a.order:a.order-b.order);
  if(!forcing.length)return {value:standPat,complete:true};
  let best=standPat;
  for(const candidate of forcing){
    if(budget.nodes>=budget.limit)return {value:best,complete:false};
    budget.nodes++;budget.quiescenceNodes++;
    const result=quiescence(candidate.next,root,w,alpha,beta,budget,ply+1,qDepth-1);
    if(!result.complete)return {value:best,complete:false};
    if(maximizing){best=Math.max(best,result.value);alpha=Math.max(alpha,best);}
    else{best=Math.min(best,result.value);beta=Math.min(beta,best);}
    if(beta<=alpha)break;
  }
  return {value:best,complete:true};
}
function search(s,root,w,depth,alpha,beta,budget,ply=0){
  const terminal=terminalScore(s,root,ply);
  if(terminal!==null)return {value:terminal,complete:true};
  if(depth===0)return budget.quiescenceEnabled?quiescence(s,root,w,alpha,beta,budget,ply,budget.quiescenceDepth):{value:positionScore(s,root,w),complete:true};
  if(budget.nodes>=budget.limit)return {value:positionScore(s,root,w),complete:false};
  const key=ply+'|'+s.turn+'|'+s.board.map(c=>c.o+','+c.v).join(';')+'|'+s.ammo.join(',')+'|'+s.jobs.join(',');
  const alphaOriginal=alpha,betaOriginal=beta,cached=budget.tt.get(key);
  if(cached&&cached.depth>=depth){
    budget.transpositionHits++;
    if(cached.flag==='exact')return {value:cached.value,complete:true};
    if(cached.flag==='lower')alpha=Math.max(alpha,cached.value);
    else if(cached.flag==='upper')beta=Math.min(beta,cached.value);
    if(alpha>=beta)return {value:cached.value,complete:true};
  }
  budget.nodes++;
  const p=s.turn,preferredMove=budget.transpositionMoveOrdering?cached?.bestMove:null;
  const moves=orderedMoves(s,p,w,budget,preferredMove);
  if(preferredMove!==null&&preferredMove!==undefined&&moves.some(candidate=>candidate.i===preferredMove))budget.transpositionMoveOrders++;
  if(!moves.length)return {value:positionScore(s,root,w),complete:true};
  const maximizing=p===root;
  let best=maximizing?-Infinity:Infinity,bestMove=null;
  for(const candidate of moves){
    if(budget.nodes>=budget.limit)return {value:best,complete:false};
    const result=search(candidate.next,root,w,depth-1,alpha,beta,budget,ply+1);
    if(!result.complete)return {value:best,complete:false};
    const value=result.value;
    if(maximizing?value>best:value<best){best=value;bestMove=candidate.i;}
    if(maximizing){alpha=Math.max(alpha,best)}else{beta=Math.min(beta,best)}
    if(beta<=alpha){
      budget.cutoffs++;
      const killerKey=p+':'+(s.ply??0);
      budget.killers.set(killerKey,candidate.i);
      const historyKey=p+':'+candidate.i;
      budget.history.set(historyKey,(budget.history.get(historyKey)??0)+depth*depth);
      break;
    }
  }
  const flag=best<=alphaOriginal?'upper':best>=betaOriginal?'lower':'exact';
  if(budget.tt.size<50000)budget.tt.set(key,{depth,value:best,flag,bestMove});
  return {value:best,complete:true};
}
export function chooseShot(s,p,w=DEFAULT_WEIGHTS){
  const state=normalizeState(s,p);
  if(!state.pendingShot) return undefined;
  const targets=legalShotTargets(state,p);
  let best=undefined,bestValue=-Infinity;
  for(const target of targets){
    const candidate=playSniperShot(state,target);
    const value=evalScore(candidate,p,w)-evalScore(candidate,1-p,w);
    if(value>bestValue){bestValue=value;best=target}
  }
  return best;
}
export function choose(s,p,w=DEFAULT_WEIGHTS,{depth=4,nodeLimit=1800,stats=null,quiescenceEnabled=true,quiescenceDepth=2,transpositionMoveOrdering=true}={}){
  const started=performance.now(),budget={nodes:0,limit:Math.max(1,nodeLimit),tt:new Map(),killers:new Map(),history:new Map(),transpositionHits:0,transpositionMoveOrders:0,transpositionMoveOrdering,cutoffs:0,quiescenceNodes:0,quiescenceEnabled,quiescenceDepth:Math.max(0,Math.min(5,quiescenceDepth|0))};
  const moves=orderedMoves(s,p,w,budget);
  let best=moves[0]?.i,bestScore=moves[0]?.order??-Infinity;
  let completedDepth=0,completedScore=bestScore;
  // Iterative deepening: only publish a move from a fully completed depth.
  // Promising moves are searched first, improving alpha-beta pruning.
  for(let currentDepth=1;currentDepth<=Math.max(1,depth);currentDepth++){
    let iterationBest=best,iterationScore=-Infinity,alpha=-Infinity,complete=true;
    for(const candidate of moves){
      if(budget.nodes>=budget.limit){complete=false;break}
      const policyBonus=(candidate.policy??0)*POLICY_MOVE_BONUS;
      const result=search(candidate.next,p,w,currentDepth-1,alpha-policyBonus,Infinity,budget,1);
      if(!result.complete){complete=false;break}
      const adjustedValue=result.value+policyBonus;
      if(adjustedValue>iterationScore||(adjustedValue===iterationScore&&candidate.i<iterationBest)){
        iterationScore=adjustedValue;iterationBest=candidate.i;
      }
      alpha=Math.max(alpha,adjustedValue);
    }
    if(!complete)break;
    best=iterationBest;completedScore=iterationScore;completedDepth=currentDepth;
  }
  if(stats){
    stats.nodes=budget.nodes;
    stats.candidates=moves.length;
    stats.elapsedMs=performance.now()-started;
    stats.depth=completedDepth;
    stats.requestedDepth=depth;
    stats.nodeLimit=nodeLimit;
    stats.transpositionHits=budget.transpositionHits;
    stats.transpositionMoveOrders=budget.transpositionMoveOrders;
    stats.cutoffs=budget.cutoffs;
    stats.quiescenceNodes=budget.quiescenceNodes;
    stats.quiescenceDepth=budget.quiescenceDepth;
    stats.score=completedScore;
  }
  return best;
}

function play(seed,wA,wB,jobs=['none','none'],maxPly=240,searchOptionsA={},searchOptionsB={},recordMoves=false){
  let s=createGame({players:2,seed,jobs});
  const metrics=[{moves:0,nodes:0,elapsedMs:0,candidates:0,quiescenceNodes:0,transpositionMoveOrders:0},{moves:0,nodes:0,elapsedMs:0,candidates:0,quiescenceNodes:0,transpositionMoveOrders:0}];
  const moveLog=recordMoves?[]:null;
  const encodeBoard=board=>board.map(c=>c.o<0?0:(c.o*4+c.v+1));
  while(s.ply<maxPly&&!s.gameOver){
    const p=s.turn,options=p===0?searchOptionsA:searchOptionsB,stats={};
    const before=recordMoves?encodeBoard(s.board):null;
    const i=choose(s,p,p===0?wA:wB,{...options,stats});
    if(i===undefined)break;
    metrics[p].moves++;metrics[p].nodes+=stats.nodes??0;
    metrics[p].elapsedMs+=stats.elapsedMs??0;metrics[p].candidates+=stats.candidates??0;metrics[p].quiescenceNodes+=stats.quiescenceNodes??0;metrics[p].transpositionMoveOrders+=stats.transpositionMoveOrders??0;
    const chosenWeights=p===0?wA:wB;
    const transition=move(s,i,p,chosenWeights);
    let counterfactual=[],counterfactualPlayedValue=0;
    if(moveLog){
      const value=next=>evalScore(next,p,chosenWeights)-evalScore(next,1-p,chosenWeights);
      counterfactualPlayedValue=value(transition.state);
      for(let alt=0;alt<s.board.length;alt++)if(alt!==i&&s.board[alt].o===p){
        const alternative=move(s,alt,p,chosenWeights).state;
        counterfactual.push({cell:alt,value:value(alternative)});
      }
    }
    s=transition.state;
    if(moveLog)moveLog.push({ply:s.ply,player:p,cell:i,before,after:encodeBoard(s.board),splitWaves:transition.res?.waves??0,explodedCells:transition.res?.total??0,counterfactual,counterfactualPlayedValue,search:{depth:stats.depth??0,nodes:stats.nodes??0,quiescenceNodes:stats.quiescenceNodes??0,elapsedMs:Math.round((stats.elapsedMs??0)*100)/100}});
  }
  const a=alive(s);
  const scoreA=s.gameOver?(s.winner===0?1:s.winner===null?.5:0):.5;
  const finalAdvantageA=evalScore(s,0,wA)-evalScore(s,1,wA);
  const finalAdvantageB=evalScore(s,1,wB)-evalScore(s,0,wB);
  const positionScale=40;
  const positionAdjustedScoreA=s.gameOver?scoreA:0.5+0.5*Math.tanh(finalAdvantageA/positionScale);
  const positionAdjustedScoreB=s.gameOver?1-scoreA:0.5+0.5*Math.tanh(finalAdvantageB/positionScale);
  // Only unresolved games receive a conservative position-based tie-break score.
  // The adjustment is capped at +/-0.25, preserving actual wins/losses as decisive.
  const drawPositionWeight=0.25;
  const drawAdjustedScoreA=0.5+drawPositionWeight*Math.tanh(finalAdvantageA/positionScale);
  const drawAdjustedScoreB=0.5+drawPositionWeight*Math.tanh(finalAdvantageB/positionScale);
  return {scoreA,scoreB:1-scoreA,positionAdjustedScoreA,positionAdjustedScoreB,
    drawAdjustedScoreA,drawAdjustedScoreB,drawPositionWeight,
    finalAdvantageA,finalAdvantageB,positionScale,plies:s.ply,
    draw:!s.gameOver||s.draw||a.length!==1,metrics,...(moveLog?{moves:moveLog}: {})};
}
function paired(runMatch,candidate,baseline,seeds,onGame=null){
  let score=0,games=0,plies=0,decisive=0;
  const pairedScores=[];
  for(const seed of seeds){
    let pairScore=0;
    for(const swap of [false,true]){
      const r=runMatch({weightsA:swap?baseline:candidate,weightsB:swap?candidate:baseline,seed,swap,maxPly:180,searchOptions:{depth:4,nodeLimit:1800},recordMoves:!!onGame});
      if(onGame)onGame(r);
      const candidateScore=r.draw?(swap?r.drawAdjustedScoreB:r.drawAdjustedScoreA):(swap?r.scoreB:r.scoreA);
      score+=candidateScore;pairScore+=candidateScore;games++;plies+=r.plies;decisive+=Number(!r.draw);
    }
    pairedScores.push(pairScore/2);
  }
  const winScore=score/games;
  const variance=pairedScores.reduce((sum,x)=>sum+(x-winScore)**2,0)/Math.max(1,pairedScores.length-1);
  const standardError=Math.sqrt(variance/Math.max(1,pairedScores.length));
  return {winScore,games,averagePlies:plies/games,decisive,pairedScores,standardError,
    lower95:Math.max(0,winScore-1.96*standardError),upper95:Math.min(1,winScore+1.96*standardError)};
}
export function runMatch({weightsA,weightsB,seed,swap=false,jobs=['none','none'],maxPly=240,searchOptions={},searchOptionsA=searchOptions,searchOptionsB=searchOptions,recordMoves=false}){
  return play(seed,weightsA,weightsB,jobs,maxPly,searchOptionsA,searchOptionsB,recordMoves);
}

/* Paired, seat-swapped comparison of one-ply and bounded alpha-beta search. */
export function benchmarkSearch({seeds=[11,23,47,89,131,173,211,257,307,359],weights=DEFAULT_WEIGHTS,jobs=['none','none'],maxPly=120,nodeLimit=1800}={}){
  const started=performance.now(),games=[];
  let candidateScore=0,baselineScore=0,totalPlies=0,draws=0;
  const seatResults={candidate:{first:0,second:0},baseline:{first:0,second:0}};
  const aggregate={candidate:{moves:0,nodes:0,elapsedMs:0,candidates:0},baseline:{moves:0,nodes:0,elapsedMs:0,candidates:0}};
  for(const seed of seeds)for(const swap of [false,true]){
    const candidateOptions={depth:2,nodeLimit},baselineOptions={depth:1,nodeLimit};
    const result=runMatch({
      weightsA:weights,weightsB:weights,seed,jobs,maxPly,swap,
      searchOptionsA:swap?baselineOptions:candidateOptions,
      searchOptionsB:swap?candidateOptions:baselineOptions
    });
    const candidate=swap?result.scoreB:result.scoreA;
    const baseline=swap?result.scoreA:result.scoreB;
    const cm=result.metrics[swap?1:0],bm=result.metrics[swap?0:1];
    candidateScore+=candidate;baselineScore+=baseline;
    seatResults.candidate[swap?'second':'first']+=candidate;
    seatResults.baseline[swap?'first':'second']+=baseline;
    totalPlies+=result.plies;draws+=Number(result.draw);
    for(const key of Object.keys(aggregate.candidate)){
      aggregate.candidate[key]+=cm[key];aggregate.baseline[key]+=bm[key];
    }
    games.push({seed,swap,candidateScore:candidate,baselineScore:baseline,plies:result.plies});
  }
  const count=games.length;
  const summarize=x=>({moves:x.moves,nodes:x.nodes,elapsedMs:x.elapsedMs,
    averageMsPerMove:x.moves?x.elapsedMs/x.moves:0,
    averageNodesPerMove:x.moves?x.nodes/x.moves:0,
    averageCandidatesPerMove:x.moves?x.candidates/x.moves:0});
  return {
    games:count,pairedSeeds:seeds.length,
    candidateScore:candidateScore/count,baselineScore:baselineScore/count,
    scoreDelta:(candidateScore-baselineScore)/count,
    seatScores:{
      candidate:{first:seatResults.candidate.first/seeds.length,second:seatResults.candidate.second/seeds.length},
      baseline:{first:seatResults.baseline.first/seeds.length,second:seatResults.baseline.second/seeds.length}
    },
    candidateWinRate:games.filter(g=>g.candidateScore===1).length/count,
    baselineWinRate:games.filter(g=>g.baselineScore===1).length/count,
    averagePlies:totalPlies/count,draws,elapsedMs:performance.now()-started,
    candidateMetrics:summarize(aggregate.candidate),baselineMetrics:summarize(aggregate.baseline),
    gamesDetail:games
  };
}

export function tune({rounds=8,seedsPerRound=6,seed=20261222,initialWeights=DEFAULT_WEIGHTS,jobs=['none','none'],resume=null,onRound=null,initialPolicy={}}={}) {
  let champion={...(resume?.champion??initialWeights)};
  const random=rng32(seed),history=[...(resume?.history??[])],policyStats={...(resume?.policyStats??initialPolicy)};
  let accepted=resume?.accepted??0;
  const completed=resume?.completedRounds??0;
  // Each completed round consumes 10 direction values, seedsPerRound proposal seeds,
  // and seedsPerRound confirmation seeds from the deterministic PRNG.
  for(let i=0;i<completed*(KEYS.length+2*seedsPerRound);i++)random();
  for(let r=completed;r<rounds;r++){
    const d=Object.fromEntries(KEYS.map(k=>[k,random()<.5?-1:1])),plus={},minus={};
    for(const k of KEYS){const step=.12*Math.max(.25,Math.abs(champion[k]));plus[k]=clamp(champion[k]+step*d[k],...BOUNDS[k]);minus[k]=clamp(champion[k]-step*d[k],...BOUNDS[k])}
    const seeds=Array.from({length:seedsPerRound},()=>Math.floor(random()*0x7fffffff));
    const collect=r=>recordPolicyGame(policyStats,r.moves,6,r.scoreA);
    const a=paired(x=>runMatch({...x,jobs}),plus,champion,seeds,collect),b=paired(x=>runMatch({...x,jobs}),minus,champion,seeds,collect);
    const diff=a.winScore-b.winScore,proposal={};
    for(const k of KEYS)proposal[k]=clamp(champion[k]+(.12/Math.sqrt(r+1))*(diff/.24)*d[k],...BOUNDS[k]);
    const confirmSeeds=Array.from({length:seedsPerRound},()=>Math.floor(random()*0x7fffffff));
    const confirm=paired(x=>runMatch({...x,jobs}),proposal,champion,confirmSeeds,collect);
    // Match the final adoption standard: a strong score and a paired
    // lower confidence bound above 50%, rather than accepting noisy gains.
    const adopted=confirm.winScore>=.55&&confirm.lower95>.50;
    if(adopted){champion=proposal;accepted++}
    history.push({round:r+1,adopted,plusScore:a.winScore,minusScore:b.winScore,gradientSignal:diff,confirmationScore:confirm.winScore,confirmationLower95:confirm.lower95,confirmationUpper95:confirm.upper95,games:a.games+b.games+confirm.games,averagePlies:confirm.averagePlies,weights:{...champion}});
    onRound?.({completedRounds:r+1,champion:{...champion},accepted,history:[...history],policyStats});
  }
  return {weights:champion,accepted,attempted:rounds,history,jobs,policyStats};
}
