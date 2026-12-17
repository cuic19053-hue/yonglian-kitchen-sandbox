// Run from project root with a local demo ZIP produced by npm run pack:demo.
const {chromium}=require('playwright-core'),{pathToFileURL}=require('node:url'),assert=require('node:assert/strict')
const {unzipSync}=require('fflate'),fs=require('node:fs'),path=require('node:path');
;(async()=>{
 const temp=path.resolve(__dirname,'../../.workspace-data');
 const zip=fs.readFileSync(process.argv[2]);
 const hash=require('node:crypto').createHash('sha256').update(zip).digest('hex');
 assert.equal(path.basename(process.argv[2]),'永联17-本机演示-'+hash.slice(0,10)+'.zip');
 const files=unzipSync(zip);
 fs.mkdirSync(temp,{recursive:true});
 const dir=fs.mkdtempSync(path.join(temp,'unpack-'));
 let b;
 try{
 const sub=path.join(dir,'永联17-央厨异常处置沙盘');
 for(const [k,data]of Object.entries(files)){
   const target=path.resolve(dir,k);assert.ok(target.startsWith(sub+path.sep));
   fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,data);
 }
 const root=path.join(sub,'rice.html');assert.ok(fs.readFileSync(root).equals(fs.readFileSync('rice.html')));
 process.env.TEMP=process.env.TMP=dir;
 b=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--disable-background-networking','--disable-sync','--disable-webgl']});
   const p=await b.newPage({offline:true,viewport:{width:390,height:844},hasTouch:true,isMobile:true});
   p.setDefaultTimeout(9000);
   const err=[];p.on('request',r=>{if(/^http/.test(r.url()))err.push('network')});p.on('pageerror',e=>err.push(e.message.slice(0,50)));
   await p.goto(pathToFileURL(path.join(sub,'交期预演','index.html')).href);
   await p.tap('#resume');const r=p.locator('#restart-plan');
   assert.match(await r.locator('#summary').innerText(),/最迟验收 08:29/);
   await r.locator('#pause').tap();assert.match(await r.locator('#summary').innerText(),/迟 1 分/);
   console.log('PASS zip standalone');
   await p.goto(pathToFileURL(root).href+'?case=school-change');
   const c=p.locator('#file-confirm');
   await c.filter({hasText:'退库 20'}).waitFor();await c.tap();await c.filter({hasText:'补拣 65'}).waitFor();
   await p.reload();await c.filter({hasText:'补拣 65'}).waitFor();
   await p.keyboard.press('Alt+j');await p.waitForTimeout(260);
   const sheet=p.locator('yl-handoff').locator('dialog[open]');await sheet.waitFor();assert.match(await sheet.innerText(),/65/);
   console.log('PASS Alt+J in shadow root');
   await p.keyboard.press('Escape');
   await p.tap('#open-shift');await p.tap('#open-restart');
   assert.equal(await r.locator('#q0').inputValue(),'0');assert.match(await r.locator('#orders').innerText(),/余退 0.*余补 65 袋/);
   assert.deepEqual(err,[]);console.log('PASS zip warehouse + reload, HTTP 0');
 }finally{
   await b?.close();
   assert.equal(path.dirname(dir),temp);
   await fs.promises.rm(dir,{recursive:true,maxRetries:4,retryDelay:200});
   assert.ok(!fs.existsSync(dir));
 }
})()
