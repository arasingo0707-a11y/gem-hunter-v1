// Explicit opt-in to a research-only paper pilot. Default remains discovery only.
if(process.env.PAPER_LIVE==='true'){
  const {spawn}=await import('node:child_process');
  const p=spawn(process.execPath,['src/paper-live.mjs',...process.argv.slice(2)],{stdio:'inherit',env:process.env});
  for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>p.kill(sig));
  p.on('exit',code=>{process.exitCode=code??1;});
}else await import('./feed.mjs');
