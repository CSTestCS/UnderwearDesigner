// Serves the repo, opens the app in Chromium, randomizes a few times and screenshots.
import { createRequire } from 'module';
import http from 'http'; import { readFile } from 'fs/promises'; import path from 'path';
const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const root = path.resolve('.');
const types={'.html':'text/html','.js':'text/javascript','.png':'image/png','.json':'application/json','.css':'text/css'};
const srv=http.createServer(async(req,res)=>{try{const p=path.join(root,decodeURIComponent(req.url.split('?')[0]));const b=await readFile(p);res.writeHead(200,{'content-type':types[path.extname(p)]||'application/octet-stream'});res.end(b);}catch(e){res.writeHead(404);res.end();}}).listen(8766);
const out = process.argv[2] || 'shot';
const shots = +(process.argv[3] || 2);
const view = process.argv[4] || 'front';
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const pg=await b.newPage({viewport:{width:1600,height:960}});
pg.on('console',m=>{ if(m.type()!=='debug') console.log('console:',m.text())}); pg.on('pageerror',e=>console.log('pageerror:',e.message));
await pg.goto('http://localhost:8766/app/index.html');
await pg.waitForFunction(()=>!document.querySelector('#loading'),null,{timeout:120000});
for (let i=0;i<shots;i++){
  if(i>0) await pg.evaluate(()=>window.__designer.randomize());
  await pg.evaluate((v)=>document.querySelectorAll(`#viewA [data-view=${v}]`)[0].click(), view);
  await pg.waitForTimeout(1500);
  await pg.screenshot({path:`${out}_${i}.png`});
}
await b.close(); srv.close();
