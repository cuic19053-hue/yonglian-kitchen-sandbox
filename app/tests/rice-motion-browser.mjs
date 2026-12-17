// Uses only fresh Chrome contexts with isolated simulator workspaces.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { buffer } from "node:stream/consumers";
import { chromium } from "playwright-core";
import Papa from "papaparse";

const base = new URL(process.env.TEST_URL || "http://127.0.0.1:4186/");
assert.ok(["localhost","127.0.0.1"].includes(base.hostname));
const save = "**/api/workspaces/rice/snapshot";
let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args:["--disable-background-networking","--use-angle=swiftshader","--enable-unsafe-swiftshader"]
  });
});
after(() => browser?.close());

async function ready(p) {
  await p.waitForFunction(() => !document.querySelector("dialog[aria-label='读取工作记录']")?.open &&
    /已恢复|数据库已连接|离线演示/.test(document.querySelector(".workspace-note")?.textContent));
}

async function open(t, width, height, { example="school-change", file=false, reduced=false }={}) {
  const url = file ? new URL(process.env.RICE_OFFLINE || "../dist/rice.html", import.meta.url) : new URL("rice.html",base);
  url.searchParams.set("case",example);
  const context = await browser.newContext({viewport:{width,height},isMobile:width<600,hasTouch:width<600,
    reducedMotion:reduced?"reduce":"no-preference",offline:file});
  const p = await context.newPage();
  const errors = [];
  p.on("pageerror", error => errors.push(error.message));
  p.on("request", r => { if (/^https?:/.test(r.url()) && (file || new URL(r.url()).origin !== base.origin)) errors.push(r.url()); });
  t.after(async () => { await context.close(); assert.deepEqual(errors,[]); });
  await p.addInitScript(()=>{
    window.movements = [];
    window.bay = [];
    document.addEventListener("animationstart", event => {
      if (event.animationName !== "ticket-move") return;
      const lane = event.target.closest(".movement-slip");
      window.movements.push([lane.dataset.transfer, lane.querySelector(".transfer-label").textContent,
        getComputedStyle(event.target).animationDirection]);
    });
    new MutationObserver(entries => {
      for(const e of entries) if(e.target.id==="rice-world" && e.target.dataset.transfer) window.bay.push(e.target.dataset.transfer);
    }).observe(document,{subtree:true,attributes:true,attributeFilter:["data-transfer"]});
  });
  p.setDefaultTimeout(20000);
  await p.goto(url.href);
  await ready(p);
  return p;
}

async function screen(p, items) {
  const missed = await p.evaluate(selectors => selectors.filter(s=>{
    const item=document.querySelector(s);
    const {x,y,width,height,right,bottom}=item.getBoundingClientRect();
    return scrollY!==0 || !width || !height || x<0 || y<0 || right>innerWidth || bottom>innerHeight ||
      [.1,.5,.9].some(part=>!item.contains(document.elementFromPoint(x+width*part,y+height*.5)));
  }),items);
  assert.deepEqual(missed,[]);
}
async function exported(p) {
  await p.click("#open-shift");
  const [download]=await Promise.all([p.waitForEvent("download"),p.click("#export-receipts")]);
  const csv = Papa.parse((await buffer(await download.createReadStream())).toString("utf8"),{header:true,skipEmptyLines:true});
  assert.deepEqual(csv.errors,[]);
  await p.keyboard.press("Escape");
  return csv.data;
}
const primary = p => p.innerText("#file-confirm");
const seen = p => p.evaluate(()=>[window.movements,window.bay]);
const saved = p => p.locator("#save-guard").waitFor({state:"hidden"});
const controls = [".original .goods-kind",".replacement .goods-kind",".original .goods-number",
  ".replacement .goods-number","#file-route strong","#file-confirm","#open-count"];

