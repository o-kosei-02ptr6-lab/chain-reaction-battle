import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tune, runMatch } from './autotune.mjs';
import { setLearnedPolicy } from './policy.mjs';

const weightsPath='ai/weights.json';
const policyPath='ai/policy.json';
const initialPolicy=fs.existsSync(policyPath)?JSON.parse(fs.readFileSync(policyPath,'utf8')):{};
setLearnedPolicy(initialPolicy);
const checkpointPath='.training-checkpoint.json';
const previous=JSON.parse(fs.readFileSync(weightsPath,'utf8'));
const baseline={...previous.weights};
const started=Date.now();
const trainingSeed=randomBytes(4).readUInt32LE(0)||1;
const trainingRounds=30,seedsPerRound=6,validationGamesPerSeat=200;
const checkpointExists=fs.existsSync(checkpointPath);
let checkpoint=checkpointExists?JSON.parse(fs.readFileSync(checkpointPath,'utf8')):null;
let restartLegacyPolicyCheckpoint=false;
if(checkpoint && (checkpoint.version!==3 || checkpoint.trainingSeed==null)){
  // A policy schema change requires fresh move-outcome sampling. Old checkpoints
  // contain completed rounds without transition-pattern observations.
  checkpoint=null;
  restartLegacyPolicyCheckpoint=true;
}
let diagnosticGames=checkpoint?.diagnosticGames??[];

// Older validation-phase checkpoints may predate outcome-trained move policy.
// Such checkpoints cannot be treated as completed policy training: restart the
// tuning phase with the same seed so every sampled move receives an outcome.
if(checkpoint?.phase==='validation' &&
   (!checkpoint.tuned?.policyStats || Object.keys(checkpoint.tuned.policyStats).length===0)){
  checkpoint=null;
  diagnosticGames=[];
  restartLegacyPolicyCheckpoint=true;
}

function persistCheckpoint(data){
  // Keep checkpoints on the runner; the workflow uploads them as an artifact.
  // Never commit/push checkpoint files, which generated unwanted GitHub emails.
  fs.writeFileSync(checkpointPath,JSON.stringify(data,null,2)+'\n');
}
const seed=checkpoint?.trainingSeed??trainingSeed;
let tuned;
if(checkpoint?.phase==='validation'){
  tuned=checkpoint.tuned;
}else{
  tuned=tune({
    rounds:trainingRounds,seedsPerRound,seed,initialWeights:baseline,
    resume:checkpoint?.phase==='tuning'?checkpoint:null,initialPolicy,
    onRound:progress=>{setLearnedPolicy(progress.policyStats);persistCheckpoint({version:3,phase:'tuning',trainingSeed:seed,...progress})}
  });
  checkpoint={version:3,phase:'validation',trainingSeed:seed,tuned,
    validationSeeds:[],completedValidationSeeds:0,score:0,wins:0,losses:0,draws:0,
    firstScore:0,secondScore:0,rawScore:0,rawFirstScore:0,rawSecondScore:0,
    totalPlies:0,decisive:0,outcomes:[],pairedScores:[],pairedRawScores:[]};
  const old=checkpointExists?JSON.parse(fs.readFileSync(checkpointPath,'utf8')):null;
  if(old?.phase==='validation' && !restartLegacyPolicyCheckpoint) checkpoint=old;
  else persistCheckpoint(checkpoint);
}
const seedSet=new Set(checkpoint.validationSeeds??[]);
if(seedSet.size===0){while(seedSet.size<validationGamesPerSeat)seedSet.add(randomBytes(4).readUInt32LE(0)||1);checkpoint.validationSeeds=[...seedSet];persistCheckpoint(checkpoint);}
const validationSeeds=checkpoint.validationSeeds;
let {score=0,wins=0,losses=0,draws=0,firstScore=0,secondScore=0,
  rawScore=checkpoint.rawScore??checkpoint.score??0,
  rawFirstScore=checkpoint.rawFirstScore??checkpoint.firstScore??0,
  rawSecondScore=checkpoint.rawSecondScore??checkpoint.secondScore??0,
  totalPlies=0,decisive=0,outcomes=[],pairedScores=[],
  pairedRawScores=checkpoint.pairedRawScores??checkpoint.pairedScores??[]}=checkpoint;
