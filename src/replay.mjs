// Replays a JSON Lines fixture. No network, key, wallet or trading endpoint.
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {Engine} from './engine.mjs';
import {WalletBook} from './wallets.mjs';
import {ContextBook} from './context.mjs';
const path=process.argv[2];
if(!path){console.error('Usage: npm run replay -- path/to/snapshots.jsonl');process.exit(1);}
const engine=new Engine(), wallets=new WalletBook(), context=new ContextBook();
let contextReports=0;
let source=null, first=0, last=0, n=0;
const lines=createInterface({input:createReadStream(path),crlfDelay:Infinity});
for await(const line of lines){
  if(!line.trim())continue;
  const s=JSON.parse(line);n++;
  if(!Number.isFinite(s.ts)||s.ts<last)throw Error('Records must be chronological');
  if(s.type==='wallet-sample'){wallets.record(s,s.ts);last=s.ts;continue;}
  if(s.type==='wallet-buy'){wallets.observeEarly(s,s.ts);last=s.ts;continue;}
  if(s.type==='context'||s.type==='forensics'){
    if(source&&source!==s.source)throw Error('Do not mix synthetic and observed context');
    if(!(s.type==='forensics'?context.addForensics(s):context.add(s)))throw Error('Invalid or out-of-order context');
    source=s.source;last=s.ts;
    if(engine.positions.has(s.mint)){
      contextReports++;
      console.log(JSON.stringify({ts:s.ts,mint:s.mint,action:'context-review',context:context.at(s.mint,s.ts,s.source)}));
    }
    continue;
  }
  if(s.type!=='snapshot')throw Error('Unsupported record type: '+s.type);
  if(!['synthetic','observed-snapshot'].includes(s.source))throw Error('Unknown snapshot source');
  if(source&&source!==s.source)throw Error('Do not mix synthetic and observed snapshots');
  source=s.source;first ||= s.ts;last=s.ts;
  // Wallet scores must come from history, not user-supplied activity counts.
  s.activity={...s.activity,...wallets.signals(s.mint,s.ts)};
  const review=context.at(s.mint,s.ts,s.source);
  // Explicit high-risk observations restrict new paper entries, not fabricated exits.
  s.contextRiskBlock=review.riskBlock===true;
  const result=engine.onSnapshot(s);
  if(['buy','sell','partial'].includes(result.action))console.log(JSON.stringify({ts:s.ts,mint:s.mint,...result,context:review}));
}
console.log(JSON.stringify({source,records:n,contextReports,spanHours:first?(last-first)/3600000:0,
  caution:'Counterfactual only; source labels are supplied by the dataset, not independently verified. Synthetic results never establish profitability.',
  ...engine.report()},null,2));