test("desktop defers both arrows until acknowledgement and never animates history or restore",async t=>{
  const p=await open(t,1366,768);
  await screen(p,[...controls,"#file-evidence"]);
  assert.equal(await p.locator("#rice-world canvas").count(),1);
  assert.match(await p.innerText(".original"),/25 kg\/袋/);
  assert.match(await p.innerText(".replacement"),/V2 生效/);
  assert.deepEqual(await seen(p),[[],[]]);
  let release;
  const gate = new Promise(resolve => { release=resolve; });
  await p.route(save, async route => { await gate; await route.continue(); }, {times:1});
  await p.click("#file-confirm");
  try {
    await p.locator("#save-guard").waitFor();
    assert.equal(await primary(p),"确认退库 20 袋");
    assert.deepEqual(await seen(p),[[],[]]);
    assert.equal(await p.locator(".movement-slip").count(),0);
  } finally { release(); }
  await saved(p);
  await p.waitForFunction(()=>window.movements.length>0);
  assert.deepEqual(await seen(p),[[["return","退库已登记 · 20 袋","reverse"]],["return"]]);
  assert.equal(await primary(p),"确认补拣 65 袋");
  await p.click("#steps button:first-child");
  await p.locator("#replay-status").waitFor();
  assert.match(await p.innerText("#replay-status"),/实际待补 65 袋/);
  assert.equal(await p.locator(".movement-slip, #rice-world[data-transfer]").count(),0);
  assert.equal(await p.getAttribute("[data-proof=old]","aria-pressed"),"true");
  assert.match(await p.innerText("#file-evidence"),/原版订单.*原单-V1/s);
  assert.ok(await p.isDisabled("[data-proof=dock]"));
  assert.ok(await p.isDisabled("[data-proof=new]"));
  await p.click("[data-proof=receipts]");
  assert.match(await p.innerText("#file-evidence"),/按实际进度显示.*退库 · 20 袋/s);
  await p.click("#steps button:nth-child(2)");
  assert.equal(await p.getAttribute("[data-proof=dock]","aria-pressed"),"true");
  assert.ok(await p.isDisabled("[data-proof=new]"));
  assert.match(await p.innerText("#file-evidence"),/DEMO-P01.*DEMO-P02/s);
  await p.click("#return-live");
  assert.equal(await primary(p),"确认补拣 65 袋");
  assert.deepEqual(await seen(p),[[["return","退库已登记 · 20 袋","reverse"]],["return"]]);
  await p.reload();
  await ready(p);
  assert.equal(await primary(p),"确认补拣 65 袋");
  assert.deepEqual(await seen(p),[[],[]]);
  await p.click("#file-confirm");
  await saved(p);
  await p.waitForFunction(()=>window.movements.length>0);
  assert.deepEqual(await seen(p),[[["pick","补拣已登记 · 65 袋","normal"]],["pick"]]);
  await p.emulateMedia({reducedMotion:"reduce"});
  await p.locator(".movement-slip,#rice-world[data-transfer]").first().waitFor({state:"hidden"});
  await p.reload();
  await ready(p);
  await p.click("[data-proof=receipts]");
  assert.equal(await p.locator("#file-evidence article").count(),2);
  assert.ok(await p.locator("#file-evidence").evaluate(el=>el.scrollHeight<=el.clientHeight+1));
  const receipts=await p.innerText("#file-evidence");
  const csv = await exported(p);
  assert.deepEqual(csv.map(r=>r.动作+r.本次移动量),["退库20","补拣65"]);
  for (const r of csv) assert.ok(receipts.includes(r.凭证号));
  assert.deepEqual(await seen(p),[[],[]]);
  assert.equal(await p.isHidden("#file-confirm"), true);
});

test("mobile 503 and retry preserve one receipt and do not replay the move",async t=>{
  const p=await open(t,390,844);
  await screen(p,[...controls,"#file-evidence"]);
  let id;
  await p.route(save,async route=>{
    id=route.request().postDataJSON().state.handover.receipts.at(-1).id;
    await route.fulfill({status:503,json:{error:"模拟保存中断"}});
  },{times:1});
  await p.tap("#file-confirm");
  await p.locator("#save-retry").waitFor();
  assert.equal(await primary(p),"确认退库 20 袋");
  assert.deepEqual(await seen(p),[[],[]]);
  await p.tap("#save-retry"); await ready(p);
  assert.equal(await primary(p),"确认补拣 65 袋");
  assert.deepEqual(await seen(p),[[],[]]);
  assert.deepEqual((await exported(p)).map(r=>r.凭证号),[id]);
});


