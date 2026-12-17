// Against local server.mjs only. No real credentials or external API requests.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { buffer } from "node:stream/consumers";
import Papa from "papaparse";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync, zipSync } from "fflate";
import { reconcileFiles } from "../src/rice-reconcile.js";

const base = new URL(process.env.TEST_URL || "http://127.0.0.1:4186/");
assert.ok(["127.0.0.1","localhost"].includes(base.hostname));
const url = new URL("rice.html?case=school-change", base).href;
const path = "**/api/workspaces/rice/snapshot";
let browser;
before(async () => {
  browser = await chromium.launch({executablePath:process.env.CHROME_PATH,args:["--disable-webgl"]});
});
after(() => browser?.close());

for (const standalone of [false,true]) {
  test("01 archive stays read-only after correction, re-open and CSV renaming · "+(standalone?"file":"HTTP"), async t=>{
    const href=standalone?new URL(process.env.RICE_OFFLINE || "../dist/rice.html?case=school-change",import.meta.url).href:url;
    const p=await open(t,{width:standalone?360:1365,href});
    const bytes=readFileSync(new URL("../../演示样例/01-减量复算-合成.zip",import.meta.url));
    const entries=unzipSync(bytes);
    const upload=data=>p.setInputFiles("#archive-input",{name:"模拟历史.zip",mimeType:"application/zip",buffer:Buffer.from(data)});
    await step(p,"确认退库 20 袋");
    const original=await rows(p);
    await p.click("#open-import");
    const missing=Object.fromEntries(Object.entries(entries).filter(([n])=>!n.startsWith("after")));
    await upload(zipSync(missing));
    await p.locator("#archive-status").filter({hasText:"未替换草稿"}).waitFor();
    assert.ok(await p.isDisabled(".ri-apply"));
    await upload(bytes);
    await p.locator(".ri-audit-amount").first().filter({hasText:"复算退拣差额 10 袋"}).waitFor();
    await saved(p);
    assert.ok(await p.locator(".ri-body").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.env.QA_DIR) await p.screenshot({path:process.env.QA_DIR+"/archive-"+(standalone?"mobile":"desk")+".png"});
    async function inspect() {
      assert.ok(await p.isDisabled(".ri-apply"));
      assert.ok(await p.isDisabled(".ri-handover"));
      assert.ok(await p.isHidden(".ri-open-review"));
      assert.match(await text(p,".ri-status"),/仅供历史复算/);
      assert.match(await text(p,".ri-audit-title"),/V4 → V6/);
      assert.ok(await p.isHidden("#ri-basis"));
      assert.ok(await p.isVisible("#leave-archive"));
      assert.equal(await p.locator(".ri-quantities").count(),0);
      const data=await rows(p,".ri-export");
      assert.deepEqual(data.map(r=>[r.订单号,r.行号,r.原版本,r.新版本,r.原累计已拣,r.复算保留,r.复算退拣差额,r.原单位,r.新交期]),
        [["YR-17091","010","V4","V6","80","70","10","袋",""],["YR-17091","020","V4","V6","2","2","0","桶",""]]);
      return data;
    }
    const known=await inspect();
    await p.click("#leave-archive");
    assert.equal(await text(p,"#file-confirm"),"确认补拣 65 袋");
    await p.click("#open-import");
    await p.click(".ri-sample:has-text('仅改交期')");
    assert.ok(await p.isVisible(".ri-apply"));
    await upload(bytes);
    await p.locator(".ri-audit-amount").first().waitFor();
    await saved(p);
    await reopen(p);
    assert.deepEqual(await inspect(),known);
    for (const [i,key] of ["before","after","prep"].entries()) {
      const file=Object.entries(entries).find(([n])=>n.startsWith(key))[1];
      const slot=p.locator(".ri-slot").nth(i);
      const name="另存-"+i+".csv";
      await slot.locator("input").setInputFiles({name,mimeType:"text/csv",buffer:Buffer.from(file)});
      await slot.locator(".ri-filename").filter({hasText:name}).waitFor();
      await slot.locator(".ri-file-status").filter({hasText:"本地文件"}).waitFor();
      await saved(p);
    }
    await inspect();
    const sent=Object.entries(entries).find(([n])=>n.startsWith("prep"))[1];
    const changed=Buffer.from(sent).toString("utf8").replace(",80,4,0,80,",",80,4,20,60,");
    await p.locator(".ri-slot input").nth(2).setInputFiles({name:"已发车.csv",mimeType:"text/csv",buffer:Buffer.from(changed)});
    await p.locator(".ri-issues").filter({hasText:"已有发车"}).waitFor();
    assert.ok((await rows(p,".ri-export")).every(r=>r.复算退拣差额===""));
    await p.click("#ri-recover button");
    await p.locator("#ri-recover").waitFor({state:"hidden"});
    await p.click(".ri-close");
    await saved(p);
    await reopen(p);
    assert.deepEqual(await rows(p),original);
    await step(p,"确认补拣 65 袋");
    assert.equal((await ledger(p)).length,2);
  });
}

async function open(t, {width=1365, height=width<600?780:830, token, href=url}={}) {
  const context = await browser.newContext({ viewport:{width,height}, isMobile:width<600, hasTouch:width<600 });
  if (token) await context.addInitScript(value => localStorage.setItem("yl-kitchen-records:workspace-access-v1",value), token);
  const p = await context.newPage();
  const errors=[];
  p.on("pageerror",e => errors.push(e.message));
  p.on("request",r => { if (/^http/.test(r.url()) && new URL(r.url()).origin !== base.origin) errors.push(r.url()); });
  t.after(async () => { await context.close(); assert.deepEqual(errors,[]); });
  p.setDefaultTimeout(12000);
  await p.goto(href);
  await ready(p);
  return p;
}
async function ready(p) {
  await p.waitForFunction(() => !document.querySelector("dialog[aria-label='读取工作记录']")?.open &&
    /已恢复|数据库已连接|离线演示/.test(document.querySelector(".workspace-note")?.textContent));
}
const text = (p,id) => p.locator(id).innerText();
const saved = p => p.locator(".workspace-note").filter({hasText:/已保存/}).waitFor();
async function step(p, expected) {
  assert.equal(await text(p,"#file-confirm"), expected);
  await p.click("#file-confirm");
  await p.locator("#save-guard").waitFor({state:"hidden"});
  await saved(p);
}
async function reopen(p) {
  await p.reload();
  await ready(p);
}

const legacy=JSON.parse(readFileSync(new URL("./fixtures/rice-pre-ledger.json",import.meta.url))).examples;
test("offline first launch without URL options keeps both orders with networking disabled",async t=>{
  const href=new URL(process.env.RICE_OFFLINE || "../dist/rice.html",import.meta.url);
  href.search=href.hash="";
  assert.equal(href.protocol,"file:");
  const context=await browser.newContext({offline:true,viewport:{width:360,height:640},isMobile:true,hasTouch:true});
  const p=await context.newPage();
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  p.on("request",r=>{if(/^https?:/.test(r.url())) errors.push(r.url());});
  t.after(async()=>{await context.close();assert.deepEqual(errors,[])});
  p.setDefaultTimeout(10000);
  await p.goto(href.href);
  await ready(p);
  assert.ok(await p.isVisible("#try-school"));
  await p.click("#try-school");
  await saved(p);
  await step(p,"确认退库 20 袋");
  await reopen(p);
  assert.equal(await text(p,"#file-confirm"),"确认补拣 65 袋");
  await p.click("#try-multi");
  await saved(p);
  await step(p,"确认退库 6 袋");
  await reopen(p);
  await p.click("#open-roster");
  await p.locator("#roster-list button").first().waitFor();
  const list=await rows(p,"#roster-export");
  assert.deepEqual(list.filter(x=>Number(x.待补拣)>0).map(x=>x.待补拣+x.新单位).sort(),["12箱","65袋"]);
  await p.locator("#roster-list button").filter({hasText:"DEMO-065"}).click();
  await saved(p);
  await step(p,"确认补拣 65 袋");
  await reopen(p);
  assert.ok(await p.isHidden("#file-confirm"));
  assert.deepEqual((await ledger(p)).map(x=>x.动作+x.本次移动量),["退库20","补拣65"]);
});

