// Read-only, independent of the entry engine. No cookies, credentials or paid APIs.
// Reconstruct every fetch target from a small set of allowed public endpoints.
import {pubkey} from './forensics.mjs';

function metadataTarget(uri){
  if(typeof uri!=='string'||uri.length>200)return null;
  const cid=uri.match(/^(?:ipfs:\/\/(?:ipfs\/)?|https:\/\/[a-z0-9.-]+\/ipfs\/)(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{45,95})\/?$/);
  if(cid)return 'https://ipfs.io/ipfs/'+cid[1];
  if(/^https:\/\/arweave\.net\/[a-zA-Z0-9_-]{43}$/.test(uri))return uri;
  return null;
}

async function read(url,fetcher,limit){
  const response=await fetcher(url,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(4000)});
  if(!response.ok||Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel();
    return {status:response.status};
  }
  const chunks=[];
  let length=0;
  for await(const chunk of response.body){
    length+=chunk.byteLength;
    if(length>limit)throw Error('Response exceeds limit');
    chunks.push(chunk);
  }
  return {status:response.status,text:Buffer.concat(chunks).toString('utf8')};
}

function target(value,channel){
  if(typeof value!=='string'||value.length>512)return null;
  const input=value.trim();
  const bare=/^@?[A-Za-z0-9_]+$/.test(input);
  const raw=bare?(channel==='x'?'x.com/':'t.me/')+input.replace(/^@/,''):input;
  if(!/^(?:https?:\/\/)?[a-z0-9.]+\/[a-z0-9_/]+(?:[?#][^\s]*)?$/i.test(raw))return null;
  const u=new URL(/^https?:\/\//i.test(raw)?raw:'https://'+raw);
  const path=u.pathname.replace(/\/$/,'');
  if(channel==='telegram'){
    const match=path.match(/^\/([a-zA-Z][a-zA-Z0-9_]{3,31})$/);
    if(!['t.me','telegram.me'].includes(u.hostname)||!match||
      /^(share|proxy|login|joinchat|addstickers|socks|confirmphone|setlanguage)$/i.test(match[1]))return null;
    return {url:'https://t.me'+path,handle:match[1]};
  }
  if(!/^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(u.hostname))return null;
  if(/^\/i\/communities\/\d{1,21}$/.test(path))return {url:'https://x.com'+path,community:true};
  const match=path.match(/^\/([a-zA-Z0-9_]{1,15})(?:\/status\/(\d{1,21}))?$/);
  if(!match||/^(i|home|search|intent|compose|login|explore|settings|share|messages|notifications)$/i.test(match[1]))return null;
  if(match[2])return {url:'https://publish.twitter.com/oembed?omit_script=true&url='+
    encodeURIComponent('https://twitter.com'+path),handle:match[1],post:match[2]};
  return {url:'https://x.com'+path,handle:match[1]};
}

function meta(html,key){
  for(const [tag] of html.matchAll(/<meta\s[^>]{1,6000}>/gi)){
    const attrs=Object.fromEntries([...tag.matchAll(/\s([\w-]+)\s*=\s*(["'])(.*?)\2/gs)].map(m=>[m[1].toLowerCase(),m[3]]));
    if((attrs.property??attrs.name)===key)return attrs.content??'';
  }
  return '';
}
function checkText(text,mint){
  const exact=new RegExp('(?<![1-9A-HJ-NP-Za-km-z])'+mint+'(?![1-9A-HJ-NP-Za-km-z])');
  return exact.test(text)?'mint':'public';
}
async function inspect(channel,value,mint,fetcher){
  if(value==null||typeof value==='string'&&!value.trim())return 'absent';
  try{
    const link=target(value,channel);
    if(!link)return 'unsupported';
    const {status,text}=await read(link.url,fetcher,512*1024);
    if(status===404||status===410)return 'notFound';
    if(!text||status!==200)return 'unknown';
    if(link.post){
      const post=JSON.parse(text);
      const author=target(post.author_url,'x');
      if(!author||author.post||author.handle?.toLowerCase()!==link.handle.toLowerCase()||
        typeof post.html!=='string'||!new RegExp('/status/'+link.post+'(?![0-9])').test(post.html))return 'unknown';
      const body=post.html.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1];
      return body?checkText(body.replace(/<[^>]*>/g,' '),mint):'unknown';
    }
    const title=meta(text,'og:title'),description=meta(text,'og:description');
    if(!title)return 'unknown';
    if(channel==='telegram'){
      const handle=text.match(/tg:\/\/resolve\?domain=([a-z0-9_]+)/i)?.[1];
      if(handle?.toLowerCase()!==link.handle.toLowerCase()||
        !/class=["']tgme_page_extra["'][^>]*>[^<]*(?:subscribers|members|@[a-z0-9_]+)/i.test(text))return 'unknown';
    }else{
      const canonical=target(meta(text,'og:url'),'x');
      if(canonical?.url.toLowerCase()!==link.url.toLowerCase()||
        (!link.community&&!new RegExp('@'+link.handle+'(?![a-z0-9_])','i').test(title))||
        (link.community&&!description))return 'unknown';
    }
    return checkText(title+' '+description,mint);
  }catch{return 'unknown';}
}

export async function checkSocial(mint,uri,fetcher=fetch){
  const unknown={x:'unread',telegram:'unread'};
  const url=metadataTarget(uri);
  if(!pubkey(mint)||!url)return unknown;
  try{
    const {text}=await read(url,fetcher,96*1024);
    const metadata=JSON.parse(text);
    if(!metadata||typeof metadata!=='object'||Array.isArray(metadata)||
      !['name','symbol','twitter','x','telegram'].some(key=>Object.hasOwn(metadata,key)))return unknown;
    const [x,telegram]=await Promise.all([inspect('x',metadata.twitter||metadata.x,mint,fetcher),
      inspect('telegram',metadata.telegram,mint,fetcher)]);
    return {x,telegram};
  }catch{return unknown;}
}

const states=['unread','absent','unsupported','notFound','unknown','public','mint'];
export class SocialBook{
  records=new Map();
  add(row){
    if(!pubkey(row.mint)||!Number.isFinite(row.ts)||this.records.has(row.mint)||
      !states.includes(row.x)||!states.includes(row.telegram))throw Error('Invalid social observation');
    this.records.set(row.mint,row);
  }
  report(){
    const summary={checked:this.records.size,unread:0,x:{},telegram:{}};
    for(const row of this.records.values()){
      if(row.x==='unread')summary.unread++;
      for(const channel of ['x','telegram']){
        const key=row[channel];
        summary[channel][key]=(summary[channel][key]??0)+1;
      }
    }
    return summary;
  }
}
