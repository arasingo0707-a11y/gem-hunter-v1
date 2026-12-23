import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkSocial,SocialBook} from '../src/social-links.mjs';
import {formatSocial,formatSocialRow} from '../src/report-tr.mjs';
import {restoreJournal} from '../src/paper-live.mjs';
import {encode58} from '../src/forensics.mjs';
const mint=encode58(Buffer.alloc(32,8)),cid='bafy'+'a'.repeat(55);
const uri='ipfs://'+cid;
const metadata=(meta,get)=>async(url,options)=>{
  assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
  if(url==='https://ipfs.io/ipfs/'+cid)return Response.json(meta);
  return get(url);
};
const profile=description=>'<meta property="og:title" content="Coin (@mycoin)"><meta content="https://x.com/mycoin" property="og:url"><meta property="og:description" content="'+description+'">';
const telegram='<meta property="og:title" content="Coin"><meta property="og:description" content="'+mint+'"><div class="tgme_page_extra">120 subscribers</div><a href="tg://resolve?domain=mycoin">join</a>';
test('links are not endorsements, exact mint in public profile content only',async()=>{
  const fetcher=metadata({twitter:'https://twitter.com/mycoin?s=20',telegram:'https://t.me/mycoin'},url=>{
    if(url==='https://t.me/mycoin')return new Response(telegram);
    assert.equal(url,'https://x.com/mycoin');return new Response(profile(mint+'x'));
  });
  assert.deepEqual(await checkSocial(mint,uri,fetcher),{x:'public',telegram:'mint'});
  const x=await checkSocial(mint,uri,metadata({twitter:'@mycoin'},()=>new Response(profile(mint))));
  assert.deepEqual(x,{x:'mint',telegram:'absent'});
});
test('unavailable, missing, empty shells, generic contact pages and inaccessible metadata remain distinct',async()=>{
  const meta={twitter:'https://x.com/mycoin',telegram:'t.me/mycoin'};
  const result=await checkSocial(mint,uri,metadata(meta,url=>new Response('',{status:url.includes('t.me')?404:429})));
  assert.deepEqual(result,{x:'unknown',telegram:'notFound'});
  const shell=await checkSocial(mint,uri,metadata(meta,()=>new Response('<meta property="og:title" content="Contact">'+mint)));
  assert.deepEqual(shell,{x:'unknown',telegram:'unknown'});
  const unavailable=await checkSocial(mint,uri,async()=>new Response('a'.repeat(120000)));
  assert.deepEqual(unavailable,{x:'unread',telegram:'unread'});
  assert.deepEqual(await checkSocial(mint,uri,metadata({name:'example'})),{x:'absent',telegram:'absent'});
});
test('no requests to arbitrary token URLs, credentials, misleading domains or private links',async()=>{
  let calls=0;const get=async()=>{calls++;throw Error('unexpected target')};
  for(const input of ['http://localhost','https://example.org/meta','https://ipfs.io/ipfs/../foo','file:///tmp/test']){
    assert.equal((await checkSocial(mint,input,get)).x,'unread');
  }
  for(const twitter of ['https://x.com.evil.io/a','https://x.com@localhost/test','https://x.com/intent','https://x.com:444/name']){
    const r=await checkSocial(mint,uri,metadata({twitter,telegram:'https://t.me/+private',website:'http://localhost'},get));
    assert.deepEqual(r,{x:'unsupported',telegram:'unsupported'});
  }
  assert.equal(calls,0);
});
test('a post must match the specified author and post before counting a mint',async()=>{
  for(const user of ['mycoin','other']){
    const r=await checkSocial(mint,uri,metadata({twitter:'x.com/mycoin/status/12345'},url=>{
      assert.ok(url.startsWith('https://publish.twitter.com/oembed?'));
      return Response.json({author_url:'https://twitter.com/'+user,html:'<p>'+mint+'</p><a href="https://x.com/mycoin/status/12345">post</a>'});
    }));
    assert.equal(r.x,user==='mycoin'?'mint':'unknown');
  }
});
test('journal restores social checks once without affecting historical prices or decisions',()=>{
  const ts=1800000000000;
  const rows=[{type:'session',mode:'live-paper',version:1,startedAt:ts-1,referenceSolUsd:60},
    {type:'snapshot',marker:{ts},snapshot:{mint,ts,source:'observed-snapshot',solUsd:60,mayhem:false,ageMs:90000},
      candidate:{mint},research:{version:110}}];
  const row={type:'social',mint,ts:ts+2,x:'mint',telegram:'notFound'};
  const before=restoreJournal(rows),after=restoreJournal([...rows,row]);
  assert.deepEqual(before.lab.report(),after.lab.report());
  assert.deepEqual(before.engine.report(),after.engine.report());
  assert.equal(after.socials.report().x.mint,1);
  assert.match(formatSocial(after.socials.report()),/Adres eşleşti 1/);
  assert.match(formatSocialRow(row),/sayfa bulunamadı/);
  assert.throws(()=>restoreJournal([...rows,row,row]));
  assert.throws(()=>restoreJournal([rows[0],row]));
  assert.throws(()=>new SocialBook().add({...row,x:'wrong'}));
});
test('403 from real page checks is an unknown result, distinct from no declared link',async()=>{
  const r=await checkSocial(mint,'https://ipfs.io/ipfs/'+cid,metadata({twitter:'https://x.com/mycoin',telegram:'https://t.me/mycoin'},
    ()=>new Response('denied',{status:403})));
  assert.deepEqual(r,{x:'unknown',telegram:'unknown'});
  const b=new SocialBook();b.add({ts:1,mint,...r});
  assert.match(formatSocial(b.report()),/Ekli 1 .*Teyitsiz 1/);
});
