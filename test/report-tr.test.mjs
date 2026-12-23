import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatPaperReport,formatPaperTrade} from '../src/report-tr.mjs';

const sample={startingUsd:1000,markedEquityUsd:999.49118046,solReturn:0,realizedPnlSol:0,feesSol:0,
  open:0,unpriced:0,buyCount:0,fullSales:0,partialSales:0,exitLegs:0,winningLegs:0,maxDrawdown:0,
  startedAt:'2026-12-23T08:53:45.578Z',elapsedHours:1.000005,acceptedCreations:63,queued:3,verifiedSnapshots:142,
  skips:22,networkErrors:0,websocketConnected:true,halted:false,rejected:{'risk unknown/high':95,'adverse flow/liquidity':43,'context concentration/liquidity risk':2,'too early/unknown block':2}};
test('hourly Turkish report matches the pilot counts, TRY locale and Istanbul time',()=>{
  const msg=formatPaperReport(sample);
  assert.ok(msg.includes('11:53'));
  assert.ok(msg.includes('999,49 $'));
  assert.ok(msg.includes('-0,51 $'));
  assert.ok(msg.includes('SOL bazında toplam değişim: %0,00'));
  assert.ok(msg.includes('Alım: 0 | Tam satış: 0 | Kısmi satış: 0'));
  assert.ok(msg.includes('Reddedilen karar: 142'));
  assert.ok(msg.includes('Risk yüksek veya doğrulanamadı: 95'));
  assert.ok(msg.includes('Kuyruğa alınan yeni coin: 63'));
  assert.ok(msg.includes('Henüz sanal işlem yok'));
  assert.ok(msg.length<4096);assert.ok(!msg.includes('"mode"'));
});
test('positions, unpriced marks, drawdown, losses and fees are not hidden',()=>{
  const msg=formatPaperReport({...sample,buyCount:3,fullSales:2,partialSales:1,open:1,unpriced:1,
    exitLegs:3,winningLegs:1,halted:true,realizedPnlSol:-0.31,feesSol:0.004,maxDrawdown:0.08,solReturn:-0.01});
  assert.ok(msg.includes('Alım: 3 | Tam satış: 2 | Kısmi satış: 1'));
  assert.ok(msg.includes('-0,310000 SOL'));assert.ok(msg.includes('0,004000 SOL'));
  assert.ok(msg.includes('1 pozisyon fiyatlanamıyor'));assert.ok(msg.includes('Portföy zarar limiti etkin'));
  assert.ok(!msg.includes('Henüz sanal işlem yok'));
});
test('unknown rejection labels are bounded and final reports retain caveat',()=>{
  const rejected=Object.fromEntries(Array.from({length:50},(_,i)=>['x'.repeat(100)+i,1]));
  const msg=formatPaperReport({...sample,rejected},'finished');
  assert.ok(msg.includes('7 GÜNLÜK TEST SONU'));assert.ok(msg.includes('Diğer nedenler: 42'));
  assert.ok(msg.includes('kârlılık kanıtı değildir'));assert.ok(msg.length<4096);
  assert.ok(formatPaperReport(sample,'stopped').includes('TEST DURDURULDU'));
});
test('buy and exit notifications remain explicitly simulated and show actual paper quantities',()=>{
  const buy=formatPaperTrade('mint',{action:'buy',costSol:0.34,slippage:0.024});
  assert.ok(buy.includes('SANAL ALIM'));assert.ok(buy.includes('0,340000 SOL'));assert.ok(buy.includes('%2,40'));
  const sell=formatPaperTrade('mint',{action:'partial',pnlSol:-0.02,reason:'risk exit'});
  assert.ok(sell.includes('KISMİ SATIŞ'));assert.ok(sell.includes('-0,020000 SOL'));assert.ok(sell.includes('Risk nedeniyle çıkış'));
  assert.ok(buy.includes('Gerçek işlem yok')&&sell.includes('Gerçek işlem yok'));
});