test("touch batch increments, held tap, date acknowledgement after switching lines and proof isolation", async t=>{
  const p=await open(t,360,640,{example:"multi-line"});
  await screen(p,controls);
  await p.tap("#open-count");
  await p.fill("#count-qty","2"); await p.tap("#count-commit"); await saved(p);
  await p.waitForFunction(()=>window.movements.length===1);
  assert.equal(await primary(p),"确认退库 4 袋");
  assert.deepEqual((await seen(p))[0],[["return","退库已登记 · 2 袋","reverse"]]);
  await p.tap("#open-count");
  await p.fill("#count-qty","2");
  assert.equal(await p.isDisabled("#count-commit"),true);
  await p.tap("#count-close");
  await p.tap("#steps button:first-child");
  await p.tap("#return-live");
  assert.equal(await primary(p),"确认退库 4 袋");
  const client = await p.context().newCDPSession(p);
  const point=async()=>{
    await p.locator("#file-confirm").scrollIntoViewIfNeeded();
    const box=await p.locator("#file-confirm").boundingBox();
    return {x:box.x+box.width/2, y:box.y+box.height/2};
  };
  const press=await point();
  await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[press]});
  await p.waitForTimeout(850);
  await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await saved(p);
  assert.ok(["确认退库 4 袋","确认补拣 12 箱"].includes(await primary(p)));
  if((await primary(p))==="确认退库 4 袋") {
    await p.tap("#file-confirm"); await saved(p);
  }
  assert.equal(await primary(p),"确认补拣 12 箱");
  const two=await exported(p);
  assert.deepEqual(two.map(r=>[r.动作,r.本次移动量,r.单位]),[["退库","2","袋"],["退库","4","袋"]]);
  await p.tap("#file-next");
  assert.equal(await primary(p),"确认新交期");
  assert.ok(await p.isHidden("#open-count"));
  const beforeDate = await seen(p);
  await p.tap("#file-confirm"); await saved(p);
  assert.equal(await p.innerText("#file-tag"),"交期已复核");
  assert.deepEqual(await seen(p),beforeDate);
  await p.tap('[data-queue-status="需复核"]');
  assert.equal(await p.locator("#file-versions .version").count(),0);
  assert.equal(await p.isHidden("#file-confirm"),true);
  assert.match(await p.innerText("#review-sources"),/P-50[\s\S]*2 包[\s\S]*3 包/);
  await p.tap('[data-queue-status="待处置"]');
  await p.tap("[data-proof=receipts]");
  assert.equal(await p.locator("#file-evidence article").count(),2);
  await p.tap("#file-confirm"); await saved(p);
  const all = await exported(p);
  assert.deepEqual(all.map(r=>[r.动作,r.本次移动量,r.单位]),[
    ["退库","2","袋"],["退库","4","袋"],["核交期","","桶"],["补拣","12","箱"]
  ]);
});

test("two rapid taps at the same point stop after one return",async t=>{
  const p=await open(t,390,844);
  const {x,y,width,height}=await p.locator("#file-confirm").boundingBox();
  for(let i=0;i<2;i++) await p.touchscreen.tap(x+width/2,y+height/2);
  await saved(p);
  assert.equal(await primary(p),"确认补拣 65 袋");
  assert.deepEqual((await exported(p)).map(r=>r.动作),["退库"]);
});

test("offline reduced motion, keyboard, empty source and corrected quantities",async t=>{
  const p=await open(t,390,844,{file:true,reduced:true});
  await p.fill("#school-staged","0");
  await p.tap("#school-staging button");
  assert.equal(await primary(p),"确认补拣 65 袋");
  assert.match(await p.innerText("#file-evidence"),/没有关联|0 袋/);
  await p.fill("#school-staged","8");
  await p.tap("#school-staging button");
  assert.equal(await primary(p),"确认退库 8 袋");
  await p.locator("#file-confirm").focus();
  await p.keyboard.down("Enter"); await saved(p);
  await p.keyboard.down("Enter"); await p.keyboard.up("Enter");
  assert.equal(await primary(p),"确认补拣 65 袋");
  await p.reload(); await ready(p);
  assert.equal(await primary(p),"确认补拣 65 袋");
  await p.tap("#file-confirm"); await saved(p);
  await p.tap("#steps button:first-child");
  assert.match(await p.innerText("#replay-status"),/本行已完成/);
  await p.tap("#return-live");
  assert.deepEqual(await seen(p),[[],[]]);
  assert.deepEqual((await exported(p)).map(r=>r.动作+r.本次移动量),["退库8","补拣65"]);
  await p.keyboard.press("Alt+J");
  const sheet=p.locator("yl-handoff dialog");
  await sheet.waitFor();
  assert.match(await sheet.innerText(),/退库|凭证/);
});


