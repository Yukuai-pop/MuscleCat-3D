// Explicit local smoke test. No prompts, responses, paths or identifiers
// are printed. Never part of npm test. Start a Codex task while this runs.
const fs=require('node:fs');
const path=require('node:path');
const {_electron}=require('playwright');
const {version}=require('../package.json');
if(!process.argv.includes('--live-codex'))throw Error('Requires --live-codex opt-in');
const out=path.resolve(__dirname,'../../out');
const profile=fs.mkdtempSync(path.join(out,'live-check-'));
fs.writeFileSync(path.join(profile,'settings.json'),JSON.stringify({
  agents:{codex:true},giftSeen:true,activitiesEnabled:false,muted:true,position:{x:80,y:80}
}));
(async()=>{
  const app=await _electron.launch({
    executablePath:path.join(out,'MuscleCat-3D-'+version,'MuscleCat-3D.exe'),
    env:{...process.env,MUSCLECAT_USER_DATA:profile},timeout:18000
  });
  try{
    const tab=await app.firstWindow();
    await tab.waitForFunction(()=>document.querySelector('canvas')?.dataset.clip);
    let previous='', live=false;
    for(let i=0;i<75;i++){
      const result=await tab.evaluate(async()=>{
        const s=await window.musclecat.getRuntimeSnapshot();
        return {
          source:s.source,mode:s.mode,status:s.status,project:!!s.projectLabel,
          bubble:!document.getElementById('bubble').classList.contains('hidden'),
          clip:document.querySelector('canvas').dataset.clip,
          other:s.activeAdapters.filter(x=>x!=='codex').length
        };
      });
      const row=JSON.stringify(result);
      if(previous!==row){console.log(row); previous=row;}
      if (result.source==='codex' && result.mode==='live' && result.bubble && result.status!=='idle')live=true;
      await new Promise(resolve=>setTimeout(resolve,400));
    }
    if(!live)throw Error('No live event during this sample');
  }finally{await app.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
