import fs from 'node:fs';
import path from 'node:path';
import { IncrementalLogTailer } from './log-tailer.mjs';

const LINE_LIMIT = 128*1024;
const RECENT_MS = 120000;
const BLOCK = 64*1024;
const MAX_SESSIONS = 24;
const matches = /^rollout-.*\.jsonl(?:\.zstd?)?$/i;
const compressed = file => /\.zstd?$/i.test(file);

function stat(file) {
  try { return fs.statSync(file); } catch { return null; }
}

// Split bytes before UTF-8 decoding. An incomplete multibyte character can
// straddle writes. Drop a whole overlong line, not a truncated JSON fragment.
export function consume(entry, data, accept) {
  for(let pos=0;pos<data.length;) {
    const nl=data.indexOf(10,pos);
    const end=nl<0 ? data.length : nl;
    const size=end-pos;
    if (entry.rest.length+size>LINE_LIMIT) entry.skip=true;
    if (!entry.skip) {
      const part=data.subarray(pos,end);
      if (nl<0) entry.rest=Buffer.concat([entry.rest,part]);
      else if (size || entry.rest.length) {
        const full=entry.rest.length ? Buffer.concat([entry.rest,part]) : part;
        accept(full.toString('utf8'),entry.line);
      }
    }
    if(nl<0) break;
    entry.line++;
    entry.rest=Buffer.alloc(0);
    entry.skip=false;
    pos=end+1;
  }
}

function cursor(offset=0,ino=0) {
  return {offset,ino,line:0,rest:Buffer.alloc(0),skip:false};
}

function readRange(file, offset, length) {
  const fd=fs.openSync(file,'r');
  try {
    const buffer=Buffer.allocUnsafe(length);
    return buffer.subarray(0,fs.readSync(fd,buffer,0,length,offset));
  } finally {fs.closeSync(fd);}
}

export class CodexFeed {
  constructor(root,discover,wake) {
    this.root=root;
    this.discover=discover;
    this.wake=wake;
    this.tracked=new Map();
    this.dirs=new Map();
    this.zstd=new IncrementalLogTailer();
    this.archives=new Map();
  }

  // Resume only a recent in-progress turn. Never notify for historical lines.
  start(restore) {
    this.started=Date.now();
    this.active=true;
    this.scan(true);
    let count=0;
    for(const [file,entry] of this.tracked) {
      if(compressed(file) || !entry.offset || count>=4)continue;
      const st=stat(file);
      if(!st || Date.now()-st.mtimeMs>RECENT_MS)continue;
      count++;
      try {
        const end=entry.offset;
        const start=Math.max(0,end-4*BLOCK);
        if(start) {
          const head=readRange(file,0,BLOCK);
          const eol=head.indexOf(10);
          if(eol>0)restore(file,head.toString('utf8',0,eol),-1);
        }
        entry.skip=start>0;
        consume(entry,readRange(file,start,end-start),(line,i)=>restore(file,line,i));
      } catch { /* Removed or locked between stat and read. */ }
    }
    this.watch();
  }

  watch() {
    if(this.watcher || !this.active)return;
    try {
      this.watcher=fs.watch(this.root,{recursive:true,persistent:false},(action,name)=>{
        if(!this.active)return;
        if(name && !matches.test(path.basename(name)))return;
        if(!name || action==='rename' || !this.tracked.has(path.join(this.root,name)))this.dirty=true;
        this.schedule();
      });
      this.watcher.on('error',()=>{
        this.watcher?.close();
        this.watcher=null;
        this.dirty=true;
      });
    } catch { /* Periodic poll remains available on unsupported filesystems. */ }
  }

  schedule() {
    if(!this.wake || this.timer || !this.active)return;
    this.timer=setTimeout(()=>{
      this.timer=null;
      if(this.active)this.wake();
    },90);
    this.timer.unref();
  }

  scan(initial=false) {
    const files=this.discover(this.root,MAX_SESSIONS);
    const next=new Map();
    this.dirs.clear();
    for(const file of files) {
      const st=stat(file);
      if(!st?.isFile())continue;
      let entry=this.tracked.get(file);
      if(!entry) {
        // A file that dropped out of the active set must not replay months
        // of history when it reappears among the latest sessions.
        const old=initial || st.mtimeMs<this.started-1000;
        const offset=old ? st.size : Math.max(0,st.size-16*BLOCK);
        entry=cursor(offset,st.ino);
        entry.skip=!old && offset>0;
        if(compressed(file) && old)this.archives.set(file,{size:st.size,mtime:st.mtimeMs});
      }
      next.set(file,entry);
      const dir=path.dirname(file);
      if(!this.dirs.has(dir))this.dirs.set(dir,stat(dir)?.mtimeMs);
    }
    this.dirs.set(this.root,stat(this.root)?.mtimeMs);
    for(const file of this.archives.keys())if(!next.has(file))this.archives.delete(file);
    this.tracked=next;
    this.nextScan=Date.now()+(this.watcher || initial ? 60000 : 5000);
    this.dirty=false;
  }

  poll(accept) {
    if(!this.active)return;
    if(this.dirty || Date.now()>=this.nextScan ||
        [...this.dirs].some(([dir,mtime])=>mtime!==stat(dir)?.mtimeMs)) {
      this.scan();
      this.watch();
    }
    const packed=[];
    let budget=16*BLOCK;
    for(const [file,entry] of this.tracked) {
      const st=stat(file);
      if(!st)continue;
      if(compressed(file)) {
        const saved=this.archives.get(file);
        if(saved && saved.size===st.size && saved.mtime===st.mtimeMs)continue;
        if(saved) {
          // Compressed sessions append independent frames. Watermark only
          // the old prefix when the archive actually changes.
          if(st.size>saved.size)this.zstd.watermarkFiles([file],saved.size);
          this.archives.delete(file);
        }
        packed.push(file);
        continue;
      }
      if(st.ino!==entry.ino || st.size<entry.offset)Object.assign(entry,cursor(0,st.ino));
      if(st.size<=entry.offset)continue;
      try {
        const fd=fs.openSync(file,'r');
        try {
          const buf=Buffer.allocUnsafe(BLOCK);
          while(budget>0 && entry.offset<st.size) {
            const n=fs.readSync(fd,buf,0,Math.min(BLOCK,budget,st.size-entry.offset),entry.offset);
            if(!n)break;
            budget-=n;
            entry.offset+=n;
            consume(entry,buf.subarray(0,n),(line,i)=>accept(file,line,i));
          }
        } finally {fs.closeSync(fd);}
        if(entry.offset<st.size)this.schedule();
      } catch { /* Read the next available bytes on a later tick. */ }
    }
    for(const item of this.zstd.pollFiles(packed))accept(item.filePath,item.line,item.lineIndex);
  }

  stop() {
    this.active=false;
    clearTimeout(this.timer);
    this.timer=null;
    this.watcher?.close();
    this.watcher=null;
    this.tracked.clear();
    this.dirs.clear();
    this.archives.clear();
    this.zstd.reset();
  }
}
