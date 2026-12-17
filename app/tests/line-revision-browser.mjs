import { test, before, after } from "node:test";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { buffer } from "node:stream/consumers";
import Papa from "papaparse";

const base = process.env.TEST_OFFLINE ? new URL("../../",import.meta.url) : new URL(process.env.TEST_URL||"http://127.0.0.1:4186/");
assert.ok(base.protocol==="file:" || ["127.0.0.1","localhost"].includes(base.hostname));
let browser;
before(async()=>{
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
    args:["--disable-webgl","--disable-gpu","--disable-background-networking"]});
});
after(()=>browser?.close());

async function exportRows(p) {
  const [file]=await Promise.all([p.waitForEvent("download"),p.click('[data-action="exportRevision"]')]);
  assert.equal(file.suggestedFilename(),"模拟改单与供餐影响.csv");
  const data=Papa.parse((await buffer(await file.createReadStream())).toString("utf8"),{header:true,skipEmptyLines:true});
  assert.deepEqual(data.errors,[]);
  return data.data;
}
for(const width of [1366,375]) {
  test("meal change, restore and customer export at width "+width,async t=>{
    const p=await browser.newPage({viewport:{width,height:width<600?812:880},isMobile:width<600,hasTouch:width<600});
    p.setDefaultTimeout(15000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.on("request",r=>{if(r.url().startsWith("http")&&new URL(r.url()).origin!==base.origin)errors.push(r.url())});
    t.after(async()=>{await p.close();assert.deepEqual(errors,[])});
    await p.goto(new URL("rice.html?case=school-change",base).href);
    await p.locator('dialog[aria-label="读取工作记录"]').waitFor({state:"hidden"});
    await p.locator('nav a[href*="meal-change"]').click();
    const panel=p.locator("#ops-revision");
    const field=name=>p.locator('#ops-body [name="'+name+'"]');
    const saved=()=>p.locator("#line-workspace [data-workspace-status]").filter({hasText:/已保存到数据库|已保存离线记录/}).waitFor({state:"attached"});
    await panel.waitFor();
    assert.equal(await field("quantity").inputValue(),"620");
    assert.match(await panel.innerText(),/300 → 720 → 180/);
    assert.match(await panel.innerText(),/一校 迟供增加 20 份/);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      document.querySelector("#ops-body").scrollWidth<=document.querySelector("#ops-body").clientWidth+1));
    if(process.env.QA_DIR) await p.screenshot({path:process.env.QA_DIR+"/line-"+width+".png"});
    const rows=await exportRows(p);
    assert.equal(rows.length,17);
    assert.deepEqual(rows.filter(r=>r.类别==="排班").map(r=>[r.总份数,r.迟供份数]),[["1300","300"],["1340","720"],["1340","180"]]);
    assert.equal(rows.find(r=>r.类别==="食材"&&r.品名==="大米").新补采kg,"51.572");
    for(const r of rows.filter(r=>r.类别==="客户")) {
      const trips=[...r.车次明细.matchAll(/(\d+)份 (\d+):(\d+)/g)];
      assert.equal(trips.reduce((n,m)=>n+Number(m[1]),0),Number(r.本单份数));
      const affected=trips.filter(m=>Number(m[2])*60+Number(m[3])>690);
      assert.equal(affected.reduce((n,m)=>n+Number(m[1]),0),Number(r.迟供份数));
    }
    await field("quantity").fill("0");
    assert.match(await panel.innerText(),/检查/);
    assert.ok(await p.isHidden('[data-action="exportRevision"]'));
    await field("index").selectOption("1");
    assert.equal(await field("quantity").inputValue(),"420");
    await field("quantity").fill("389");
    await field("quantity").press("Tab");
    await field("vehicles").fill("2");
    const after=await exportRows(p);
    await saved();
    assert.equal(after[0].改单号,"YL-102");
    assert.equal(after[0].改后餐量,"389");
    await p.reload();
    await panel.waitFor();
    assert.equal(await field("quantity").inputValue(),"389");
    assert.equal(await field("vehicles").inputValue(),"2");
    assert.deepEqual(await exportRows(p),after);
    await p.click('#ops-body [data-action="order"]');
    await field("quantity").fill("41");
    await field("quantity").press("Tab");
    await saved();
    assert.match(await p.locator("#ops-quote").innerText(),/300 份 · 最迟 9 分钟/);
    await p.reload();
    await panel.waitFor();
    await p.click('#ops-body [data-action="order"]');
    assert.equal(await field("quantity").inputValue(),"41");
    await p.click('#ops-body [data-action="revision"]');
    assert.equal(await field("quantity").inputValue(),"389");
  });
}