test("a previously loaded 01 archive cannot revive a historic transfer after upgrade",async t=>{
  const href=new URL(process.env.RICE_OFFLINE || "../dist/rice.html?case=school-change",import.meta.url).href;
  const p=await open(t,{href});
  const entries=unzipSync(readFileSync(new URL("../../演示样例/01-减量复算-合成.zip",import.meta.url)));
  const files=Object.fromEntries(Object.entries(entries).map(([name,bytes])=>{
    const key=name.split("-")[0];
    return [key,{name:key+".csv",rows:Papa.parse(new TextDecoder().decode(bytes),{delimiter:","}).data}];
  }));
  const state=structuredClone(legacy.change);
  const inputs={};
  for(const [key,file] of Object.entries(files)) inputs[key]={ref:{id:key,name:file.name}};
  Object.assign(state.handover,{label:"本地文件",inputs,result:reconcileFiles(files),progress:[2,2],viewed:2});
  state.draft={selectedSample:"change",activeSample:null,open:false,slots:inputs};
  const raw=Object.fromEntries(Object.entries(files).map(([k,file])=>[k,Papa.unparse(file.rows)]));
  await p.evaluate(({state,raw})=>new Promise((resolve,reject)=>{
    const req=indexedDB.open("yl-17:"+location.pathname+":rice",1);
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result;
      const tx=db.transaction(["history","files"],"readwrite");
      tx.oncomplete=()=>{db.close();resolve()};
      tx.onabort=()=>reject(tx.error);
      for(const [key,data] of Object.entries(raw))
        tx.objectStore("files").put(new File([data],key+".csv",{type:"text/csv"}),key);
      tx.objectStore("history").add({revision:1,at:new Date().toISOString(),label:"旧版对照单",state});
    };
  }),{state,raw});
  await reopen(p);
  assert.ok(await p.isDisabled("#file-confirm"));
  assert.match(await text(p,"#newer-draft"),/历史复算/);
  assert.doesNotMatch(await handoff(p),/待退 10袋/);
  await p.click("#check-draft");
  assert.match(await text(p,".ri-status"),/仅供历史复算/);
  await p.click("#leave-archive");
  await p.click("#try-school");
  await saved(p);
  await step(p,"确认退库 20 袋");
  await reopen(p);
  assert.equal(await text(p,"#file-confirm"),"确认补拣 65 袋");
});

