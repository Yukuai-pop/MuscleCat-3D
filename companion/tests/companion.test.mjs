import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { Motion } from '../src/shared/motion.mjs';
import { AdapterManager } from '../src/main/adapters/adapter-manager.mjs';
import { IncrementalLogTailer } from '../src/main/adapters/log-tailer.mjs';
import { resolveSafeWorkspacePath } from '../src/main/workspace-opener.mjs';

const assets = new URL('../assets/pet/', import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json',assets)));
const clips = new Map(manifest.clips.map(c => [c.id,c]));

test('all 15 WebP atlases fit the 30 fps manifest and have alpha', async () => {
  assert.equal(clips.size,15);
  let total=0;
  for(const c of clips.values()) {
    assert.equal(c.pageSize,8);
    assert.equal(c.files.length,Math.ceil(c.frames/c.pageSize));
    for(const [i,name] of c.files.entries()){
      const info=await sharp(fs.readFileSync(new URL(name,assets))).metadata();
      assert.ok(info.hasAlpha);
      assert.equal(info.width,320*c.cols);
      assert.equal(info.height,320*Math.ceil(Math.min(c.pageSize,c.frames-i*c.pageSize)/c.cols));
    }
    assert.equal(c.fps,30);
    total += c.frames;
  }
  assert.equal(total,538);
});

test('all actions return through the bridge without out-of-range frames', () => {
  for(const [id,c] of clips) {
    if(id==='idle')continue;
    const m=new Motion(clips);
    m.tick(id);
    const seen=new Set();
    for(let i=0;i<155;i++) {
      if(m.id===id)seen.add(m.index);
      m.tick(id);
    }
    assert.equal(seen.size,c.frames,id);
    for(let i=0;i<160 && m.id!=='idle';i++) {
      assert.ok(m.index>=0 && m.index<c.frames);
      m.tick('idle');
    }
    assert.equal(m.id,'idle',id);
  }
});

test('horizontal displacement matches one rig stride, no sliding on an entry turn', () => {
  for(const [name,dir] of [['walk_L',-1],['walk_R',1]]){
    const m=new Motion(clips);
    m.tick(name);
    for(let i=0;i<clips.get(name).bridge;i++)assert.equal(m.tick(name),0);
    let stride=0;
    for(let i=0;i<32;i++)stride+=m.tick(name);
    assert.ok(Math.abs(stride-dir*156/920*Math.sin(51*Math.PI/180))<1e-6);
  }
});

test('disabling a source clears a waiting reminder and stops polling', t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mc-test-'));
  const m=new AdapterManager();
  t.after(()=>{m.dispose();fs.rmSync(root,{recursive:true,force:true});});
  m.applySettings({agents:{codex:true},logDirectories:{codex:root}});
  const file=path.join(root,'rollout-test.jsonl');
  const lines=[
    {type:'turn_context',payload:{cwd:'C:/demo/Gym'}},
    {type:'event_msg',payload:{type:'request_user_input'}}
  ];
  fs.writeFileSync(file,lines.map(x=>JSON.stringify(x)).join('\n')+'\n');
  m.tick();
  assert.equal(m.getSnapshot().status,'waiting');
  assert.equal(m.getSnapshot().projectLabel,'Gym');
  m.applySettings({agents:{codex:false}});
  assert.equal(m.getSnapshot().status,'idle');
  assert.equal(m.pollTimer,null);
  assert.equal(m.liveTaskHints.size,0);
});

test('a backlog larger than 2 MiB drains even if the writer stops', t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mc-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'test.jsonl');
  const tail=new IncrementalLogTailer();
  tail.watermarkFiles([]);
  fs.writeFileSync(file,('x'.repeat(4095)+'\n').repeat(512)+'end\n');
  assert.equal(tail.pollFiles([file]).length,512);
  assert.equal(tail.pollFiles([file])[0].line,'end');
});

test('working directory and network path cannot be opened by a matching label',()=>{
  for(const p of ['.','//invalid/share']) {
    assert.equal(resolveSafeWorkspacePath('demo',[{label:'demo',path:p}]).ok,false);
  }
});
