// Read-only public accounts. No signing, instruction construction or trade decisions.
import {createHash} from 'node:crypto';
import {decode58,encode58,pubkey,PUMP} from './forensics.mjs';
import {watchQuote} from './live-data.mjs';

// Solana canonical PDA derivation for public account lookup only.
// https://solana.com/docs/core/pda/pda-derivation
// Check whether the compressed y coordinate admits an Edwards x coordinate.
// Only public SHA-256 outputs are tested, never keys or signatures.
const prime=(1n<<255n)-19n;
const d=37095705934669439343138083508754565189542113879843219016388785533085940283555n;
function onCurve(bytes){
  const y=BigInt('0x'+Buffer.from(bytes).reverse().toString('hex'))&((1n<<255n)-1n);
  const yy=y*y%prime;
  const denominator=(d*yy+1n)%prime;
  if(!denominator)return false;
  // Multiplying by the square of the denominator preserves squareness.
  let base=(yy+prime-1n)*denominator%prime,result=1n;
  if(!base)return true;
  for(let k=(prime-1n)/2n;k;k>>=1n){
    if(k&1n)result=result*base%prime;
    base=base*base%prime;
  }
  return result===1n;
}
export function publicAddress(program,seeds){
  if(!pubkey(program)||seeds.length>15||seeds.some(s=>!Buffer.isBuffer(s)||s.length>32))throw Error('Invalid PDA input');
  const owner=decode58(program),prefix=Buffer.concat(seeds);
  for(let bump=255;bump>=0;bump--){
    const hash=createHash('sha256').update(prefix).update(Buffer.from([bump])).update(owner)
      .update('ProgramDerivedAddress').digest();
    if(!onCurve(hash))return encode58(hash);
  }
  throw Error('PDA unavailable');
}
export function pumpCurve(mint){
  if(!pubkey(mint))throw Error('Invalid mint');
  return publicAddress(PUMP,[Buffer.from('bonding-curve'),decode58(mint)]);
}

// getMultipleAccounts returns values in request order, with one shared slot.
// https://solana.com/docs/rpc/http/getmultipleaccounts
export const batchSize=50;
export async function readQuotes(mints,reader,clock=Date.now,reserves=false){
  if(!mints.length||mints.length>batchSize||new Set(mints).size!==mints.length)throw Error('Invalid price batch');
  const addresses=mints.flatMap(mint=>[pumpCurve(mint),mint]);
  const result=await reader.call('getMultipleAccounts',[addresses,
    {commitment:'finalized',encoding:'base64',dataSlice:{offset:0,length:115}}]);
  const slot=result?.context?.slot;
  if(!Number.isSafeInteger(slot)||slot<=0||!Array.isArray(result.value)||result.value.length!==addresses.length)
    return {error:reader.stopped?'limit':'rpc'};
  const time=await reader.call('getBlockTime',[slot]);
  const now=clock(),at=time*1000;
  if(reader.stopped)return {error:'limit'};
  if(!Number.isSafeInteger(time)||time<=0||at>now||now-at>30000)return {error:'time'};
  return {at,slot,quotes:mints.map((_,i)=>watchQuote(result.value[2*i],result.value[2*i+1],reserves))};
}