for(const [kind,state] of Object.entries(legacy)) {
  test("pre-ledger "+kind+" keeps applied ID, progress and real receipt count",async t=>{
    const href = new URL(process.env.RICE_OFFLINE || "../dist/rice.html?case=school-change",import.meta.url).href;
    const p=await open(t,{href});
    await p.evaluate(state=>new Promise((resolve,reject)=>{
      const req=indexedDB.open("yl-17:"+location.pathname+":rice",1);
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result;
        const tx=db.transaction("history","readwrite");
        tx.oncomplete=()=>{db.close();resolve()};
        tx.onabort=()=>reject(tx.error);
        tx.objectStore("history").add({revision:1,at:new Date().toISOString(),label:"旧版模拟",state});
      };
    }),state);
    await reopen(p);
    const [initial]=await rows(p);
    assert.equal(initial.订单号,"DEMO-065");
    assert.equal(initial.历次确认凭证,"");
    await p.click("#open-import");
    assert.deepEqual(await rows(p,".ri-handover"),[initial]);
    await p.click(".ri-close");
    await saved(p);
    if(kind==="change") {
      assert.match(initial.旧存档说明,/已记退库/);
      await step(p,"确认补拣 65 袋");
      await reopen(p);
      assert.equal((await rows(p))[0].旧存档说明,initial.旧存档说明);
      assert.deepEqual((await ledger(p)).map(r=>r.动作),["补拣"]);
      assert.match(await handoff(p),/旧存档已记退库/);
    } else {
      assert.ok(await p.isHidden("#file-confirm"));
      if(kind==="date") assert.match(initial.旧存档说明,/已记核交期/);
      await p.click("#try-school");
      await saved(p);
      assert.notEqual((await rows(p))[0].订单号,"DEMO-065");
      await step(p,"确认退库 20 袋");
      await reopen(p);
      await p.click("#open-import");
      await p.click("#rice-orders button");
      await saved(p);
      assert.deepEqual(await rows(p),[initial]);
    }
  });
}
async function download(p,selector) {
  const [d] = await Promise.all([p.waitForEvent("download"), p.click(selector)]);
  return (await buffer(await d.createReadStream())).toString("utf8");
}
async function rows(p, selector="#file-export") {
  const parsed = Papa.parse(await download(p,selector),{header:true,skipEmptyLines:true});
  assert.deepEqual(parsed.errors,[]);
  return parsed.data;
}
async function ledger(p) {
  await p.click("#open-shift");
  assert.ok(await p.locator("#shift-sheet").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  const data = await rows(p,"#export-receipts");
  assert.equal(new Set(data.map(r=>r.凭证号)).size,data.length);
  for(const [i,r] of data.entries()) {
    assert.equal(Number(r.登记顺序),i+1);
    assert.ok(Number.isFinite(Date.parse(r.确认时间UTC)));
    assert.ok(r.订单号 && r.行号 && r.凭证号 && r.生效版本 && r.原版本);
  }
  await p.click("#shift-sheet header button");
  return data;
}
// Use raw pointer coordinates for the second press. A locator click waits for
// the next button to become enabled and would conceal an accidental double tap.
async function centerOf(p, selector) {
  const b = await p.locator(selector).boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
}
const standaloneCase = new URL(process.env.RICE_OFFLINE || "../dist/rice.html?case=school-change", import.meta.url);
standaloneCase.searchParams.set("case","school-change");

for (const touch of [true,false]) {
  test("offset presses cannot pick immediately after return · " + (touch ? "touch file" : "mouse HTTP"), async t=>{
    const p = await open(t, touch ? {width:390,height:844,href:standaloneCase.href} : {width:1366,height:768});
    if (touch) {
      await p.context().setOffline(true);
      await p.emulateMedia({reducedMotion:"reduce"});
    }
    const [x,y] = await centerOf(p,"#file-confirm");
    const press = (x,y) => touch ? p.touchscreen.tap(x,y) : p.mouse.click(x,y);
    await press(x,y);
    await p.locator("#file-confirm[aria-disabled=true]").waitFor();
    await press(x+36,y);
    assert.ok(await p.isVisible("#repeat-note"));
    assert.equal(await text(p,"#file-confirm"),"确认补拣 65 袋");
    if (!touch) {
      // Starting a hold too early must still be rejected on a late release.
      await p.mouse.move(x-25,y);
      await p.mouse.down();
      await p.locator("#file-confirm[aria-disabled]").waitFor({state:"hidden"});
      await p.mouse.up();
      assert.equal(await p.getAttribute("#file-confirm","aria-disabled"),"true");
    }
    await p.locator("#file-confirm:not([aria-disabled])").waitFor();
    assert.deepEqual((await ledger(p)).map(r=>r.动作+r.本次移动量),["退库20"]);
    await step(p,"确认补拣 65 袋");
    await reopen(p);
    assert.deepEqual((await ledger(p)).map(r=>r.动作+r.本次移动量),["退库20","补拣65"]);
  });
}

test("offset press after batch cannot register the remainder under the closed dialog",async t=>{
  const p=await open(t,{width:390,height:844,href:standaloneCase.href});
  await p.tap("#open-count");
  await p.fill("#count-qty","7");
  const [x,y]=await centerOf(p,"#count-commit");
  await p.touchscreen.tap(x,y);
  await p.locator("#file-confirm[aria-disabled=true]").waitFor();
  await p.touchscreen.tap(x+30,y+1);
  assert.ok(await p.isVisible("#repeat-note"));
  assert.equal(await text(p,"#file-confirm"),"确认退库 13 袋");
  await reopen(p);
  assert.deepEqual((await ledger(p)).map(r=>r.动作+r.本次移动量),["退库7"]);
  await step(p,"确认退库 13 袋");
  assert.equal(await text(p,"#file-confirm"),"确认补拣 65 袋");
  assert.deepEqual((await ledger(p)).map(r=>r.动作+r.本次移动量),["退库7","退库13"]);
});

test("offset press after replay or recalculation cannot create the first receipt",async t=>{
  const p=await open(t,{width:360,height:640,href:standaloneCase.href});
  await p.tap("#steps button:first-child");
  await p.tap("#file-confirm");
  const retry=async expected=>{
    const [x,y]=await centerOf(p,"#file-confirm");
    await p.touchscreen.tap(x+36,y);
    assert.ok(await p.isVisible("#repeat-note"));
    assert.equal(await text(p,"#file-confirm"),expected);
    assert.equal(await text(p,"[data-proof=receipts]"),"凭证 0");
  };
  await retry("确认退库 20 袋");
  await p.fill("#school-staged","8");
  await p.tap("#apply-staging");
  await retry("确认退库 8 袋");
  await saved(p);
  await reopen(p);
  await step(p,"确认退库 8 袋");
  assert.deepEqual((await ledger(p)).map(r=>r.动作+r.本次移动量),["退库8"]);
});

test("offset press on manual order confirmation cannot also return the rice",async t=>{
  const p=await open(t,{width:390,height:844,href:new URL("rice.html",standaloneCase).href});
  await p.tap("#primary");
  const [x,y]=await centerOf(p,"#primary");
  await p.touchscreen.tap(x+32,y);
  assert.match(await text(p,"#primary"),/确认退库 20 袋/);
  assert.match(await text(p,"#announce"),/已拦截/);
  await p.tap("#primary");
  assert.match(await text(p,"#primary"),/确认补拣 65 袋/);
});

test("short screen keeps the repeat warning above the control and does not lock the next line",async t=>{
  const p=await open(t,{width:320,height:568,href:standaloneCase.href});
  await p.tap("#try-multi");
  await p.locator("#queue-lines").waitFor();
  await p.evaluate(()=>scrollTo(0,0));
  await p.tap("#file-confirm");
  await p.locator("#file-confirm[aria-disabled=true]").waitFor();
  const [x,y]=await centerOf(p,"#file-confirm");
  await p.touchscreen.tap(x+31,y);
  assert.ok(await p.isVisible("#repeat-note"));
  assert.ok(await p.evaluate(()=>{
    const warning=document.querySelector("#repeat-note").getBoundingClientRect();
    const control=document.querySelector("#file-confirm").getBoundingClientRect();
    return warning.top>=0 && warning.bottom<=control.top && control.bottom<=innerHeight && !scrollY;
  }));
  assert.deepEqual(await centerOf(p,"#file-confirm"),[x,y]);
  assert.equal(await text(p,"#file-confirm"),"确认补拣 12 箱");
  await p.tap("#file-next");
  assert.ok(await p.isEnabled("#file-confirm"));
  assert.ok(await p.isHidden("#repeat-note"));
  await step(p,"确认新交期");
  assert.deepEqual((await ledger(p)).map(r=>[r.动作,r.本次移动量]),[["退库","6"],["核交期",""]]);
});

async function handoff(p) {
  await p.keyboard.press("Alt+j");
  const body = await download(p,"yl-handoff #save");
  await p.click("yl-handoff #close");
  return body;
}
async function snapshot(p) {
  return p.evaluate(async () => (await fetch("/api/workspaces/rice/snapshot",{headers:{
    Authorization:"Bearer "+localStorage.getItem("yl-kitchen-records:workspace-access-v1")
  }})).json());
}
for (const standalone of [false,true]) {
  test("65 bags: saved return, timeline, school and multi resume, historical preview, exports · "+(standalone?"file":"HTTP"), async t => {
    const href = standalone ? new URL(process.env.RICE_OFFLINE || "../dist/rice.html?case=school-change",import.meta.url).href : url;
    const p=await open(t,{width:standalone?375:1280,href});
    await p.click("#open-shift");
    assert.ok(await p.isDisabled("#export-receipts"));
    await p.click("#shift-sheet header button");
    assert.match(await handoff(p),/待退 20袋，待补 65袋/);
    await step(p,"确认退库 20 袋");
    await reopen(p);
    assert.equal(await text(p,"#file-confirm"),"确认补拣 65 袋");
    await p.locator("#steps button").first().click();
    const txt=await handoff(p);
    assert.match(txt,/待退 0袋，待补 65袋/);
    const [row]=await rows(p);
    assert.deepEqual([row.原版本,row.新版本,row.原编码,row.新编码,row.已确认退回,row.待退回,row.待补拣],["V1","V2","RICE-A","RICE-B","20","0","65"]);
    assert.ok(txt.includes(row.历次确认凭证));
    await p.click("#file-confirm");
    await step(p,"确认补拣 65 袋");
    await reopen(p);
    assert.ok(await p.isHidden("#file-confirm"));
    const [done]=await rows(p);
    assert.equal(done.待补拣,"0");
    assert.equal(done.历次确认凭证.split(" / ").length,2);
    assert.ok(done.历次确认凭证.startsWith(row.历次确认凭证));
    const moves=await ledger(p);
    assert.deepEqual(moves.map(r=>[r.生效版本,r.动作,r.商品编码,r.本次移动量,r.单位,r.关联备货单号]),
      [["V2","退库","RICE-A","20","袋","DEMO-P01 / DEMO-P02"],["V2","补拣","RICE-B","65","袋","DEMO-P01 / DEMO-P02"]]);
    assert.ok(moves.every(r=>done.历次确认凭证.includes(r.凭证号)));
    await p.click("#open-import");
    await p.click("[data-history]");
    await p.locator("#rice-workspace select").selectOption("1");
    await p.click("[data-open]");
    await p.locator("#rice-history").waitFor();
    assert.match(await text(p,"#past-rows"),/待补 65 袋/);
    await p.click("#back-live");
    await saved(p);
    await p.locator("#steps button").first().click();
    await reopen(p);
    assert.ok(await p.isHidden("#file-confirm"));
    assert.deepEqual((await rows(p))[0],done);
    await p.click("#try-multi");
    await step(p,"确认退库 6 袋");
    await p.click("#try-school");
    await p.locator("#file-order-id").filter({hasText:"DEMO-065"}).waitFor();
    assert.deepEqual((await rows(p))[0],done);
    await p.click("#try-multi");
    await saved(p);
    await reopen(p);
    assert.equal(await text(p,"#file-confirm"),"确认补拣 12 箱");
    assert.equal((await rows(p))[0].已确认退回,"6");
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  });
}

test("two independent sessions sharing a synthetic workspace: only one return is accepted", async t => {
  const token = randomBytes(32).toString("hex");
  const clients=await Promise.all([open(t,{token}),open(t,{token,width:390})]);
  const statuses=[];
  for(const p of clients) p.on("response",r=>{
    if(r.url().endsWith("/rice/snapshot") && r.request().method()==="POST") statuses.push(r.status());
  });
  await Promise.all(clients.map(p=>p.click("#file-confirm")));
  await Promise.all(clients.map(p=>p.waitForFunction(()=>document.querySelector("#save-guard[open] #save-retry:not([hidden])") ||
      document.querySelector("#file-confirm").textContent.includes("补拣"))));
  assert.deepEqual(statuses.sort(),[200,409]);
  const loser=await clients[0].isVisible("#save-retry")?clients[0]:clients[1];
  assert.match(await text(loser,"#save-title"),/另一页面已更新/);
  assert.equal(await text(loser,"#file-confirm"),"确认退库 20 袋");
  await loser.click("#save-retry");
  await ready(loser);
  await step(loser,"确认补拣 65 袋");
  const result=await snapshot(loser);
  assert.equal(result.revision,2);
  assert.deepEqual(result.state.handover.receipts.map(r=>[r.action,r.quantity]),[["退库",20],["补拣",65]]);
});

for (const lost of [false,true]) {
  test(lost?"lost acknowledgement reuses operation and receipt":"temporary service failure never advances a task before retry",async t=>{
    const p=await open(t);
    let operation,receipt;
    await p.route(path,async route=>{
      const payload=route.request().postDataJSON();
      operation=payload.operation;
      receipt=payload.state.handover.receipts[0].id;
      if(lost) {
        const res=await route.fetch();
        assert.equal(res.status(),200);
        await route.abort();
      } else await route.fulfill({status:503,json:{error:"模拟中断"}});
    },{times:1});
    await p.click("#file-confirm");
    await p.waitForSelector("#save-retry");
    assert.equal(await text(p,"#metric-old"),"20 袋");
    assert.equal((await snapshot(p)).revision,lost?1:0);
    const next=p.waitForRequest(r=>r.method()==="POST" && r.url().endsWith("/rice/snapshot"));
    await p.click("#save-retry");
    assert.equal((await next).postDataJSON().operation,operation);
    await ready(p);
    assert.equal(await text(p,"#file-confirm"),"确认补拣 65 袋");
    const result=await snapshot(p);
    assert.equal(result.revision,1);
    assert.deepEqual(result.state.handover.receipts.map(r=>r.id),[receipt]);
  });
}

for (const outcome of ["unavailable","committed","moved-on"]) {
  test("closed tab with unacknowledged receipt · "+outcome,async t=>{
    const token=randomBytes(32).toString("hex");
    const p=await open(t,{token,width:375});
    const context=p.context();
    let request;
    await p.route(path,async route=>{
      request=route.request().postDataJSON();
      if(outcome==="committed") {
        assert.equal((await route.fetch()).status(),200);
        return route.abort();
      }
      return route.fulfill({status:503,json:{error:"合成服务中断"}});
    });
    await p.click("#open-count");
    await p.fill("#count-qty","7");
    await p.click("#count-commit");
    await p.waitForSelector("#save-retry");
    await p.close();
    if(outcome==="moved-on") {
      const other=await open(t,{token});
      await step(other,"确认退库 20 袋");
    }
    const again=await context.newPage();
    const sent=[];
    again.setDefaultTimeout(8000);
    again.on("request",r=>{
      if(r.method()==="POST" && r.url().endsWith("/rice/snapshot"))sent.push(r.postDataJSON());
    });
    await again.goto(url);
    if(outcome==="moved-on") {
      await again.waitForSelector("#save-retry");
      assert.match(await text(again,"#save-reason"),/退库 7 袋.*停止重试/);
      await again.click("#save-retry");
    }
    await ready(again);
    assert.equal(await text(again,"#file-confirm"),outcome==="moved-on"?"确认补拣 65 袋":"确认退库 13 袋");
    if(outcome!=="moved-on") assert.match(await text(again,".workspace-note"),/已恢复关页前的确认/);
    assert.deepEqual(sent,outcome==="unavailable"?[request]:[]);
    const archived=await snapshot(again);
    assert.equal(archived.revision,1);
    const receipts=archived.state.handover.receipts;
    assert.equal(receipts.length,1);
    if(outcome==="moved-on")assert.equal(receipts[0].quantity,20);
    else assert.deepEqual(receipts,request.state.handover.receipts);
    await reopen(again);
    assert.deepEqual(await snapshot(again),archived);
    assert.equal(sent.length,outcome==="unavailable"?1:0);
  });
}

test("an unacknowledged request stays with its own anonymous workspace on the same tab",async t=>{
  const p=await open(t);
  const key="yl-kitchen-records:workspace-access-v1";
  const token=await p.evaluate(k=>localStorage.getItem(k),key);
  const change=async value=>{
    await p.evaluate(([k,v])=>localStorage.setItem(k,v),[key,value]);
    await reopen(p);
    return snapshot(p);
  };
  await p.route(path,r=>r.fulfill({status:503,json:{error:"中断"}}),{times:1});
  await p.click("#file-confirm");
  await p.waitForSelector("#save-retry");
  const isolated=await change(randomBytes(32).toString("hex"));
  assert.equal(isolated.revision,0);
  assert.equal(await text(p,"#file-confirm"),"确认退库 20 袋");
  const old=await change(token);
  assert.equal(old.revision,1);
  assert.equal(old.state.handover.receipts.length,1);
  assert.equal(await text(p,"#file-confirm"),"确认补拣 65 袋");
});

test("an always-visible second screen notices a committed return without attempting a write",async t=>{
  const token=randomBytes(32).toString("hex");
  const a=await open(t,{token});
  const b=await open(t,{token});
  assert.ok(await b.evaluate(()=>!document.hidden));
  let writes=0;
  b.on("request",r=>{if(r.method()==="POST")writes++});
  await step(a,"确认退库 20 袋");
  await b.waitForSelector("#save-retry",{timeout:15000});
  assert.match(await text(b,"#save-reason"),/过期/);
  assert.equal(writes,0);
  await b.click("#save-retry");
  await ready(b);
  assert.equal(await text(b,"#file-confirm"),"确认补拣 65 袋");
});


for (const [filled, qty, expected] of [
  [false,50,"确认补拣 50 袋"], [true,50,"确认退库 15 袋"],
  [false,65,"确认补拣 65 袋"], [true,65,"确认新交期"], [true,70,"确认补拣 5 袋"],
]) {
  test("V3 from " + (filled ? 65 : 0) + " to " + qty + " bags, V2 arriving late stays blocked", async t => {
    const p = await open(t,{width:filled?1280:360});
    await step(p,"确认退库 20 袋");
    if(filled) await step(p,"确认补拣 65 袋");
    await p.click("#open-import");
    await p.fill("#third-order [name=quantity]",String(qty));
    await p.click("#third-order button");
    assert.ok(await p.locator(".ri-body").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await saved(p);
    await reopen(p);
    const [draft]=await rows(p,".ri-handover");
    assert.equal(draft.新版本,"V3");
    assert.equal(draft.新交期,"2026-12-17");
    assert.equal(draft.原已拣,filled?"65":"0");
    assert.equal(draft.待退回,String(Math.max(0,(filled?65:0)-qty)));
    assert.equal(draft.待补拣,String(Math.max(0,qty-(filled?65:0))));
    await p.click(".ri-apply");
    await saved(p);
    assert.equal(await text(p,"#file-confirm"),expected);
    await p.click("#open-import");
    await p.locator(".ri-sample").filter({hasText:"换品改单"}).click();
    assert.match(await text(p,".ri-status"),/旧版晚到/);
    assert.ok(await p.isDisabled(".ri-apply"));
    assert.ok(await p.isDisabled(".ri-handover"));
    await p.click("#ri-recover button");
    await saved(p);
    assert.ok(await p.isHidden("#ri-recover"));
    assert.equal((await rows(p,".ri-handover"))[0].新版本,"V3");
    await p.click(".ri-close");
    await step(p,expected);
    await reopen(p);
    assert.ok(await p.isHidden("#file-confirm"));
    const after=await snapshot(p);
    const receipts=after.state.handover.receipts;
    assert.equal(receipts.length,filled?3:2);
    assert.equal(receipts.at(-1).version,"V3");
    assert.equal(receipts.at(-1).quantity,Math.abs(qty-(filled?65:0)));
    assert.equal(receipts.filter(r=>r.name==="A 大米").length,1);
    const [final]=await rows(p);
    assert.equal(final.已确认退回,draft.待退回);
    assert.equal(final.已确认补拣,draft.待补拣);
    assert.equal(final.待退回,"0");
    assert.equal(final.待补拣,"0");
    assert.ok(final.历次确认凭证.includes(receipts.at(-1).id));
  });
}


test("independent uploads keep correct receipts when rows and file names change, correction unblocks one row",async t=>{
  const p=await open(t,{width:390});
  const head=["订单号","行号","商品编码","商品名称","规格","单位","数量","交期","版本"];
  const ph=["订单号","行号","备货单号","商品编码","品名","规格","单位","已拣数量","版本"];
  const id="合成-交接-091";
  const old=["C-9","黑米","5kg","袋"], fresh=["C-4","黑米","500g×6","箱"];
  const order=(n,line,goods,q)=>[id,line,...goods,q,"2026-12-21","V"+n];
  const before=[head,order(1,"010",old,30),order(1,"020",old,30)];
  const after=[head,order(2,"010",fresh,11),order(2,"020",old,12)];
  const pick=(line,q)=>[id,line,"P1",...old,q,"V1"];
  const prep=[ph,pick("020",15),pick("010",9),pick("020",15)];
  async function upload(i,rows,name) {
    const card=p.locator(".ri-slot").nth(i);
    await card.locator("input").setInputFiles({name,mimeType:"text/csv",buffer:Buffer.from(Papa.unparse(rows))});
    await card.locator(".ri-file-status").filter({hasText:"本地文件"}).waitFor();
    await saved(p);
  }
  await p.click("#open-import");
  await upload(0,before,"a.csv");
  await upload(1,after,"b.csv");
  await upload(2,prep,"c.csv");
  await p.click(".ri-apply");
  await step(p,"确认退库 9 袋");
  const first=await rows(p);
  assert.equal(first[1].交接状态,"需复核");
  assert.equal(first[1].待退回,"");
  assert.equal(first[0].待补拣,"11");
  await p.click("#open-import");
  await upload(0,[head,before[2],before[1]],"原单-重发.csv");
  await upload(1,[head,after[2],after[1]],"新版-重发.csv");
  await upload(2,[ph,pick("010",9)],"缺一行.csv");
  const missing=await rows(p,".ri-handover");
  assert.equal(missing[0].交接状态,"需复核");
  assert.match(missing[0].需复核原因,/缺少备货凭证/);
  assert.equal(missing[0].待补拣,"");
  await upload(2,[ph,pick("010",9),pick("020",15)],"核清.csv");
  const [fixed,resumed]=await rows(p,".ri-handover");
  assert.equal(resumed.历次确认凭证,first[0].历次确认凭证);
  assert.equal(resumed.行号,"010");
  assert.equal(resumed.待退回,"0");
  assert.equal(fixed.待退回,"3");
  await p.click(".ri-apply");
  await step(p,"确认补拣 11 箱");
  await p.click("#file-next");
  await step(p,"确认退库 3 袋");
  await reopen(p);
  const result=await snapshot(p);
  assert.deepEqual(result.state.handover.receipts.map(r=>[r.line,r.sku,r.action,r.quantity,r.unit]),
     [["010","C-9","退库",9,"袋"],["010","C-4","补拣",11,"箱"],["020","C-9","退库",3,"袋"]]);
  await p.click("#open-import");
  await upload(1,[head,order(2,"010",fresh,12),after[2]],"同版错量.csv");
  assert.ok(await p.isDisabled(".ri-apply"));
  await p.click("#ri-recover button");
  await p.locator("#ri-recover").waitFor({state:"hidden"});
  await saved(p);
  assert.ok(await p.isEnabled(".ri-apply"));
  assert.equal((await rows(p,".ri-handover"))[1].待补拣,"0");
  await upload(1,after,"再来一次.csv");
  await p.click(".ri-apply");
  assert.ok(await p.isHidden("#file-confirm"));
  await saved(p);
  assert.equal((await snapshot(p)).state.handover.receipts.length,3);
  const items=await ledger(p);
  assert.deepEqual(items.map(r=>[r.行号,r.商品编码,r.规格,r.本次移动量,r.单位]),
    [["010","C-9","5kg","9","袋"],["010","C-4","500g×6","11","箱"],["020","C-9","5kg","3","袋"]]);
});


test("server rejects an old progress snapshot even with the newest storage revision",async t=>{
  const p=await open(t);
  await step(p,"确认退库 20 袋");
  const older=await snapshot(p);
  await step(p,"确认补拣 65 袋");
  const latest=await snapshot(p);
  const status=await p.evaluate(async ({base,state})=>{
    const res = await fetch("/api/workspaces/rice/snapshot",{method:"POST", headers:{
      "Content-Type":"application/json",Authorization:"Bearer "+localStorage.getItem("yl-kitchen-records:workspace-access-v1")
    },body:JSON.stringify({base,state,operation:crypto.randomUUID(),label:"旧页重放测试"})});
    return res.status;
  },{base:latest.revision,state:older.state});
  assert.equal(status,409);
  assert.deepEqual(await snapshot(p),latest);
});

test("a missing original on resume pauses actions until the matching file is supplied",async t=>{
  const p=await open(t,{width:390});
  await p.click("#open-import");
  const slot=p.locator(".ri-slot").nth(2);
  const csv=await download(p,'.ri-slot:nth-child(3) a.ri-template');
  const upload=async name=>{
    await slot.locator("input").setInputFiles({name,mimeType:"text/csv",buffer:Buffer.from(csv)});
    await slot.locator(".ri-file-status").filter({hasText:"本地文件"}).waitFor();
    await saved(p);
    await p.click(".ri-apply");
    await saved(p);
  };
  await upload("原备货.csv");
  await step(p,"确认退库 20 袋");
  const before=(await snapshot(p)).state.handover.receipts;
  const fileRoute="**/api/workspaces/rice/files/*";
  await p.route(fileRoute,route=>route.fulfill({status:404,json:{error:"模拟原件缺失"}}));
  await reopen(p);
  assert.ok(await p.isDisabled("#file-confirm"));
  assert.match(await text(p,"#newer-draft"),/原件读取失败/);
  await p.unroute(fileRoute);
  await p.click("#check-draft");
  assert.ok(await p.isDisabled(".ri-apply"));
  await upload("补发原备货.csv");
  assert.ok(await p.isEnabled("#file-confirm"));
  assert.deepEqual((await snapshot(p)).state.handover.receipts,before);
  await step(p,"确认补拣 65 袋");
  await reopen(p);
  assert.ok(await p.isHidden("#file-confirm"));
  assert.equal((await ledger(p)).length,2);
});

async function count(p,amount,preview) {
  await p.click("#open-count");
  await p.fill("#count-qty",String(amount));
  assert.equal(await text(p,"#count-preview"),preview);
  await p.click("#count-commit");
  await p.locator("#save-guard").waitFor({state:"hidden"});
  await saved(p);
}
test("mobile split return, duplicate input, 25 picked and V3 need 50 after a shift change",async t=>{
  const p=await open(t,{width:375});
  await count(p,7,"这次新增 7 袋 · 还剩 13 袋");
  await reopen(p);
  assert.equal(await text(p,"#metric-old"),"13 袋");
  assert.equal(await text(p,"#file-confirm"),"确认退库 13 袋");
  assert.ok(await p.isHidden("#school-staging"));
  await p.click("#open-count");
  for(const n of ["7","6","21","-2"]) {
    await p.fill("#count-qty",n);
    assert.ok(await p.isDisabled("#count-commit"));
  }
  await p.click("#count-close");
  await step(p,"确认退库 13 袋");
  await count(p,25,"这次新增 25 袋 · 还剩 40 袋");
  await reopen(p);
  assert.equal(await text(p,"#file-confirm"),"确认补拣 40 袋");
  assert.equal(await text(p,"#metric-old"),"25 袋");
  assert.equal(await text(p,"#metric-pick"),"40 袋");
  if(process.env.QA_DIR) await p.screenshot({path:process.env.QA_DIR+"/partial.png",fullPage:true});
  await p.locator("#steps button").nth(1).click();
  assert.ok(await p.isHidden("#open-count"));
  const [r]=await rows(p);
  assert.deepEqual([r.已确认退回,r.待退回,r.已确认补拣,r.待补拣],["20","0","25","40"]);
  assert.match(await handoff(p),/待退 0袋，待补 40袋/);
  await p.click("#file-confirm");
  await p.click("#open-import");
  assert.match(await text(p,"#third-stock"),/已拣 25 袋/);
  assert.deepEqual(await p.locator(".ri-quantities b").allTextContents(),["20 袋","0 袋","0 袋","40 袋"]);
  assert.match(await text(p,".ri-live"),/本版已退 20 袋.*本版已补 25 袋/);
  await p.click("#third-order button");
  await p.click(".ri-apply");
  await step(p,"确认补拣 25 袋");
  await reopen(p);
  const h=(await snapshot(p)).state.handover;
  assert.deepEqual(h.receipts.map(r=>[r.version,r.action,r.quantity]),
    [["V2","退库",7],["V2","退库",13],["V2","补拣",25],["V3","补拣",25]]);
  assert.equal(await text(p,"#metric-old"),"50 袋");
  const moves = await ledger(p);
  assert.deepEqual(moves.map(r=>[r.生效版本,r.动作,r.本次移动量,r.本版同向累计]),
    [["V2","退库","7","7"],["V2","退库","13","20"],["V2","补拣","25","25"],["V3","补拣","25","25"]]);
  assert.equal(moves.filter(r=>r.商品编码==="RICE-B" && r.动作==="补拣" && r.单位==="袋")
    .reduce((total,r)=>total+Number(r.本次移动量),0),50);
  assert.ok(await p.isHidden("#open-count"));
});
test("unchanged and deadline-only goods keep the remaining ordinary work separate",async t=>{
  const p=await open(t);
  await p.click("#try-multi");
  await saved(p);
  const data=await rows(p);
  assert.equal(data[1].常规备货未拣,"5");
  assert.equal(data[3].常规备货未拣,"14");
  assert.equal(data[4].常规备货未拣,"");
  await p.selectOption("#file-line","1");
  assert.ok(await p.isHidden("#open-count"));
  await step(p,"确认新交期");
  const txt=await handoff(p);
  assert.match(txt,/原计划未拣 5 桶/);
  assert.match(txt,/原计划未拣 14 包/);
  assert.equal((await rows(p))[1].待补拣,"0");
  const [check]=await ledger(p);
  assert.deepEqual([check.动作,check.本次移动量,check.本版同向累计,check.新交期],["核交期","","","2026-12-17"]);
});

test("a parked V3 suspends V2 and a returning client checks the latest order before picking",async t=>{
  const token = randomBytes(32).toString("hex");
  const a=await open(t,{token,width:375});
  await step(a,"确认退库 20 袋");
  const b=await open(t,{token});
  assert.equal(await text(b,"#file-confirm"),"确认补拣 65 袋");
  await a.click("#open-import");
  await a.click("#third-order button");
  await a.click(".ri-close");
  await saved(a);
  await reopen(a);
  assert.match(await text(a,"#newer-draft"),/V3 草稿待核，V2 作业已暂停/);
  assert.ok(await a.isDisabled("#file-confirm"));
  assert.ok(await a.isHidden("#open-count"));
  assert.ok(await a.isDisabled("#file-export"));
  const txt=await handoff(a);
  assert.match(txt,/V3 草稿待核/);
  assert.doesNotMatch(txt,/待补 65袋/);
  await a.click("#check-draft");
  await a.click(".ri-apply");
  await saved(a);
  assert.equal(await text(a,"#file-confirm"),"确认补拣 50 袋");
  const before=await snapshot(a);
  await b.bringToFront();
  await b.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await b.waitForSelector("#save-retry");
  assert.match(await text(b,"#save-reason"),/过期/);
  assert.deepEqual(await snapshot(a),before);
  await b.click("#save-retry");
  await ready(b);
  await step(b,"确认补拣 50 袋");
  const moves=await ledger(b);
  assert.deepEqual(moves.map(r=>[r.生效版本,r.动作,r.本次移动量]),[["V2","退库","20"],["V3","补拣","50"]]);
});

for (const standalone of [false,true]) {
  test("holding Enter must not confirm a second movement after a receipt or replay · "+(standalone?"file":"HTTP"),async t=>{
    const href=standalone?new URL(process.env.RICE_OFFLINE || "../dist/rice.html?case=school-change",import.meta.url).href:url;
    const p=await open(t,{width:standalone?375:1280,href});
    const pressAndHold=async expected=>{
      await p.focus("#file-confirm");
      await p.keyboard.down("Enter");
      await p.locator("#file-confirm").filter({hasText:expected}).waitFor();
      await p.keyboard.down("Enter");
      await p.keyboard.down("Enter");
      await p.keyboard.up("Enter");
      await p.locator("#save-guard").waitFor({state:"hidden"});
    };
    await pressAndHold("确认补拣 65 袋");
    await saved(p);
    await reopen(p);
    assert.deepEqual((await ledger(p)).map(r=>r.动作),["退库"]);
    await p.locator("#steps button").first().click();
    assert.equal(await text(p,"#file-confirm"),"返回当前节点");
    await pressAndHold("确认补拣 65 袋");
    assert.deepEqual((await ledger(p)).map(r=>r.动作),["退库"]);
    await p.focus("#file-confirm");
    await p.keyboard.press("Enter");
    await p.locator("#file-confirm").waitFor({state:"hidden"});
    await saved(p);
    await reopen(p);
    assert.deepEqual((await ledger(p)).map(r=>[r.动作,r.本次移动量]),[["退库","20"],["补拣","65"]]);
  });
}

for (const standalone of [false,true]) {
  test("a held draft survives changing orders and loading other evidence · "+(standalone?"file":"HTTP"),async t=>{
    const href=standalone?new URL(process.env.RICE_OFFLINE || "../dist/rice.html?case=school-change",import.meta.url).href:url;
    const p=await open(t,{width:standalone?375:1366,href});
    await step(p,"确认退库 20 袋");
    const original=await ledger(p);
    await p.click("#open-import");
    await p.fill("#third-order [name=quantity]","47");
    await p.fill("#third-order [name=due]","2026-12-23");
    await p.click("#third-order button");
    await p.click(".ri-close");
    await saved(p);
    await p.click("#try-multi");
    await saved(p);
    await step(p,"确认退库 6 袋");
    await reopen(p);
    assert.equal(await text(p,"#file-confirm"),"确认补拣 12 箱");
    assert.match(await handoff(p),/DEMO-065.*V3 草稿待核/);
    await p.click("#try-school");
    await saved(p);
    await reopen(p);
    assert.ok(await p.isDisabled("#file-confirm"));
    assert.match(await text(p,"#newer-draft"),/V3 草稿待核/);
    await p.click("#check-draft");
    assert.equal(await p.inputValue("#third-order [name=quantity]"),"47");
    assert.equal(await p.inputValue("#third-order [name=due]"),"2026-12-23");
    await p.click(".ri-sample:has-text('换品改单')");
    assert.ok(await p.isDisabled(".ri-apply"));
    assert.ok(await p.isDisabled(".ri-handover"));
    await p.click(".ri-close");
    await saved(p);
    assert.ok(await p.isDisabled("#file-confirm"));
    await p.click("#check-draft");
    const [preview]=await rows(p,".ri-handover");
    assert.deepEqual([preview.新版本,preview.待补拣,preview.新交期],["V3","47","2026-12-23"]);
    await p.click(".ri-apply");
    await saved(p);
    await reopen(p);
    await step(p,"确认补拣 47 袋");
    const moves=await ledger(p);
    assert.deepEqual(moves[0],original[0]);
    assert.deepEqual(moves.map(r=>[r.生效版本,r.动作,r.本次移动量]),[["V2","退库","20"],["V3","补拣","47"]]);
    await p.click("#try-multi");
    await saved(p);
    assert.equal(await text(p,"#file-confirm"),"确认补拣 12 箱");
    assert.doesNotMatch(await handoff(p),/V3 草稿待核/);
  });
}

for (const standalone of [false,true]) {
  test("all-order handoff reopens at the right line and separates holds from live balances · "+(standalone?"file":"HTTP"),async t=>{
    const href=standalone?new URL(process.env.RICE_OFFLINE || "../dist/rice.html?case=school-change",import.meta.url).href:url;
    const p=await open(t,{width:standalone?360:1366,href});
    const show=async()=>{
      await p.click("#open-roster");
      await p.locator("#roster-list button").first().waitFor();
      assert.ok(await p.locator("#roster").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    };
    const close=()=>p.click("#roster header button");
    await step(p,"确认退库 20 袋");
    await p.click("#try-multi");
    await saved(p);
    await step(p,"确认退库 6 袋");
    await reopen(p);
    assert.match(await handoff(p),/其他订单 · DEMO-065 · V2/);
    const before=standalone?null:await snapshot(p);
    await show();
    assert.equal(await text(p,"#roster-info"),"共 2 单，2 单待交接 · 显示 6 / 6 行");
    const all=await rows(p,"#roster-export");
    assert.equal(all.length,6);
    const find=(id,line)=>all.find(r=>r.订单号===id && r.行号===line);
    const a=find("DEMO-065","10");
    const b=find("DEMO-交接-018","10");
    assert.deepEqual([a.本版已退,a.待退回,a.待补拣,a.新单位,a.新交期],["20","0","65","袋","2026-12-15"]);
    assert.deepEqual([b.本版已退,b.原单位,b.待补拣,b.新单位],["6","袋","12","箱"]);
    assert.equal(find("DEMO-交接-018","20").待办事项,"确认新交期");
    assert.equal(find("DEMO-交接-018","30").待退回,"3");
    assert.equal(find("DEMO-交接-018","40").交接状态,"常规备货");
    assert.equal(find("DEMO-交接-018","40").常规备货未拣,"14");
    assert.equal(find("DEMO-交接-018","50").待补拣,"");
    if(process.env.QA_DIR) await p.screenshot({path:process.env.QA_DIR+"/roster-"+(standalone?"mobile":"desktop")+".png"});
    await p.selectOption("#roster-status","需复核");
    await p.fill("#roster-query","P-50");
    assert.deepEqual(await rows(p,"#roster-export"),[find("DEMO-交接-018","50")]);
    const first=await rows(p,"#roster-ledger");
    assert.deepEqual(first.map(r=>[r.订单号,r.动作,r.本次移动量]).sort(),[["DEMO-065","退库","20"],["DEMO-交接-018","退库","6"]]);
    if (!standalone) assert.deepEqual(await snapshot(p),before);
    await p.click("#roster-list button");
    await p.locator("#roster").waitFor({state:"hidden"});
    await saved(p);
    assert.equal(await text(p,"#review-line"),"行 50");
    await show();
    await p.fill("#roster-query","DEMO-065");
    await p.click("#roster-list button");
    await p.locator("#roster").waitFor({state:"hidden"});
    await saved(p);
    assert.equal(await text(p,"#file-confirm"),"确认补拣 65 袋");
    await p.click("#open-import");
    await p.click("#third-order button");
    await p.click(".ri-close");
    await saved(p);
    await reopen(p);
    await show();
    await p.selectOption("#roster-status","作业暂停");
    const [held]=await rows(p,"#roster-export");
    assert.deepEqual([held.订单号,held.待核版本,held.新交期,held.待退回,held.待补拣,held.本版已退],["DEMO-065","V3","","","","20"]);
    assert.doesNotMatch(await text(p,"#roster-list"),/待补.*65/);
    assert.deepEqual((await rows(p,"#roster-ledger")).map(r=>r.凭证号).sort(),first.map(r=>r.凭证号).sort());
    await close();
    await p.click("#check-draft");
    await p.click(".ri-apply");
    await saved(p);
    await step(p,"确认补拣 50 袋");
    await reopen(p);
    await show();
    assert.match(await text(p,"#roster-info"),/1 单待交接 · 显示 5 \/ 6 行/);
    await p.selectOption("#roster-status","已完成");
    const [done]=await rows(p,"#roster-export");
    assert.deepEqual([done.订单号,done.生效版本,done.本版已补,done.待补拣],["DEMO-065","V3","50","0"]);
    const final=await rows(p,"#roster-ledger");
    assert.equal(final.length,3);
    assert.equal(new Set(final.map(r=>r.凭证号)).size,3);
  });
}

test("all-order export checks the saved revision even before the next focus event",async t=>{
  const token=randomBytes(32).toString("hex");
  const p=await open(t,{token});
  await step(p,"确认退库 20 袋");
  await p.click("#try-multi");
  await saved(p);
  const b=await open(t,{token,width:375});
  await p.bringToFront();
  await p.click("#open-roster");
  await p.locator("#roster-list button").first().waitFor();
  const files=[];
  p.on("download",d=>files.push(d.suggestedFilename()));
  await b.evaluate(()=>document.querySelector("#file-confirm").click());
  await saved(b);
  // The foreground client has not yet received a focus or timer notification.
  await p.click("#roster-export");
  await p.waitForSelector("#save-retry");
  assert.deepEqual(files,[]);
  await p.click("#save-retry");
  await ready(p);
  await p.click("#open-roster");
  await p.locator("#roster-list button").first().waitFor();
  const latest=(await rows(p,"#roster-export")).find(r=>r.订单号==="DEMO-交接-018" && r.行号==="10");
  assert.deepEqual([latest.待退回,latest.待补拣,latest.新单位],["0","12","箱"]);
});

test("all-order review catches a missing source in a different order with no writes",async t=>{
  const p=await open(t,{width:375});
  await p.click("#open-import");
  const csv=await download(p,'.ri-slot:nth-child(3) a.ri-template');
  const slot=p.locator(".ri-slot").nth(2);
  await slot.locator("input").setInputFiles({name:"另一张单的实拣.csv",mimeType:"text/csv",buffer:Buffer.from(csv)});
  await slot.locator(".ri-file-status").filter({hasText:"本地文件"}).waitFor();
  await saved(p);
  await p.click(".ri-apply");
  await saved(p);
  await step(p,"确认退库 20 袋");
  await p.click("#try-multi");
  await saved(p);
  const previous=await snapshot(p);
  const path="**/api/workspaces/rice/files/*";
  await p.route(path,r=>r.fulfill({status:404,json:{error:"模拟原件缺失"}}));
  await p.click("#open-roster");
  await p.locator("#roster-list h3").filter({hasText:"作业暂停"}).waitFor();
  const all=await rows(p,"#roster-export");
  const a=all.find(r=>r.订单号==="DEMO-065");
  assert.deepEqual([a.交接状态,a.待办事项,a.待退回,a.待补拣,a.本版已退],["作业暂停","核对原件","","","20"]);
  assert.match(a.需复核原因,/原件读取失败/);
  assert.equal(all.find(r=>r.订单号==="DEMO-交接-018"&&r.行号==="10").待退回,"6");
  await p.unroute(path);
  await p.click("#roster-refresh");
  await p.locator("#roster-list button").filter({hasText:"待补 65 袋"}).waitFor();
  const again=(await rows(p,"#roster-export")).find(r=>r.订单号==="DEMO-065");
  assert.deepEqual([again.交接状态,again.待退回,again.待补拣],["待处置","0","65"]);
  assert.equal(again.历次确认凭证,a.历次确认凭证);
  assert.deepEqual(await snapshot(p),previous);
});

test("two held orders stay separate when one has a missing V3 pick file",async t=>{
  const p=await open(t,{width:375});
  await step(p,"确认退库 20 袋");
  await p.click("#open-import");
  await p.click("#third-order button");
  await p.click(".ri-sample:has-text('仅改交期')");
  await p.click(".ri-apply");
  await saved(p);
  await p.click("#open-import");
  const header=["订单号","行号","商品编码","品名","规格","单位","数量","交期","版本"];
  const values=["DEMO-日期","10","RICE-A","A 大米","25 kg/袋","袋"];
  const picks=[["订单号","行号","商品编码","品名","规格","单位","备货单号","已拣数量","版本"],
    [...values,"D-21",65,"V2"]];
  async function upload(i,data,name) {
    const slot=p.locator(".ri-slot").nth(i);
    await slot.locator("input").setInputFiles({name,mimeType:"text/csv",buffer:Buffer.from(Papa.unparse(data))});
    await slot.locator(".ri-file-status").filter({hasText:"本地文件"}).waitFor();
    await saved(p);
  }
  await upload(0,[header,[...values,65,"2026-12-17","V2"]],"日期原单.csv");
  await upload(1,[header,[...values,12,"2026-12-22","V3"]],"日期减量.csv");
  await upload(2,picks,"日期实拣.csv");
  await p.click(".ri-close");
  await saved(p);
  const drafts=(await snapshot(p)).state.heldDrafts;
  assert.deepEqual(drafts.map(x=>x.order).sort(),["DEMO-065","DEMO-日期"]);
  await p.click("#try-school");
  await saved(p);
  await reopen(p);
  await p.click("#check-draft");
  await p.click(".ri-apply");
  await saved(p);
  await step(p,"确认补拣 50 袋");
  assert.deepEqual((await snapshot(p)).state.heldDrafts.map(x=>x.order),["DEMO-日期"]);
  const missing="**/api/workspaces/rice/files/"+drafts.find(x=>x.order==="DEMO-日期").draft.slots.prep.ref.id;
  await p.route(missing,r=>r.fulfill({status:404,json:{error:"模拟草稿备货凭证缺失"}}));
  await p.click("#open-import");
  await p.locator("#rice-orders button").filter({hasText:"DEMO-日期"}).click();
  await p.locator("#newer-draft").waitFor({state:"visible"});
  assert.ok(await p.isDisabled("#file-confirm"));
  await p.click("#check-draft");
  assert.ok(await p.isDisabled(".ri-apply"));
  assert.match(await text(p,".ri-status"),/读取失败/);
  await p.unroute(missing);
  await upload(2,[picks[0],[...values,"D-21",20,"V2"]],"错发实拣.csv");
  assert.ok(await p.isDisabled(".ri-apply"));
  assert.match(await text(p,".ri-status"),/记录在待发区 65 袋/);
  await upload(2,picks,"补发实拣.csv");
  assert.ok(await p.isEnabled(".ri-apply"),await text(p,".ri-status"));
  await p.click(".ri-apply");
  await saved(p);
  await step(p,"确认退库 53 袋");
  await reopen(p);
  const final=(await snapshot(p)).state;
  assert.deepEqual(final.heldDrafts,[]);
  assert.deepEqual(final.handover.receipts.map(x=>[x.order,x.version,x.quantity]),[["DEMO-日期","V3",53]]);
  assert.deepEqual(final.otherOrders[0].receipts.map(x=>[x.order,x.quantity]),[["DEMO-065",20],["DEMO-065",50]]);
});

test("withdrawing a draft requires an explicit decision and keeps the prior receipt",async t=>{
  const p=await open(t,{width:375});
  await step(p,"确认退库 20 袋");
  const [old]=await rows(p);
  const prior=await snapshot(p);
  await p.click("#open-import");
  await p.click("#third-order button");
  await saved(p);
  const held=await snapshot(p);
  // Simulate an older client trying to save a screen change with a fresh revision.
  const status=await p.evaluate(async ({base,state})=>(await fetch("/api/workspaces/rice/snapshot",{
    method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+localStorage.getItem("yl-kitchen-records:workspace-access-v1")},
    body:JSON.stringify({base,state,operation:crypto.randomUUID(),label:"旧页面换单"})})).status,
    {base:held.revision,state:prior.state});
  assert.equal(status,409);
  assert.deepEqual(await snapshot(p),held);
  await p.click(".ri-sample:has-text('仅改交期')");
  await p.click("#ri-recover button");
  assert.match(await text(p,"#ri-recover"),/撤下 V3/);
  const messages=[];
  for(const accept of [false,true]) {
    p.once("dialog",async d=>{messages.push(d.message()); if(accept) await d.accept(); else await d.dismiss();});
    await p.click("#ri-recover button");
    if(!accept) assert.equal((await rows(p,".ri-handover"))[0].新版本,"V3");
  }
  assert.equal(messages.length,2);
  assert.ok(messages.every(m=>/DEMO-065.*V3.*V2/.test(m)));
  await p.locator("#ri-recover").waitFor({state:"hidden"});
  await p.click(".ri-close");
  await saved(p);
  await reopen(p);
  assert.deepEqual((await rows(p))[0],old);
  await step(p,"确认补拣 65 袋");
  assert.equal((await ledger(p)).length,2);
});

for (const standalone of [false,true]) {
  test("same-browser tab cannot act on a return completed elsewhere · "+(standalone?"file":"HTTP"),async t=>{
    const href=standalone?new URL(process.env.RICE_OFFLINE || "../dist/rice.html?case=school-change",import.meta.url).href:url;
    const a=await open(t,{href});
    const b=await a.context().newPage();
    b.setDefaultTimeout(8000);
    await b.goto(href);
    await ready(b);
    await step(a,"确认退库 20 袋");
    await b.bringToFront();
    await b.waitForSelector("#save-retry");
    assert.match(await text(b,"#save-reason"),/过期/);
    await b.click("#save-retry");
    await ready(b);
    assert.equal(await text(b,"#file-confirm"),"确认补拣 65 袋");
    assert.equal((await ledger(b)).length,1);
  });
}

for (const standalone of [false, true]) {
  test("resume at the live action after viewing the pallet and history on a phone · " + (standalone?"file":"HTTP"), async t => {
    const href = standalone ? new URL(process.env.RICE_OFFLINE || "../dist/rice.html?case=school-change",import.meta.url).href : url;
    const p = await open(t,{width:375,href});
    const bay = zone => "#rice-world .plan-view [data-zone=" + zone + "]";
    assert.equal(await text(p,bay("hold")+" b"),"20 袋");
    assert.equal(await text(p,bay("dock")+" b"),"0 袋");
    await step(p,"确认退库 20 袋");
    assert.ok(await p.isHidden(bay("hold")));
    assert.equal(await text(p,bay("new")+" b"),"65 袋");
    await p.tap("#file-order .mobile-order-link");
    await p.tap(bay("new"));
    assert.match(await text(p,"#file-evidence"),/新版订单.*第2行/s);
    assert.ok(await p.locator("#file-evidence").evaluate(el=>{
      const box=el.getBoundingClientRect();
      return box.top>=0 && box.bottom<=innerHeight;
    }));
    await p.tap("#steps button:first-child");
    assert.match(await text(p,"#replay-status"),/实际待补 65 袋/);
    await reopen(p);
    assert.equal(new URL(p.url()).hash,"");
    assert.equal(await text(p,"#file-confirm"),"确认补拣 65 袋");
    assert.ok(await p.locator("#file-confirm").evaluate(el=>{
      const box=el.getBoundingClientRect();
      return scrollY===0 && box.top>=0 && box.bottom<=innerHeight &&
        el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    }));
    assert.deepEqual((await ledger(p)).map(r=>r.动作+r.本次移动量),["退库20"]);
  });
}

test("short screens keep partial returns and date checks on the first screen after switching orders", async t => {
  const p=await open(t,{width:375});
  await p.tap("#try-multi");
  await p.locator("#queue-lines").waitFor();
  await saved(p);
  await p.tap("#open-count");
  await p.fill("#count-qty","2");
  await p.tap("#count-commit");
  await p.locator("#save-guard").waitFor({state:"hidden"});
  await saved(p);
  await reopen(p);
  async function onScreen(buttons) {
    for (const [width,height] of [[320,568],[360,640],[390,695],[768,768],[900,600],[1024,600]]) {
      await p.setViewportSize({width,height});
      const clipped=await p.evaluate(async selectors=>{
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        return selectors.filter(selector=>{
          const node=document.querySelector(selector);
          const b=node.getBoundingClientRect();
          return scrollY!==0 || document.documentElement.scrollWidth>innerWidth || b.top<0 ||
            b.bottom>innerHeight || !b.height || !b.width || b.left<0 || b.right>innerWidth ||
            [.1,.5,.9].some(a=>!node.contains(document.elementFromPoint(b.left+a*b.width,b.top+b.height/2)));
        });
      },buttons);
      assert.deepEqual(clipped,[],width+"×"+height+" "+clipped.join(", "));
    }
  }
  assert.equal(await text(p,"#file-confirm"),"确认退库 4 袋");
  await onScreen(["#file-confirm","#open-count",".original .goods-number",".replacement .goods-number"]);
  await p.selectOption("#file-line","1");
  assert.equal(await text(p,"#file-confirm"),"确认新交期");
  await onScreen(["#file-confirm",".original .goods-note",".replacement .goods-note"]);
  await step(p,"确认新交期");
  assert.deepEqual((await ledger(p)).map(r=>r.动作+r.本次移动量),["退库2","核交期"]);
});
