// Offline packer. Only pixel data goes into the atlases, no render metadata.
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dest=path.join(root,'companion/assets/pet');
const size=320;
const clips=[];
const spec={
  idle:[96],walk_L:[32,11,'left'],walk_R:[32,14,'right'],curl:[72,11,'curl'],
  pet:[14],success:[19],thinking:[19],waiting:[18],failed:[18],
  sleep:[29],gift:[24],quota_empty:[22],drink:[30],squat:[36],bench_press:[41]
};
await fs.mkdir(dest,{recursive:true});
for(const [id,[len,bridge=0,dir]] of Object.entries(spec)){
  const folder=dir||id;
  const kind=dir?'cycle':id==='idle'?'idle':'pose';
  const frames=bridge+len, cols=4, pageSize=8;
  const files=[];
  for(let first=0;first<frames;first+=pageSize){
    const layers=[];
    const count=Math.min(pageSize,frames-first);
    for(let i=first;i<first+count;i++){
      const clip=i<bridge?'to-'+folder:folder;
      const num=i<bridge?i:i-bridge;
      const input=path.join(root,kind==='pose'?'out/poses':'assets',clip,String(num).padStart(3,'0')+'.png');
      layers.push({input,left:(i%cols)*size,top:Math.floor((i-first)/cols)*size});
    }
    const file=id+(first?'-'+(first/pageSize):'')+'.webp';
    files.push(file);
    await sharp({create:{width:size*cols,height:size*Math.ceil(count/cols),channels:4,background:'#00000000'}})
      .composite(layers).webp({quality:93,alphaQuality:99,effort:4,smartSubsample:true})
      .toFile(path.join(dest,file));
  }
  clips.push({id,kind,bridge,cols,frames,frameWidth:size,frameHeight:size,fps:30,pageSize,files});
  console.log(id,frames);
}
await fs.writeFile(path.join(dest,'manifest.json'),JSON.stringify({schemaVersion:3,clips},null,2)+'\n');
await sharp(path.join(root,'assets/idle/000.png')).extract({left:65,top:19,width:170,height:170})
  .resize(128).png().toFile(path.join(dest,'../icon.png'));