for(let si=checkpoint.completedValidationSeeds??0;si<validationSeeds.length;si++){
  const seedValue=validationSeeds[si],seedScores=[],seedRawScores=[];
  for(const swap of [false,true]){
    const r=runMatch({weightsA:swap?baseline:tuned.weights,weightsB:swap?tuned.weights:baseline,seed:seedValue,jobs:['none','none'],maxPly:180,searchOptions:{depth:4,nodeLimit:1800},recordMoves:si<3});
    const rawCandidateScore=swap?r.scoreB:r.scoreA;
    const candidateScore=r.draw
      ? (swap?r.drawAdjustedScoreB:r.drawAdjustedScoreA)
      : rawCandidateScore;
    score+=candidateScore;rawScore+=rawCandidateScore;
    totalPlies+=r.plies;decisive+=Number(!r.draw);
    if(swap){secondScore+=candidateScore;rawSecondScore+=rawCandidateScore;}
    else{firstScore+=candidateScore;rawFirstScore+=rawCandidateScore;}
    outcomes.push(candidateScore);seedScores.push(candidateScore);seedRawScores.push(rawCandidateScore);
    if(si<3 && Array.isArray(r.moves) && r.moves.length){
      const replayStart=r.moves[0].before.map(v=>Number(v).toString(36)).join('');
      const replayMoves=r.moves.map(m=>Number(m.cell).toString(36)).join('');
      diagnosticGames.push({seed:seedValue,candidateSeat:swap?"second":"first",swap,score:rawCandidateScore,candidateScore,draw:r.draw,plies:r.plies,finalAdvantageCandidate:swap?r.finalAdvantageB:r.finalAdvantageA,start:replayStart,moves:replayMoves});
    }
    if(rawCandidateScore===1)wins++;else if(rawCandidateScore===0)losses++;else draws++;
  }
  pairedScores.push((seedScores[0]+seedScores[1])/2);
  pairedRawScores.push((seedRawScores[0]+seedRawScores[1])/2);
  persistCheckpoint({version:3,phase:'validation',trainingSeed:seed,tuned,validationSeeds,completedValidationSeeds:si+1,score,wins,losses,draws,firstScore,secondScore,rawScore,rawFirstScore,rawSecondScore,totalPlies,decisive,outcomes,pairedScores,pairedRawScores,diagnosticGames});
}
const validationGames=outcomes.length,validationScore=score/validationGames;
const pairedVariance=pairedScores.reduce((sum,x)=>sum+(x-validationScore)**2,0)/(pairedScores.length-1);
const standardError=Math.sqrt(pairedVariance/pairedScores.length);
const confidence95={lower:Math.max(0,validationScore-1.96*standardError),upper:Math.min(1,validationScore+1.96*standardError)};
const rawValidationScore=rawScore/validationGames;
const rawPairedVariance=pairedRawScores.reduce((sum,x)=>sum+(x-rawValidationScore)**2,0)/(pairedRawScores.length-1);
const rawStandardError=Math.sqrt(rawPairedVariance/pairedRawScores.length);
const rawConfidence95={lower:Math.max(0,rawValidationScore-1.96*rawStandardError),upper:Math.min(1,rawValidationScore+1.96*rawStandardError)};
const seatScores={first:firstScore/validationSeeds.length,second:secondScore/validationSeeds.length};
const baselineSeatScores={first:1-seatScores.second,second:1-seatScores.first};
const rawSeatScores={first:rawFirstScore/validationSeeds.length,second:rawSecondScore/validationSeeds.length};
const adopted=tuned.accepted>0&&validationScore>=.55&&confidence95.lower>.50&&rawValidationScore>=.50&&rawConfidence95.lower>.48&&seatScores.first>=.50&&seatScores.second>=.50;
const finalWeights=adopted?tuned.weights:baseline;
const trainingGames=tuned.history.reduce((n,h)=>n+h.games,0);
const report={generatedAt:new Date().toISOString(),configuration:{rounds:trainingRounds,seedsPerRound,trainingSeed,tuningAcceptance:{minimumScore:0.55,pairedLower95Above:0.50},trainingMaxPly:180,trainingNodeLimit:1800,trainingGames,validationGames,validationSeeds:validationSeeds.length,validationSeedsList:validationSeeds,maxPly:180,nodeLimit:1800,seatSwapped:true,validationMethod:'fresh paired seeds; candidate and baseline swap seats; decisive outcomes score 1/0; draws score 0.5 plus bounded position adjustment 0.25*tanh(finalAdvantage/40); paired 95% CI',drawScoring:{enabled:true,formula:'0.5 + 0.25 * tanh(candidate-perspective finalAdvantage / 40)',maxAdjustment:0.25,decisiveResultsUnaffected:true}},previousWeights:baseline,proposedWeights:tuned.weights,acceptedRounds:tuned.accepted,attemptedRounds:tuned.attempted,validation:{games:validationGames,score:validationScore,rawWinScore:rawValidationScore,rawConfidence95,wins,losses,draws,seatScores,rawSeatScores,baselineSeatScores,averagePlies:totalPlies/validationGames,decisiveGames:decisive,drawRate:draws/validationGames,standardError,confidence95,adoptionThreshold:.55,requiredLowerBound:.50,drawScoring:{weight:0.25,positionScale:40}},adopted,finalWeights,history:tuned.history,policyLearning:{patterns:Object.keys(tuned.policyStats??initialPolicy).length,totalSamples:Object.values(tuned.policyStats??initialPolicy).reduce((n,x)=>n+x.wins+x.draws+x.losses,0),method:'3x3 local patterns + observed transition outcomes + counterfactual legal-alternative comparisons; policy learns action-level relative value and guides move ordering'},diagnostics:{sampleGames:diagnosticGames.length,recordedSeeds:3,description:'First three paired validation seeds with per-ply board states, selected cells, split waves and search stats.'},diagnosticGames,elapsedMs:Date.now()-started};

