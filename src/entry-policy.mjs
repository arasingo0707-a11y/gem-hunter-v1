// Policy travels with each observation so replay never re-prices prior entries.
export const liveVersion=118;
export const entryFloorUsd=11_000;
export const inWatchBand=cap=>Number.isFinite(cap)&&cap>=10_000&&cap<=20_000;
export const maxEntryAgeMs=60*60_000;
export const maxEntryShare=.49;
export const entryAgeLimit=r=>r?.version>=115?maxEntryAgeMs:600_000;
export const entryShareLimit=r=>r?.version>=115?maxEntryShare:.35;

// A validated owner census may tighten, never exceed, the vault-based bound.
export function measuredShare(s,r){
  const share=r?.distribution?.share,upper=s.risk?.top10Share;
  return Number.isFinite(share)&&share>=0&&Number.isFinite(upper)&&upper<=1&&share<=upper?share:null;
}
