// Pass the version of a locally built executable. No real Codex folders used.
const {_electron}=require('playwright');
const path=require('node:path'), fs=require('node:fs');
const out=path.resolve(__dirname,'../../out');
const version=process.argv[2]||require('../package.json').version;
const folder=fs.mkdtempSync(path.join(out,'benchmark-'));
const logs=path.join(folder,'logs');
fs.mkdirSync(logs);
fs.writeFileSync(path.join(folder,'settings.json'),JSON.stringify({
  activitiesEnabled:false, giftSeen:true, agents:{codex:true},
  logDirectories:{codex:logs},position:{x:80,y:90}
}));
const delay=t=>new Promise(r=>setTimeout(r,t));
(async()=>{
  const app=await _electron.launch({
    executablePath:path.join(out,'MuscleCat-3D-'+version,'MuscleCat-3D.exe'),
    env:{...process.env,MUSCLECAT_USER_DATA:folder},timeout:18000
  });
  try {
    const page=await app.firstWindow();
    await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.clip==='idle');
    await delay(2000);
    const collect=async(phase,seconds)=>{
      const mem=[];
      await page.evaluate(()=>{
        const c=document.querySelector('canvas');
        window.framesSeen=0;window.sampleStart=performance.now();
        window.observer=new MutationObserver(()=>window.framesSeen++);
        window.observer.observe(c,{attributes:true,attributeFilter:['data-frame']});
      });
      for(let i=0;i<seconds*2;i++){
        await delay(500);
        mem.push(await app.evaluate(({app})=>{
          const rows=app.getAppMetrics();
          return ['workingSetSize','privateBytes'].map(k=>rows.reduce((s,x)=>s+x.memory[k],0)/1024);
        }));
      }
      const fps=await page.evaluate(()=>{
        window.observer.disconnect();
        return (1000*window.framesSeen/(performance.now()-window.sampleStart)).toFixed(2);
      });
      const mean=i=>(mem.reduce((s,x)=>s+x[i],0)/mem.length).toFixed(1);
      console.log({version,phase,seconds,meanWS:mean(0),peakWS:Math.max(...mem.map(m=>m[0])).toFixed(1),private:mean(1),fps});
    };
    await collect('idle',7);
    fs.writeFileSync(path.join(logs,'rollout-test.jsonl'),JSON.stringify({
      type:'response_item',payload:{type:'custom_tool_call',name:'exec',call_id:'abc'}
    })+'\n');
    await page.waitForFunction(()=>document.querySelector('canvas').dataset.clip==='curl');
    await collect('running',9);
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].hide());
    await collect('hidden',4);
  } finally {await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
