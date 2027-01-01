import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createPackage} from '@electron/asar';
import * as ResEdit from 'resedit';
import * as PE from 'pe-library';
import {fileURLToPath} from 'node:url';

if(process.platform!=='win32'||process.arch!=='x64')throw new Error('Windows x64 required');
const require=createRequire(import.meta.url);
const dist=path.dirname(require('electron'));
const base=fileURLToPath(new URL('../',import.meta.url));
const output=path.resolve(base,'../out/MuscleCat-3D-1.2.0');
fs.mkdirSync(output,{recursive:true});
const stage=fs.mkdtempSync(path.resolve(base,'../out/bundle-'));
for(const name of ['src','assets','LICENSE','package.json']){
  fs.cpSync(path.join(base,name),path.join(stage,name),{recursive:true});
}
fs.copyFileSync(path.join(base,'../LICENSE'),path.join(stage,'LICENSE-3D'));
for(const name of fs.readdirSync(dist)){
  if(name==='electron.exe'||name==='resources')continue;
  fs.cpSync(path.join(dist,name),path.join(output,name),{recursive:true});
}
fs.mkdirSync(path.join(output,'resources'),{recursive:true});
await createPackage(stage,path.join(output,'resources/app.asar'));
const program=PE.NtExecutable.from(fs.readFileSync(path.join(dist,'electron.exe')),{ignoreCert:true});
const res=PE.NtExecutableResource.from(program);
const png=fs.readFileSync(path.join(base,'assets/icon.png'));
const icon=Buffer.alloc(22);
icon[2]=1;icon[4]=1;icon[6]=icon[7]=128;icon[10]=1;icon[12]=32;
icon.writeUInt32LE(png.length,14);icon[18]=22;
const ico=ResEdit.Data.IconFile.from(Buffer.concat([icon,png]));
for(const group of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)){
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries,group.id,group.lang,ico.icons.map(i=>i.data));
}
for(const v of ResEdit.Resource.VersionInfo.fromEntries(res.entries)){
  v.setProductVersion(1,2,0,0);
  v.setFileVersion(1,2,0,0);
  for(const lang of v.getAvailableLanguages()){
    v.setStringValues(lang,{ProductName:'MuscleCat 3D',FileDescription:'MuscleCat 3D Companion',CompanyName:'Yukuai-pop',OriginalFilename:'MuscleCat-3D.exe'});
  }
  v.outputToResourceEntries(res.entries);
}
res.outputResource(program);
fs.writeFileSync(path.join(output,'MuscleCat-3D.exe'),Buffer.from(program.generate()));
fs.copyFileSync(path.join(base,'LICENSE'),path.join(output,'LICENSE-MuscleCat.txt'));
fs.copyFileSync(path.join(base,'../LICENSE'),path.join(output,'LICENSE-MuscleCat-3D.txt'));
console.log(output);
