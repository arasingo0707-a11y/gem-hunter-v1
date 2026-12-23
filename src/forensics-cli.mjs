import {collectForensics,pubkey} from './forensics.mjs';
import {appendFileSync,mkdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
const args=process.argv.slice(2),mint=args.shift();
let poolAddress=null,save=false;const wallets=[];
for(let i=0;i<args.length;i++){
  if(args[i]==='--pool'&&!poolAddress)poolAddress=args[++i];
  else if(args[i]==='--wallet')wallets.push(args[++i]);
  else if(args[i]==='--save')save=true;
  else throw Error('Usage: npm run forensics -- MINT [--pool PUMPSWAP_POOL] [--wallet WALLET] [--save]');
}
const excluded=(process.env.FORENSICS_EXCLUDED_FUNDERS??'').split(',').map(x=>x.trim()).filter(Boolean);
if(!pubkey(mint)||wallets.length>4||wallets.some(w=>!pubkey(w))||poolAddress!==null&&!pubkey(poolAddress)||excluded.length>100||excluded.some(w=>!pubkey(w)))throw Error('Invalid addresses');
const report=await collectForensics(mint,{poolAddress,wallets,excluded});
console.log(JSON.stringify(report,null,2));
if(save){
  const dir=process.env.DATA_DIR||'data';mkdirSync(dir,{recursive:true,mode:0o700});
  const path=join(dir,'forensics-'+new Date(report.ts).toISOString().slice(0,10)+'.jsonl');
  const line=JSON.stringify(report)+'\n';let size=0;try{size=statSync(path).size;}catch{}
  if(size+Buffer.byteLength(line)>25*1024*1024)throw Error('Daily forensics storage limit reached');
  appendFileSync(path,line,{mode:0o600});
}
