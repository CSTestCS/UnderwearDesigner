// Usage: node tests/views.mjs outPrefix [debugLayerUrl] -- screenshots viewA from several angles
import { createRequire } from 'module';
import http from 'http'; import { readFile } from 'fs/promises'; import path from 'path';
const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const root = path.resolve('.');
const types={'.html':'text/html','.js':'text/javascript','.png':'image/png','.json':'application/json','.css':'text/css'};
const srv=http.createServer(async(r,res)=>{try{const p=path.join(root,decodeURIComponent(r.url.split('?')[0]));const b=await readFile(p);res.writeHead(200,{'content-type':types[path.extname(p)]||'application/octet-stream'});res.end(b);}catch(e){res.writeHead(404);res.end();}}).listen(8768);
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const pg=await b.newPage({viewport:{width:1600,height:960}});
pg.on('pageerror',e=>console.log('pageerror:',e.message));
await pg.goto('http://localhost:8768/app/index.html');
await pg.waitForFunction(()=>!document.querySelector('#loading'),null,{timeout:120000});
const setup = process.argv[4] || '';
if (setup) await pg.evaluate(setup);
if (process.argv[3]) await pg.evaluate((u)=>window.__designer.debugLayer(u), process.argv[3]);
const cams = JSON.parse(process.argv[5] || '[[0,0.95,1.3,0,0.9,0],[0,0.9,-1.3,0,0.88,0],[0.7,0.45,0.9,0,0.85,0],[0.25,0.35,-0.9,0,0.85,0],[1.2,0.9,0.1,0,0.88,0],[0,0.2,0.6,0,0.85,0]]');
for (let i=0;i<cams.length;i++){
  await pg.evaluate((c)=>{const v=window.__designer.viewers[0]; v.camera.position.set(c[0],c[1],c[2]); v.controls.target.set(c[3],c[4],c[5]); v.controls.update(); v.invalidate?.();}, cams[i]);
  await pg.waitForTimeout(600);
  await pg.locator('#viewA .stage').screenshot({path:`${process.argv[2]}_${i}.png`});
}
await b.close(); srv.close();
