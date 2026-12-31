// Usage: node tests/shot.mjs outPrefix [setupJS]  -- full-window screenshots (underwear tab, bra tab)
import { createRequire } from 'module';
import http from 'http'; import { readFile } from 'fs/promises'; import path from 'path';
const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright');
const root = path.resolve('.');
const srv=http.createServer(async(r,res)=>{try{const p=path.join(root,decodeURIComponent(r.url.split('?')[0]));const b=await readFile(p);res.writeHead(200,{'content-type':p.endsWith('.js')?'text/javascript':p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':p.endsWith('.json')?'application/json':'application/octet-stream'});res.end(b);}catch(e){res.writeHead(404);res.end();}}).listen(8769);
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const pg=await b.newPage({viewport:{width:1600,height:960}});
pg.on('pageerror',e=>console.log('pageerror:',e.message));
await pg.goto('http://localhost:8769/app/index.html');
await pg.waitForFunction(()=>!document.querySelector('#loading'),null,{timeout:150000});
if (process.argv[3]) await pg.evaluate(process.argv[3]);
await pg.evaluate(()=>{const d=window.__designer; d.viewers.forEach(v=>v.setView('front'));});
await new Promise(r=>setTimeout(r,1500));
await pg.screenshot({path:`${process.argv[2]}_uw.png`});
await pg.click('.tab[data-tab=bra]');
await new Promise(r=>setTimeout(r,800));
await pg.screenshot({path:`${process.argv[2]}_bra.png`});
await b.close(); srv.close();
