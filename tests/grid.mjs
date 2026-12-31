// Renders N random designs in the 3D viewer (front + back + texture) into a grid image.
import { createRequire } from 'module';
import http from 'http'; import { readFile } from 'fs/promises'; import path from 'path';
const req = createRequire(import.meta.url);
const { chromium } = req(process.env.PW || 'playwright');
const root = path.resolve('.');
const types={'.html':'text/html','.js':'text/javascript','.png':'image/png','.json':'application/json','.css':'text/css'};
const srv=http.createServer(async(r,res)=>{try{const p=path.join(root,decodeURIComponent(r.url.split('?')[0]));const b=await readFile(p);res.writeHead(200,{'content-type':types[path.extname(p)]||'application/octet-stream'});res.end(b);}catch(e){res.writeHead(404);res.end();}}).listen(8767);
const n=+(process.argv[3]||6), out=process.argv[2];
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const pg=await b.newPage({viewport:{width:1600,height:960}});
pg.on('pageerror',e=>console.log('pageerror:',e.message));
await pg.goto('http://localhost:8767/app/index.html');
await pg.waitForFunction(()=>!document.querySelector('#loading'),null,{timeout:120000});
const tiles=[];
for(let i=0;i<n;i++){
  if(i) await pg.evaluate(()=>window.__designer.randomize());
  for(const v of ['front','back','low']){
    await pg.evaluate((v)=>document.querySelector(`#viewA [data-view=${v}]`).click(),v);
    await pg.waitForTimeout(700);
    tiles.push(await pg.locator('#viewA .stage').screenshot());
  }
  tiles.push(await pg.locator('#preview').screenshot());
  const info=await pg.evaluate(()=>{const s=window.__designer.state;return document.querySelector('#seed').textContent+' '+document.querySelector('#matchName').textContent});
  console.log(i,info);
}
const { writeFileSync, mkdirSync } = await import('fs');
mkdirSync(out,{recursive:true});
tiles.forEach((t,i)=>writeFileSync(`${out}/t${String(i).padStart(3,'0')}.png`,t));
await b.close(); srv.close();
