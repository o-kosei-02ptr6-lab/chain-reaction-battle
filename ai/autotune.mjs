/* Chain Reaction Battle: rule-based self-play weight tuner (2-player prototype; risk-feature sign correction applied).
 * Implements the v10 board, split, Bombardier and Sniper rules for offline tuning.
 * It does not alter the HTML app. Node.js 18+.
 */
import fs from 'node:fs';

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
const rng32=(seed)=>{let x=seed>>>0||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/4294967296}};
function neighbors(n,i,diag=true,range=1){const r=i/n|0,c=i%n,out=[];for(let dr=-range;dr<=range;dr++)for(let dc=-range;dc<=range;dc++){if(!dr&&!dc)continue;if(!diag&&dr!==0&&dc!==0)continue;if(!diag&&Math.abs(dr)+Math.abs(dc)>range)continue;const y=r+dr,x=c+dc;if(y>=0&&x>=0&&y<n&&x<n)out.push(y*n+x)}return out}
function makeGame(seed,job0='none',job1='none'){
 const rnd=rng32(seed),n=6,board=Array.from({length:36},()=>({v:0,o:-1}));
 const centres=[];for(let p=0;p<2;p++){const opts=[];for(let i=0;i<36;i++){const r=i/6|0,c=i%6;if(centres.some(j=>Math.abs((j/6|0)-r)<=1&&Math.abs(j%6-c)<=1))continue;opts.push(i)}centres.push(opts[Math.floor(rnd()*opts.length)])}
 for(let p=0;p<2;p++)for(const j of neighbors(n,centres[p],false))board[j]={v:1,o:p};
 return {n,board,turn:0,ammo:[0,0],jobs:[job0,job1],ply:0,seed};
}
function alive(s){return [0,1].filter(p=>s.board.some(c=>c.o===p))}
export function bomb(s,i,p){return s.jobs[p]==='bomb'&&neighbors(s.n,i,true).reduce((a,j)=>a+s.board[j].v,0)>=13}
export function sniperPower(waves){return waves>=5?3:waves===4?2:waves>=3?1:0}\nexport function resolve(s,i,p,wide=false){let q=[{i,wide}],waves=0,total=0;while(q.length){waves++;const next=[];for(const x of q){const b=s.board[x.i];if(b.v<4)continue;const rad=x.wide?2:1;b.v=0;b.o=-1;total++;for(const j of neighbors(s.n,x.i,false,rad)){s.board[j].v++;s.board[j].o=p;if(s.board[j].v>=4)next.push({i:j,wide:false})}}q=next;if(waves>80)throw Error('split loop guard')}return {waves,total}}
function clone(s){return {...s,board:s.board.map(c=>({...c})),ammo:[...s.ammo],jobs:[...s.jobs]}}
export function move(s,i,p,w=DEFAULT_WEIGHTS){const t=clone(s),wide=bomb(t,i,p);t.board[i].v++;let res={waves:0,total:0};if(t.board[i].v>=4)res=resolve(t,i,p,wide);if(alive(t).length<=1)return {state:t,res};if(t.jobs[p]==='sniper'&&res.waves>=3)t.ammo[p]=Math.max(t.ammo[p],sniperPower(res.waves));
 // Sniper's post-turn choice: greedy best target or retain ammo.
 if(t.jobs[p]==='sniper'&&t.ammo[p]>0){let best=null,bestVal=-Infinity;for(let j=0;j<t.board.length;j++){const b=t.board[j];if(b.o<0||b.o===p||!neighbors(t.n,j,false).some(k=>t.board[k].o===p))continue;const u=clone(t);u.board[j].v+=u.ammo[p];u.board[j].o=p;u.ammo[p]=0;if(u.board[j].v>=4)resolve(u,j,p,false);const v=features(u,p).reduce((a,x,k)=>a+x*w[KEYS[k]],0);if(v>bestVal){bestVal=v;best=u}}if(best)t.board=best.board,t.ammo=best.ammo}
 t.ply++;t.turn=1-p;return {state:t,res};}
export function features(s,p){const me=s.board.filter(c=>c.o===p),opp=s.board.filter(c=>c.o===1-p);const cnt=me.length,oc=opp.length,energy=me.reduce((a,c)=>a+c.v,0);let threat=0,exposure=0,isolation=0,mobility=0,lossRisk=0;for(let i=0;i<s.board.length;i++){const b=s.board[i];if(b.o!==p)continue;if(b.v===3)threat+=2.8;else if(b.v===2)threat+=.8;const ns=neighbors(s.n,i,false);const enemyAdj=ns.filter(j=>s.board[j].o===1-p).length;const friendlyAdj=ns.filter(j=>s.board[j].o===p).length;threat+=enemyAdj*.16;exposure+=enemyAdj*(b.v>=3?2:b.v===2?1:.35);if(cnt>1&&friendlyAdj===0)isolation++;if(b.v<3)mobility++;lossRisk+=enemyAdj*(b.v>=3?1.5:b.v===2?.5:.1)}
 const elim=oc===0?1:1/(1+oc);const distance=1/Math.max(1,oc);return [cnt,energy,threat,s.ammo[p],mobility,-exposure,-isolation,elim,-lossRisk,distance]}
