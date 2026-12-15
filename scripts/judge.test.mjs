import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { judgeServer } from './judge.mjs';

test('judge gateway enforces credentials, origin, static files and read-only API scope', async t => {
  const dist = mkdtempSync(join(tmpdir(),'afterhours-'));
  t.after(() => rmSync(dist,{recursive:true,force:true}));
  writeFileSync(join(dist,'index.html'),'dashboard');
  writeFileSync(join(dist,'.env'),'private');
  const password = randomBytes(24).toString('hex');
  const token = randomBytes(32).toString('hex');
  const origin = 'https://judge.example';
  const options = {dist,password,origin,token,routing(req,res) {
    res.writeHead(req.headers.authorization === 'Bearer ' + token ? 200 : 500);
    res.end();
  }};
  assert.throws(()=>judgeServer({...options,password:'short'}));
  const server=judgeServer(options);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const base='http://127.0.0.1:' + server.address().port;
  const authorization='Basic ' + Buffer.from('judge:' + password).toString('base64');
  async function check(path,status,method='GET',headers={}) {
    const res=await fetch(base+path,{method,headers:{authorization,...headers}});
    assert.equal(res.status,status,method+' '+path);
    await res.text();
  }
  assert.equal((await fetch(base)).status,401);
  await check('/api/v1/markets',401,'GET',{authorization:'Basic invalid'});
  await check('/',200);
  await check('/.env',404);
  await check('/assets/hidden.js.map',404);
  await check('/api/v1/markets',403,'GET',{origin:'https://other.example'});
  for (const path of ['briefings/123','rwa/nvidia-xstock/chart?days=1','swap/assets','swap/quote?amount=100']) {
    await check('/api/v1/'+path,200);
  }
  for (const path of ['usage','wallet/blockhash','agent/history']) await check('/api/v1/'+path,403);
  const json={origin,'content-type':'application/json'};
  for (const path of ['swap/prepare','swap/simulate','wallet/tx/send','alerts/preferences']) {
    await check('/api/v1/'+path,403,'POST',json);
  }
  await check('/api/v1/agent',403,'POST',{'content-type':'application/json'});
  await check('/api/v1/agent',403,'POST',{origin});
  await check('/api/v1/agent',200,'POST',json);
});