test("narrow phone, long file data and a different version chain keep units and proof entries readable", async t=>{
  const p=await open(t,320,640);
  const header = ["订单号","行号","商品编码","品名","规格","单位","数量","交期","版本"];
  const prep = ["订单号","行号","备货单号","商品编码","品名","规格","单位","已拣数量"];
  const key = ["DEMO-"+ "L".repeat(58),"01234567890123456789"];
  const a=["A"+"0123456789".repeat(6),"测试面粉<em>原样文字</em>", "每袋 5 kg，独立包装".repeat(5),"袋"];
  const b=["B"+"1234".repeat(16),"合成小包装粮油组合箱".repeat(6),"1 kg × 5","箱"];
  const sources = [
    ["变更前订单",[header,[...key,...a,36,"2026-12-21","V8"]]],
    ["变更后订单",[header,[...key,...b,27,"2026-12-22","V9"]]],
    ["备货记录",[prep,[...key,"SIM-36",...a,3.5]]]
  ];
  await p.tap("#open-import");
  for (const [label,data] of sources) {
    const input=p.getByLabel(label,{exact:true});
    await input.setInputFiles({name:label+"L".repeat(55)+".csv",mimeType:"text/csv",buffer:Buffer.from(Papa.unparse(data))});
    await p.locator(".ri-slot").filter({has:input}).locator(".ri-file-status").filter({hasText:"本地文件"}).waitFor();
  }
  await p.tap(".ri-apply");
  const fits=async()=>{
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      [...document.querySelectorAll("#file-versions .version,.goods-info,#file-evidence,#file-confirm")]
        .every(el=>el.scrollWidth<=el.clientWidth+1)));
  };
  await fits();
  assert.equal(await p.locator(".goods-name em").count(),0);
  assert.equal(await p.innerText(".original .goods-name"),a[1]);
  assert.equal(await p.innerText(".replacement .version-stamp"),"V9 生效");
  assert.equal(await primary(p),"确认退库 3.5 袋");
  await p.tap("#file-confirm"); await saved(p);
  assert.equal(await primary(p),"确认补拣 27 箱");
  await p.tap("[data-proof=receipts]"); await fits();
  await p.tap("#file-confirm"); await saved(p);
  await fits();
  const rows=await exported(p);
  assert.deepEqual(rows.map(r=>[r.生效版本,r.商品编码,r.单位,r.本次移动量]),[["V9",a[0],"袋","3.5"],["V9",b[0],"箱","27"]]);
});

test("editing the sample cannot record the old count through proofs, replay or a later draft", async t=>{
  const p=await open(t,390,844);
  const locked=async()=>{
    assert.equal(await p.innerText("#file-tag"),"待重算");
    assert.ok(await p.isHidden("#file-confirm"));
    assert.ok(await p.isDisabled("#file-confirm"));
    assert.ok(await p.isHidden("#open-count"));
    assert.ok(await p.isDisabled("#open-count"));
    assert.equal(await p.getAttribute("#rice-world","data-action-zone"),"");
    assert.match(await p.innerText("#mode-indicator"),/待重算/);
    assert.deepEqual(await seen(p),[[],[]]);
  };
  await p.fill("#school-staged","8");
  await locked();
  await p.tap("[data-proof=old]");
  await p.tap("[data-proof=new]");
  await p.tap("#steps button:first-child");
  await p.tap("#return-live");
  await locked();
  assert.equal(await p.inputValue("#school-staged"),"8");
  await p.tap("#reset-staging");
  assert.equal(await primary(p),"确认退库 20 袋");
  assert.equal(await p.inputValue("#school-staged"),"20");
  for (const invalid of ["","-1","2.5","66"]) {
    await p.fill("#school-staged",invalid);
    await p.tap("#apply-staging");
    await locked();
    assert.ok(await p.locator("#school-staged").evaluate(el=>!el.validity.valid));
  }
  await p.fill("#school-staged","8");
  assert.match(await p.innerText("#apply-staging"),/按 8 袋重算/);
  await p.tap("#apply-staging");
  assert.equal(await primary(p),"确认退库 8 袋");
  assert.deepEqual(await seen(p),[[],[]]);
  await p.locator(".workspace-note").filter({hasText:"已保存"}).waitFor();
  await p.reload(); await ready(p);
  assert.equal(await primary(p),"确认退库 8 袋");
  await p.tap("#file-confirm"); await saved(p);
  assert.equal(await primary(p),"确认补拣 65 袋");
  await p.tap("#open-import");
  await p.tap("#third-order button");
  await p.tap(".ri-close");
  await p.locator("#newer-draft").waitFor();
  assert.ok(await p.isHidden("#file-confirm"));
  assert.ok(await p.isHidden("#school-staging"));
  assert.match(await p.innerText("#pick-label"),/暂停前待补/);
  assert.match(await p.innerText("#mode-indicator"),/已暂停/);
  assert.equal(await p.locator(".movement-slip,#rice-world[data-transfer]").count(),0);
  await p.tap("#check-draft"); await p.tap(".ri-apply");
  assert.equal(await primary(p),"确认补拣 50 袋");
  await p.tap("[data-proof=receipts]");
  assert.match(await p.innerText("#file-evidence"),/前版 · V2 · 退库 · 8 袋/);
  assert.deepEqual((await exported(p)).map(r=>r.动作+r.本次移动量),["退库8"]);
});
