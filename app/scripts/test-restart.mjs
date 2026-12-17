// One loopback server, fresh storage and Chrome profile. Run one suite at a time.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {mkdirSync,mkdtempSync,existsSync} from 'node:fs';
import {rm} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const cwd=fileURLToPath(new URL('../',import.meta.url));
const parent=resolve(cwd,'../.workspace-data');
mkdirSync(parent,{recursive:true});
const temp=mkdtempSync(join(parent,'r2-sim-'));
const env={...Object.fromEntries(['SystemRoot','WINDIR','PATH','PATHEXT','COMSPEC','CHROME_PATH','LOCALAPPDATA','USERPROFILE','HOME','LANG','PLAYWRIGHT_BROWSERS_PATH']
  .filter(k=>process.env[k]).map(k=>[k,process.env[k]])),PORT:'0',WORKSPACE_DATA_DIR:temp,TMP:temp,TEMP:temp,TMPDIR:temp};
const service=spawn(process.execPath,['server.mjs'],{cwd,env,windowsHide:true,stdio:['ignore','pipe','inherit']});
const ended=once(service,'exit');
try {
  const reader=createInterface({input:service.stdout});
  const [line]=await Promise.race([once(reader,'line'),ended.then(()=>{throw Error('本机服务未启动')})]);
  const base=line.match(/http:\/\/127\.0\.0\.1:\d+$/)?.[0];
  if(!base)throw Error('未取得回环演示端口');
  console.log(base);
  env.TEST_URL=base+'/';
  env.RICE_OFFLINE='../../rice.html?case=school-change';
  const legacy=['test:rice','test:motion','test:handover'];
  const selected=legacy.filter(name=>process.argv.includes(name));
  const suites=selected.length?selected:process.argv.includes('--legacy')?legacy:['restart'];
  for(const name of suites) {
    const args=name==='restart'?['--test','--test-concurrency=1','tests/restart-browser.mjs']:[process.env.npm_execpath,'run',name];
    const proc=spawn(process.execPath,args,{cwd,env,windowsHide:true,stdio:'inherit'});
    const [code]=await once(proc,'exit');
    if(code!==0)process.exitCode=1;
  }
} finally {
  if(service.exitCode===null)service.kill();
  await ended;
  if(dirname(temp)!==parent || !temp.startsWith(join(parent,'r2-sim-')))throw Error('测试目录不符');
  await rm(temp,{recursive:true,maxRetries:4,retryDelay:300});
  if(existsSync(temp))throw Error('测试目录未释放');
}
