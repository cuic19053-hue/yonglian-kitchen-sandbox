import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {buffer} from 'node:stream/consumers';
import {fileURLToPath} from 'node:url';
import {writeFile} from 'node:fs/promises';
const base=new URL(process.env.TEST_URL);
assert.equal(base.hostname,'127.0.0.1');
const planner=new URL('../../交期预演/index.html',import.meta.url).href;
const rice=new URL('rice.html?case=school-change',base).href;
const offline=new URL('../../rice.html?case=school-change',import.meta.url).href;
const proof=name=>fileURLToPath(new URL('../../交期预演/二轮验收/'+name,import.meta.url));
let browser;
before(async()=>{
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--disable-background-networking','--disable-sync','--disable-webgl']});
  console.log('Chrome '+browser.version());
});
after(()=>browser?.close());
async function open(t,width,url,reduced=false) {
  const mobile=width<500,local=url.startsWith('file:');
  const ctx=await browser.newContext({offline:local,viewport:{width,height:mobile?(width===320?568:844):768},
    hasTouch:mobile,isMobile:mobile,reducedMotion:reduced?'reduce':'no-preference'});
  const errors=[];
  ctx.on('request',r=>{if(/^https?:/.test(r.url())&&(local||new URL(r.url()).origin!==base.origin))errors.push('非本机请求')});
  ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message.slice(0,120))));
  t.after(async()=>{await ctx.close();assert.deepEqual(errors,[])});
  const p=await ctx.newPage();
  p.setDefaultTimeout(9500);
  await p.goto(url);
  const dialog=p.locator('#restart-plan');
  const f=id=>dialog.locator('#'+id);
  const press=el=>mobile?el.tap():el.click();
  const shot=async name=>{
    await p.waitForTimeout(510);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    if(await dialog.isVisible()) assert.equal(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth),0);
    await p.screenshot({path:proof('改后-'+width+'-'+name+'.png'),timeout:30000});
  };
  const summary=()=>f('summary').innerText();
  const ticket=async()=>{
    assert.ok(await f('issue').isDisabled());
    await f('agree').check();await press(f('issue'));
    await f('text').waitFor();
    const [download]=await Promise.all([p.waitForEvent('download'),press(f('download'))]);
    const txt=(await buffer(await download.createReadStream())).toString('utf8').replace(/^\uFEFF/,'');
    assert.equal(txt,await f('text').textContent());
    assert.match(txt,/已退 20\/20，已补 25\/65 袋　余退 0 袋 .*余补 40 袋/);
    assert.doesNotMatch(txt,/DEMO-065  退库/);
    return txt;
  };
  return {ctx,p,dialog,f,press,shot,summary,ticket};
}
async function ready(p){
  await p.waitForFunction(()=>!document.querySelector("dialog[aria-label='读取工作记录']")?.open &&
    /已保存|已恢复|数据库已连接|离线演示/.test(document.querySelector('.workspace-note')?.textContent));
}
const action=(p,n)=>p.locator('#file-confirm').filter({hasText:n}).waitFor();
async function partial(p){
  await ready(p);await action(p,'退库 20');
  await p.click('#file-confirm');await action(p,'补拣 65');
  await p.click('#open-count');await p.fill('#count-qty','25');await p.click('#count-commit');
  await action(p,'补拣 40');await p.locator('#save-guard').waitFor({state:'hidden'});
  await p.reload();await ready(p);await action(p,'补拣 40');
}
async function enter(p){
  await p.click('#open-shift');await p.click('#open-restart');
  await p.waitForFunction(()=>document.querySelector('#restart-plan')?.open||document.querySelector('#restart-error')?.textContent);
  assert.equal(await p.innerText('#restart-error'),'');
}
for(const w of [1366,390]){
  test('断网预演 '+w+' · 复算、改错、快照、复位与导出',async t=>{
    const {p,dialog,f,press,shot,summary,ticket}=await open(t,w,planner+'#resume');
    assert.match(await summary(),/1\/2 → 2\/2/);
    assert.match(await summary(),/最迟验收 08:29/);
    assert.match(await summary(),/RICE-A 25 kg\/袋/);
    assert.match(await f('impact').innerText(),/最晚复工 08:06/);
    assert.equal(await f('stockline').locator('.short').count(),0);
    await shot('重排');
    if(w===1366) {
      await f('calc').evaluate(b=>{
        b.click();
        window.r2frames=b.getRootNode().getAnimations().map(a=>{a.pause();return a});
      });
      const n=await p.evaluate(()=>window.r2frames.length);assert.ok(n>=5);
      for(const ms of [0,180,510]){
        await p.evaluate(z=>window.r2frames.forEach(a=>a.currentTime=z),ms);
        await p.screenshot({path:proof('重排动效-'+ms+'ms.png'),timeout:30000});
      }
      await p.evaluate(()=>window.r2frames.forEach(a=>a.finish()));
    }
    const txt=await ticket();
    assert.match(txt,/最晚复工 08:06，最迟验收 08:29/);
    if(w===1366)await writeFile(proof('模拟交班回读.txt'),txt);
    await press(f('pause'));
    assert.ok(await f('draft').isHidden());assert.equal(await f('text').textContent(),'');
    assert.match(await summary(),/迟 1 分/);await shot('晚一分钟');
    await press(f('reset'));await press(f('loss'));
    assert.match(await summary(),/缺 1 袋 · DEMO-065 暂缓/);
    assert.match(await f('impact').innerText(),/URG-020 改为可排/);
    assert.match(await f('impact').innerText(),/优先级合计 1 → 3/);
    await shot('少一袋');
    if(w===390){await f('orders').evaluate(el=>el.scrollIntoView({block:'start'}));await shot('改派明细')}
    await press(f('save'));await p.reload();
    assert.match(await f('source').innerText(),/已恢复/);assert.equal(await f('net').inputValue(),'39');
    assert.ok(await f('issue').isDisabled());
    await press(f('reset'));await p.reload();
    assert.equal(await f('net').inputValue(),'40');
    if(!await f('progress').evaluate(el=>el.open))await press(f('progress').locator('summary'));
    await f('q0').fill('26');
    assert.equal(await f('net').inputValue(),'');assert.equal(await f('v0').inputValue(),'');
    assert.ok(await f('live').isHidden());await f('net').fill('39');
    await press(f('calc'));assert.match(await summary(),/余补分钟/);
    await f('v0').fill('6');await f('v0').press('Enter');assert.match(await f('orders').innerText(),/余补 39 袋/);
    await f('mode').selectOption('included');assert.equal(await f('net').inputValue(),'');
    await f('net').fill('59');await press(f('calc'));
    assert.match(await f('stockline').innerText(),/现货 59 ＋ 待验 0/);
    await f('r1').fill('5');await press(f('calc'));
    assert.match(await summary(),/RICE-B 20 kg\/袋/);
    await f('mode').selectOption('none');await f('net').fill('0');await press(f('calc'));
    assert.match(await summary(),/暂缓全部余单/);assert.equal(await f('timeline').locator('li').count(),0);
    await press(f('close'));await dialog.waitFor({state:'detached'});
    await press(p.locator('#resume'));assert.match(await summary(),/1\/2 → 2\/2/);
  });
  test('原作业单 '+w+' · 退20，补25，重载，交班后再补40',async t=>{
    const {p,f,shot,summary,ticket,press}=await open(t,w,w===390?offline:rice);
    await partial(p);await shot('仓库');
    await p.click('#steps button:first-child');
    await p.click('#open-shift');await p.click('#open-restart');
    await p.locator('#restart-error').filter({hasText:'回看'}).waitFor();
    await p.click('#shift-sheet header button');await p.click('#file-confirm');
    await action(p,'补拣 40');await p.click('#open-shift');await shot('交班入口');await p.click('#open-restart');
    assert.match(await summary(),/1\/2 → 2\/2/);
    assert.equal(await f('q0').inputValue(),'25');
    assert.ok(!await f('q0').isEditable());assert.ok(!await f('r0').isEditable());
    assert.equal(await f('net').inputValue(),'40');
    await shot('作业单接入');
    assert.match(await ticket(),/作业单 DEMO-065/);
    await press(f('close'));await p.click('#shift-sheet header button');
    await action(p,'补拣 40');await p.click('#file-confirm');
    await p.locator('#file-confirm').waitFor({state:'hidden'});await p.reload();await ready(p);
    assert.ok(await p.locator('#file-confirm').isHidden());
    await p.click('#open-shift');await p.click('#open-restart');
    await p.locator('#restart-error').filter({hasText:'没有待补'}).waitFor();
    await p.click('#shift-sheet header button');
    await p.click('#try-multi');await p.click('#open-shift');await p.click('#open-restart');
    await p.locator('#restart-error').filter({hasText:'逐行复核'}).waitFor();
    await shot('多行拦截');
  });
}
test('320 · 减少动效、重键防连按、全完成及长单号',async t=>{
  const {p,dialog,summary,f,shot}=await open(t,320,planner+'#resume',true);
  assert.equal(await f('summary').evaluate(e=>e.getRootNode().getAnimations().length),0);
  await f('pause').focus();await p.keyboard.down('Enter');await p.keyboard.down('Enter');await p.keyboard.up('Enter');
  assert.equal(await f('now').inputValue(),'08:07');
  await f('progress').locator('summary').click();
  for(const [id,s]of [['q0','65'],['r1','5'],['q1','20']])await f(id).fill(s);
  await f('mode').selectOption('included');await f('net').fill('0');await f('calc').click();
  assert.match(await summary(),/已收尾/);assert.ok(await f('timeline').getByText(/无剩余任务/).isVisible());
  await p.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
  await p.click('#paste');await p.fill('#raw','模拟条件变化后的超长订单编号十八位甲乙,V123456,ABC1234567,5,20,4,9,09:00,2');
  await p.click('#apply');assert.match(await p.innerText('#pasteError'),/18 字/);
  await p.fill('#raw','模拟条件变化后的超长订单编号十八位甲,V123456,ABC1234567,5,20,4,9,09:00,2');
  await p.click('#apply');await p.click('#resume');await shot('长订单减动效');
});
test('粘贴相同的两行仍属人工输入，不继承内置已办量和断点',async t=>{
  const {p,dialog,f}=await open(t,1366,planner+'#resume');
  await f('loss').click();await f('save').click();
  await f('close').click();await dialog.waitFor({state:'detached'});
  await p.click('#paste');await p.click('#example');await p.click('#apply');await p.click('#resume');
  assert.match(await f('source').innerText(),/人工录入/);
  assert.equal(await f('q0').inputValue(),'0');assert.equal(await f('r0').inputValue(),'0');
  assert.equal(await f('net').inputValue(),'65');
  await f('reset').click();await p.reload();assert.equal(await f('net').inputValue(),'39');
});
test('服务 · 另页进度变化拦旧草稿，V3 只接续余量',async t=>{
  const {ctx,p,f,shot,summary}=await open(t,390,rice);
  await partial(p);await enter(p);await f('agree').check();await f('issue').click();await f('text').waitFor();
  const other=await ctx.newPage();await other.goto(rice);await ready(other);await action(other,'补拣 40');
  await other.click('#open-import');await other.click('#third-order button');await other.click('.ri-apply');
  await action(other,'补拣 25');await other.locator('.workspace-note').filter({hasText:/已保存/}).waitFor();
  await other.close();
  await p.locator('#save-retry').waitFor();
  await p.locator('#restart-plan').waitFor({state:'detached'});
  assert.match(await p.innerText('#save-title'),/另一页面已更新/);
  await shot('旧版停交');
  await Promise.all([p.waitForEvent('load'),p.click('#save-retry')]);
  await ready(p);await action(p,'补拣 25');await enter(p);
  assert.match(await summary(),/余补分钟/);
  await f('v0').fill('4');await f('calc').click();
  assert.equal(await f('net').inputValue(),'40');
  assert.match(await f('source').innerText(),/沿用 25/);
  assert.match(await f('orders').innerText(),/余补 25 袋/);await shot('三版');
});
test('服务 · 下载前核版失败，旧文本撤下，重新核对可恢复',async t=>{
  const {p,f,ticket}=await open(t,1366,rice);
  await partial(p);await enter(p);
  await f('agree').check();await f('issue').click();await f('text').waitFor();
  const route='**/api/workspaces/rice/history**';
  await p.route(route,r=>r.fulfill({status:503,json:{error:'模拟离线'}}));
  await f('download').click();
  await f('summary').filter({hasText:'交班暂停'}).waitFor();
  assert.ok(await f('draft').isHidden());assert.equal(await f('text').textContent(),'');
  await p.unroute(route);await p.reload();await ready(p);await action(p,'补拣 40');await enter(p);
  await ticket();
});
test('切回学校单时等核版完成，12 箱不可作为 65 袋接续',async t=>{
  const {p,f}=await open(t,1366,rice);
  await ready(p);await action(p,'退库 20');await p.click('#file-confirm');await action(p,'补拣 65');
  await p.click('#try-multi');await action(p,'退库 6');await p.click('#file-confirm');
  await action(p,'补拣 12 箱');await p.click('#open-roster');
  const row=p.locator('#roster-list button').filter({hasText:'DEMO-065'});
  await row.waitFor();
  let release;
  const pending=new Promise(resolve=>{release=resolve});
  await p.route('**/api/workspaces/rice/history**',async route=>{await pending;await route.continue()},{times:1});
  try {
    await row.click();
    assert.match(await p.innerText('#roster-info'),/正在核对 DEMO-065/);
    assert.ok(await p.locator('#roster-list').evaluate(el=>el.inert));
    assert.ok(await p.locator('#roster').isVisible());
    assert.ok(await p.locator('#roster-export').isDisabled());
  } finally { release(); }
  await p.locator('#roster').waitFor({state:'hidden'});
  assert.match(await p.innerText('#file-confirm'),/补拣 65 袋/);
  await p.locator('.workspace-note').filter({hasText:/已保存/}).waitFor();
  await enter(p);
  assert.match(await f('orders').innerText(),/余退 0.*余补 65 袋/);
});
