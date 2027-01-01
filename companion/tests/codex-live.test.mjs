import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AdapterManager } from '../src/main/adapters/adapter-manager.mjs';
import { CodexAdapter } from '../src/main/adapters/codex-adapter.mjs';
import { Pages } from '../src/renderer/pages.mjs';

function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mc-stream-'));
  const file=path.join(root,'rollout-test.jsonl');
  const manager=new AdapterManager({pollIntervalMs:30000});
  const notices=[];
  manager.on('notify',e=>notices.push(e.status));
  t.after(()=>{manager.dispose();fs.rmSync(root,{recursive:true,force:true});});
  const start=()=>manager.applySettings({agents:{codex:true},logDirectories:{codex:root}});
  const write=(type,payload)=>fs.appendFileSync(file,JSON.stringify({timestamp:new Date().toISOString(),type,payload})+'\n');
  const send=(type,payload)=>{write(type,payload);manager.tick();return manager.getSnapshot();};
  return {root,file,manager,notices,start,send,write};
}

test('bounded startup resumes a live turn with label but never counts a historical completion',t=>{
  const {file,manager,notices,start,write,send}=setup(t);
  write('session_meta',{cwd:'C:/Private/橘猫'});
  write('event_msg',{type:'task_complete',turn_id:'old'});
  start();
  assert.equal(manager.getSnapshot().status,'idle');
  manager.applySettings({paused:true});
  fs.appendFileSync(file,'x'.repeat(750000)+'\n');
  write('response_item',{type:'custom_tool_call',name:'exec'});
  start();
  const s=manager.getSnapshot();
  assert.equal(s.status,'running');
  assert.equal(s.projectLabel,'橘猫');
  assert.deepEqual(notices,[]);
  send('event_msg',{type:'task_complete',turn_id:'current'});
  send('event_msg',{type:'turn_complete',turn_id:'current'});
  assert.deepEqual(notices,['success']);
});

test('unanswered asynchronous question follows ongoing work, then clears on reply',t=>{
  const {start,send,notices}=setup(t);
  start();
  const ask=send('response_item',{type:'function_call',name:'request_user_input_async',arguments:'do not display'});
  assert.equal(ask.status,'waiting');
  assert.ok(ask.pendingQuestion);
  send('event_msg',{type:'item_completed',item:{type:'AgentMessage',questions:[{}]}});
  const thinking=send('event_msg',{type:'item_completed',item:{type:'Reasoning'}});
  assert.equal(thinking.status,'thinking');
  assert.ok(thinking.pendingQuestion);
  const work=send('event_msg',{type:'item_completed',item:{type:'CommandExecution',command:'private',exit_code:1}});
  assert.equal(work.status,'running');
  assert.ok(work.pendingQuestion);
  assert.ok(!JSON.stringify(work).includes('private'));
  assert.deepEqual(notices,['waiting']);
  assert.equal(send('response_item',{type:'message',role:'user'}).pendingQuestion,false);
  assert.equal(send('event_msg',{type:'task_complete'}).status,'success');
});

test('long outputs, malformed JSON and split UTF-8 never mask a valid action',t=>{
  const {start,file,manager,send}=setup(t);
  start();
  const line=Buffer.from(JSON.stringify({type:'turn_context',payload:{cwd:'C:/小猫'}})+'\n');
  const split=line.indexOf('猫')+1;
  fs.writeFileSync(file,line.subarray(0,split));
  manager.tick();
  fs.appendFileSync(file,line.subarray(split));
  assert.equal(send('event_msg',{type:'task_started'}).projectLabel,'小猫');
  fs.appendFileSync(file,'invalid\n'+'A'.repeat(1700000)+'\n');
  manager.tick();
  assert.equal(manager.getSnapshot().status,'thinking');
  const next=send('response_item',{type:'web_search_call'});
  assert.equal(next.status,'running');
  assert.match(next.taskHint,/查阅/);
});

test('an idle poll never recurses into history and disabling stops the watcher',t=>{
  const {start,manager}=setup(t);
  start();
  const a=manager.adapters.get('codex');
  assert.ok(a instanceof CodexAdapter);
  let scans=0;
  const discover=a.feed.discover;
  a.feed.discover=(...args)=>{scans++;return discover(...args);};
  for(let i=0;i<50;i++)manager.tick();
  assert.equal(scans,0);
  manager.applySettings({agents:{codex:false}});
  assert.ok(!a.feed.watcher && !a.feed.timer && !manager.pollTimer);
});

test('in-flight bitmap is closed when its window hides',async t=>{
  const saved=globalThis.createImageBitmap;
  t.after(()=>{if(saved)globalThis.createImageBitmap=saved;else delete globalThis.createImageBitmap;});
  let release,closed=0;
  globalThis.createImageBitmap=()=>new Promise(r=>{release=()=>r({close:()=>closed++});});
  const cache=new Pages(async()=>new Uint8Array());
  cache.select(['idle.webp']);
  await Promise.resolve();
  const loading=cache.pending.get('idle.webp');
  cache.select([]);
  release();
  await loading;
  assert.equal(closed,1);
  assert.equal(cache.ready.size,0);
  assert.equal(cache.pending.size,0);
});