function evalScore(s,p,w){const f=features(s,p);return KEYS.reduce((a,k,i)=>a+f[i]*w[k],0)}
function choose(s,p,w){const opts=[];for(let i=0;i<s.board.length;i++)if(s.board[i].o===p){const t=move(s,i,p,w).state;const a=alive(t);let v;if(a.length===1)v=a[0]===p?1e8:-1e8;else v=evalScore(t,p,w)-evalScore(t,1-p,w)*.25;opts.push({i,v})}opts.sort((a,b)=>b.v-a.v);return opts[0]?.i}
function play(seed,wA,wB,jobs=['none','none'],maxPly=240){let s=makeGame(seed,...jobs);while(s.ply<maxPly){const a=alive(s);if(a.length<=1)break;if(!a.includes(s.turn)){s.turn=1-s.turn;continue}const p=s.turn,i=choose(s,p,p===0?wA:wB);if(i===undefined)break;s=move(s,i,p).state}const a=alive(s);let scoreA,scoreB;if(a.length===1){scoreA=a[0]===0?1:0;scoreB=1-scoreA}else{scoreA=.5;scoreB=.5}return {scoreA,scoreB,plies:s.ply,draw:a.length!==1}}
function paired(runMatch,candidate,baseline,seeds){let score=0,games=0,plies=0,decisive=0;for(const seed of seeds){for(const swap of [false,true]){const r=runMatch({weightsA:swap?baseline:candidate,weightsB:swap?candidate:baseline,seed,swap});score+=swap?r.scoreB:r.scoreA;games++;plies+=r.plies;decisive+=Number(!r.draw)}}return {winScore:score/games,games,averagePlies:plies/games,decisive}}
export function runMatch({weightsA,weightsB,seed,swap=false,jobs=['none','none'],maxPly=240}){return play(seed,weightsA,weightsB,jobs,maxPly)}
export function tune({rounds=8,seedsPerRound=6,seed=20261222,initialWeights=DEFAULT_WEIGHTS,jobs=['none','none']}={}){let champion={...initialWeights};const random=rng32(seed),history=[];let accepted=0;for(let r=0;r<rounds;r++){const d=Object.fromEntries(KEYS.map(k=>[k,random()<.5?-1:1]));const plus={},minus={};for(const k of KEYS){const step=.12*Math.max(.25,Math.abs(champion[k]));plus[k]=clamp(champion[k]+step*d[k],...BOUNDS[k]);minus[k]=clamp(champion[k]-step*d[k],...BOUNDS[k])}const seeds=Array.from({length:seedsPerRound},()=>Math.floor(random()*0x7fffffff));const a=paired(x=>runMatch({...x,jobs}),plus,champion,seeds),b=paired(x=>runMatch({...x,jobs}),minus,champion,seeds);const diff=a.winScore-b.winScore,proposal={};for(const k of KEYS)proposal[k]=clamp(champion[k]+(.12/Math.sqrt(r+1))*(diff/.24)*d[k],...BOUNDS[k]);const confirmSeeds=Array.from({length:seedsPerRound},()=>Math.floor(random()*0x7fffffff));const confirm=paired(x=>runMatch({...x,jobs}),proposal,champion,confirmSeeds);const adopted=confirm.winScore>=.515;if(adopted){champion=proposal;accepted++}history.push({round:r+1,adopted,confirmationScore:confirm.winScore,games:a.games+b.games+confirm.games,averagePlies:confirm.averagePlies,weights:{...champion}})}return {weights:champion,accepted,attempted:rounds,history,jobs}}
if(import.meta.url===`file://${process.argv[1]}`){const started=Date.now();const result=tune({rounds:4,seedsPerRound:3,jobs:['none','none']});fs.writeFileSync('/mnt/data/chain_ai_tuned_weights.json',JSON.stringify(result,null,2));console.log(JSON.stringify({accepted:result.accepted,attempted:result.attempted,history:result.history.map(h=>({round:h.round,adopted:h.adopted,confirmationScore:h.confirmationScore,games:h.games,averagePlies:h.averagePlies})),weights:result.weights,elapsedMs:Date.now()-started},null,2))}