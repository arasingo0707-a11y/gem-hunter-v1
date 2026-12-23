import {collectContext,validMint} from './context.mjs';
import {appendFileSync,mkdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
const args=process.argv.slice(2),mint=args[0];
if(!validMint(mint)||args.slice(1).some(x=>!['--x','--bubble','--save'].includes(x))){
  console.error('Usage: npm run context -- SOLANA_MINT [--x] [--bubble] [--save]');process.exit(1);
}
const report=await collectContext(mint,{requestX:args.includes('--x'),
  xEnabled:process.env.X_API_ENABLED==='true',xToken:process.env.X_BEARER_TOKEN??'',requestBubble:args.includes('--bubble'),
  bubbleEnabled:process.env.BUBBLE_API_ENABLED==='true',bubbleKey:process.env.BUBBLE_API_KEY??''});
console.log(JSON.stringify(report,null,2));
if(args.includes('--save')){
  const dir=process.env.DATA_DIR||'data';mkdirSync(dir,{recursive:true,mode:0o700});
  const path=join(dir,'context-'+new Date(report.ts).toISOString().slice(0,10)+'.jsonl');
  const line=JSON.stringify(report)+'\n';
  let size=0;try{size=statSync(path).size;}catch{}
  if(size+Buffer.byteLength(line)>25*1024*1024)throw Error('Daily context storage limit reached');
  appendFileSync(path,line,{mode:0o600});
}
