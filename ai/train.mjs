import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tune, runMatch } from './autotune.mjs';

const path='ai/weights.json';
const previous=JSON.parse(fs.readFileSync(path,'utf8'));
const baseline={...previous.weights};
const started=Date.now();

// Search-depth-4 iterative-deepening trial. Randomize training seeds as well as holdout seeds,
// so repeated runs do not keep optimizing against the same small set of positions.
const trainingSeed=randomBytes(4).readUInt32LE(0)||1;
const tuned=tune({
  rounds:18,
  seedsPerRound:8,
  seed:trainingSeed,
  initialWeights:baseline,
  jobs:['none','none']
});

const validationGamesPerSeat=200;
const seedSet=new Set();
while(seedSet.size<validationGamesPerSeat){
  seedSet.add(randomBytes(4).readUInt32LE(0)||1);
}
const validationSeeds=[...seedSet];
let score=0,wins=0,losses=0,draws=0;
let firstScore=0,secondScore=0,totalPlies=0,decisive=0;
const outcomes=[],pairedScores=[];
for(const seed of validationSeeds){
  // Each seed is a paired comparison: both agents play once as first and once as second.
  const seedScores=[];
  for(const swap of [false,true]){
    const r=runMatch({
      weightsA:swap?baseline:tuned.weights,
      weightsB:swap?tuned.weights:baseline,
      seed,
      jobs:['none','none'],
      maxPly:180,
      searchOptions:{depth:4,nodeLimit:1800}
    });
    const candidateScore=swap?r.scoreB:r.scoreA;
    score+=candidateScore;
    totalPlies+=r.plies;
    decisive+=Number(!r.draw);
    if(swap)secondScore+=candidateScore;else firstScore+=candidateScore;
    outcomes.push(candidateScore);
    seedScores.push(candidateScore);
    if(candidateScore===1)wins++;else if(candidateScore===0)losses++;else draws++;
  }
  pairedScores.push((seedScores[0]+seedScores[1])/2);
}
const validationGames=outcomes.length;
const validationScore=score/validationGames;
const pairedVariance=pairedScores.reduce((sum,x)=>sum+(x-validationScore)**2,0)/(pairedScores.length-1);
const standardError=Math.sqrt(pairedVariance/pairedScores.length);
const confidence95={
  lower:Math.max(0,validationScore-1.96*standardError),
  upper:Math.min(1,validationScore+1.96*standardError)
};
const seatScores={
  first:firstScore/validationSeeds.length,
  second:secondScore/validationSeeds.length
};
// Complementary seat scores expose first-player advantage in the baseline itself.
const baselineSeatScores={
  first:1-seatScores.second,
  second:1-seatScores.first
};
// Require both a meaningful point estimate and evidence that the result is above parity.
// Also reject candidates that only win from one seat.
const adopted=tuned.accepted>0 &&
  validationScore>=0.55 &&
  confidence95.lower>0.50 &&
  seatScores.first>=0.50 &&
  seatScores.second>=0.50;
const finalWeights=adopted?tuned.weights:baseline;
const report={
  generatedAt:new Date().toISOString(),
  configuration:{
    rounds:18,seedsPerRound:8,trainingSeed,
    trainingMaxPly:180,trainingNodeLimit:1800,
    trainingGames:tuned.history.reduce((n,h)=>n+h.games,0),
    validationGames,validationSeeds:validationSeeds.length,
    validationSeedsList:validationSeeds,
    maxPly:180,nodeLimit:1800,seatSwapped:true,
    validationMethod:'fresh paired seeds; candidate and baseline swap seats; 95% CI calculated from per-seed paired mean scores; score 1/0.5/0',pairedConfidenceIntervals:true
  },
  previousWeights:baseline,
  proposedWeights:tuned.weights,
  acceptedRounds:tuned.accepted,
  attemptedRounds:tuned.attempted,
  validation:{
    games:validationGames,score:validationScore,wins,losses,draws,
    seatScores,baselineSeatScores,averagePlies:totalPlies/validationGames,
    decisiveGames:decisive,drawRate:draws/validationGames,standardError,confidence95,
    adoptionThreshold:0.55,requiredLowerBound:0.50
  },
  adopted,finalWeights,history:tuned.history,
  elapsedMs:Date.now()-started
};
fs.mkdirSync('artifacts',{recursive:true});
fs.writeFileSync('artifacts/training-report.json',JSON.stringify(report,null,2));
if(adopted){
  const updated={
    ...previous,weights:finalWeights,
    accepted:(previous.accepted??0)+tuned.accepted,
    attempted:(previous.attempted??0)+tuned.attempted,
    history:[...(previous.history??[]),...tuned.history].slice(-100),
    lastTraining:{
      generatedAt:report.generatedAt,validationScore,validationGames,
      confidence95,seatScores,baselineSeatScores
    }
  };
  fs.writeFileSync(path,JSON.stringify(updated,null,2)+'\\n');
}
console.log(JSON.stringify({
  acceptedRounds:tuned.accepted,validation:report.validation,adopted,
  elapsedMs:report.elapsedMs
},null,2));