fs.writeFileSync(policyPath,JSON.stringify(tuned.policyStats??initialPolicy,null,2)+'\n');
fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/training-report.json',JSON.stringify(report,null,2));
const replayPath='web/replays/latest.json';
let previousReplay={games:[]};
if(fs.existsSync(replayPath)){try{previousReplay=JSON.parse(fs.readFileSync(replayPath,'utf8'));}catch{}}
const newReplayGames=diagnosticGames.filter(g=>g.start&&g.moves).map(g=>({
  seed:g.seed,swap:g.swap,candidateSeat:g.candidateSeat,candidateScore:g.candidateScore,
  draw:g.draw,plies:g.plies,scoreEnabled:1,start:g.start,moves:g.moves
}));
fs.mkdirSync('web/replays',{recursive:true});
fs.writeFileSync(replayPath,JSON.stringify({
  format:'chain-reaction-replay',
  generatedAt:report.generatedAt,
  runId:process.env.GITHUB_RUN_ID??null,
  games:[...(previousReplay.games??[]),...newReplayGames].slice(-20)
},null,2)+'\n');

if(adopted){const updated={...previous,weights:finalWeights,accepted:(previous.accepted??0)+tuned.accepted,attempted:(previous.attempted??0)+tuned.attempted,history:[...(previous.history??[]),...tuned.history].slice(-100),lastTraining:{generatedAt:report.generatedAt,validationScore,rawWinScore:rawValidationScore,validationGames,confidence95,rawConfidence95,seatScores,rawSeatScores,baselineSeatScores}};fs.writeFileSync(weightsPath,JSON.stringify(updated,null,2)+'\n');}
console.log(JSON.stringify({trainingGames,acceptedRounds:tuned.accepted,validation:report.validation,adopted,elapsedMs:report.elapsedMs},null,2));
