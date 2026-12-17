'use strict';
const $ = id => document.getElementById(id);
const {hm, labels} = Planner;
$('team-trial').onclick = () => {
  if(!current)return;
  const {jobs,t,s,a,h}=current.x;
  // Make the simplifying assumption explicit. No returned goods increase usable stock.
  const ready=t+jobs.reduce((n,j)=>n+j.u,0);
  const demand=jobs.map(j=>[j.pick,j.v,j.due-ready].join('/')).join(',');
  window.ylOpenTrial({stock:s,arrivals:Math.max(0,h-ready)+'/'+a,jobs:demand,staff:2},
    '假设先由一人依次退库，'+hm(ready)+' 为补拣第 0 分钟。按原行顺序，负截止代表已过期。暂不加权，按迟单数比较。');
};
const params = ['start','stock','add','eta'];
let current, selected='rec', input, source, lastSample='school';
// Equal numbers do not establish that a pasted batch is the demonstration.
let suppliedRows=false;
function node(tag, text='', cls='') {
  const el=document.createElement(tag);
  el.textContent=text;
  if(cls) el.className=cls;
  return el;
}
function clearResult(message) {
  current=null;
  $('team-trial').disabled=true;
  $('resume').disabled=true;
  $('result').hidden=true;
  $('error').hidden=false;
  $('error').textContent=message;
  $('handoff').disabled=true;
  for(const id of ['ticket','chart','steps','first','why','bound','kpi','margin','source','change','plans']) $(id).replaceChildren();
}
function dirty() {
  $('scenario').value='manual';
  clearResult('输入已变更，旧交接单已失效。请核对余量和工时后重新预演。');
}
function addRow(values) {
  const row=node('div','','edit');
  labels.forEach((title,k)=>{
    const label=node('label');
    const field=node(k===8?'select':'input');
    field.dataset.col=k;
    if(k===8) {
      for(const [n,t] of [[1,'1 常规'],[2,'2 优先'],[3,'3 急单']]) field.add(new Option(t,n));
      const color=()=>field.classList.toggle('hot',field.value==='3');
      field.onchange=color;
    }
    if(k>=3&&k<=6) field.inputMode='numeric';
    field.value=values[k];
    if(k===8) field.onchange();
    field.spellcheck=false;
    field.title=title;
    label.append(node('span',title),field);
    row.append(label);
  });
  const remove=node('button','×','remove');
  remove.onclick=()=>{row.remove(); renumber(); run();};
  row.append(remove);
  $('editor').append(row);
}
function renumber() {
  const rows=[...$('editor').children];
  $('size').textContent=rows.length+' / 5 单';
  $('append').disabled=rows.length>=5;
  rows.forEach((row,i)=>{
    const remove=row.querySelector('button');
    remove.disabled=rows.length===1;
    remove.setAttribute('aria-label','删除第 '+(i+1)+' 单');
    row.querySelectorAll('[data-col]').forEach(el=>el.setAttribute('aria-label','第 '+(i+1)+' 单 '+labels[el.dataset.col]));
  });
}
function fill(rows,manual=false) {
  suppliedRows=manual;
  $('editor').replaceChildren();
  rows.forEach(addRow);
  renumber();
  run();
}
function expand(value) {
  $('expand').setAttribute('aria-expanded',String(value));
  $('expand').textContent=value?'收起明细':'编辑改单';
  $('expand').closest('.orders').classList.toggle('expanded',value);
}
function reset() {
  $('scenario').value=lastSample;
  const c=cases[lastSample];
  params.forEach(k=>$(k).value=c[k]);
  fill(c.rows);
}
function read(rows) {
  return {
    ...Object.fromEntries(params.map(k=>[k,$(k).value.trim()])),
    rows:rows||[...$('editor').children].map(row=>[...row.querySelectorAll('[data-col]')].map(el=>el.value.trim()))
  };
}
function origin() {
  const c=cases[lastSample];
  if(suppliedRows || JSON.stringify(c.rows.map(row=>row.map(String)))!==JSON.stringify(input.rows)) {
    $('scenario').value='manual';
    return '本页人工录入或粘贴 · 余量与版本待人工复核';
  }
  const changed=params.some(k=>input[k]!==String(c[k]));
  $('scenario').value=changed?'manual':lastSample;
  return '合成样例 · '+c.name+(changed?' · 已改班次或库存参数':'');
}
function run() {
  try {
    input=read();
    current=Planner.solve(input);
    source=origin();
    selected='rec';
    showDecision();
    draw();
    showSteps();
    makeTicket();
    expand(false);
    $('result').hidden=false;
    $('error').hidden=true;
    $('handoff').disabled=false;
    $('resume').disabled=false;
    $('team-trial').disabled=false;
  } catch(e) { clearResult('已拦截 · '+e.message); }
}
function showDecision() {
  const {x,rec,base,limit,need,count}=current;
  const n=x.jobs.length, first=rec.events[0];
  const gap=need-x.s-x.a;
  const firstPick=rec.events.find(e=>e.kind==='pick');
  $('decision').classList.toggle('warn',rec.miss>0);
  $('cap').textContent=rec.miss?'全单准时无解 · 请班长复核':'推荐第一步 · 可全部准时';
  $('first').textContent=!first?'全部暂缓退补':first.kind==='wait'?'先等验收至 '+hm(first.end):
    '先'+(first.kind==='return'?'退 ':'补 ')+first.id+'　'+first.qty+' 袋';
  const why=[];
  const saved=x.jobs.findIndex((j,i)=>rec.done.get(i)<=j.due && !(base.done.get(i)<=j.due));
  if(rec.miss===base.miss && rec.blocked.length===base.blocked.length && rec.weight>base.weight) {
    why.push('同样失约 '+rec.miss+' 单，准时单优先级合计从 '+base.weight+' 提高至 '+rec.weight+'。');
  } else if(saved>=0) {
    const j=x.jobs[saved];
    const old=base.done.has(saved)?'迟 '+(base.done.get(saved)-j.due)+' 分钟':'未排';
    why.push(j.id+' 原本'+old+'，改排后 '+hm(rec.done.get(saved))+' 补完，截止 '+hm(j.due)+'。');
  } else if(firstPick && !rec.late) {
    why.push(firstPick.id+' '+hm(firstPick.end)+' 补完，距截止还有 '+firstPick.slack+' 分钟。');
  }
  if(rec.blocked.length) why.push(rec.blocked.map(b=>b.id).join('、')+' 暂缓。');
  if(rec.late) why.push(rec.events.filter(e=>e.slack<0).map(e=>e.id+' 迟 '+(-e.slack)+' 分').join('，')+'。');
  $('why').textContent=why.join('') || '先核对 RICE-B 可用量。';
  $('kpi').textContent=(n-base.miss)+'/'+n+' → '+(n-rec.miss)+'/'+n;
  const summary=gap>0 ? ['全批补料缺口',gap+' 袋','需 '+need+' 袋，含到货共 '+(x.s+x.a)+' 袋'] :
    limit<0 ? ['即使开班时齐料','仍会迟交','复核单人工时或协商截止时间'] :
    need<=x.s ? ['期初库存充足','无需等货','补拣后期初余 '+(x.s-need)+' 袋'] :
    ['全单准时 · 最迟验收',hm(limit),x.h>limit?'需提前 '+(x.h-limit)+' 分钟，可重排':'余量 '+(limit-x.h)+' 分钟，可重排'];
  ['boundLabel','bound','margin'].forEach((key,i)=>$(key).textContent=summary[i]);
  $('plans').textContent='已比较 '+count.toLocaleString('zh-CN')+' 个可收尾序列（含空序列）';
  const diff=x.jobs.map((j,i)=>{
    const fmt=p=>p.done.has(i)?hm(p.done.get(i)):'未排';
    return j.id+' '+fmt(base)+' → '+fmt(rec);
  });
  $('change').textContent='补完时间（先来先办 → 推荐）　'+diff.join('　');
}
const kindText={return:'退',pick:'补',wait:'等验收'};
function action(e) {
  return e.kind==='wait'?'等验收 '+(e.end-e.start)+' 分':kindText[e.kind]+' '+e.qty+' 袋';
}
function balance(e) {
  return e.kind==='wait'?'到货 +'+current.x.a+' 袋':e.kind==='return'?'原米隔离 · 不抵补量':e.free+' → '+e.left+' 袋';
}
function outcome(e) {
  if(e.kind==='return') return '已排先退';
  if(e.kind==='wait') return '需实到复核';
  return e.slack<0?'迟 '+(-e.slack)+' 分':e.slack?'提前 '+e.slack+' 分':'压线准时';
}
const period=e=>hm(e.start)+'–'+hm(e.end);
function draw() {
  const {x,rec,base}=current, chart=$('chart');
  chart.replaceChildren();
  const span=Math.max(1,rec.end-x.t,base.end-x.t);
  const maxTicks=window.innerWidth<600?3:5;
  const interval=Math.ceil(span/Math.min(span,maxTicks-1));
  const axis=node('div','','axis'), times=node('div');
  for(let t=0;t<=span;t+=interval) {
    if(t && span-t<interval*.75) break;
    const mark=node('time',hm(x.t+t));
    mark.style.left=t*100/span+'%';
    times.append(mark);
  }
  const end=node('time',hm(x.t+span));
  end.style.left='100%';
  times.append(end);
  const marker=x.a>0 && x.h>=x.t && x.h<=x.t+span;
  axis.append(node('span','单人作业'),times,node('span',marker?'虚线为验收时刻 '+hm(x.h):'本段无到货验收'));
  chart.append(axis);
  for(const [title,p] of [['推荐顺序',rec],['先来先办',base]]) {
    const lane=node('div','','lane'), track=node('div','','track');
    if(!p.events.length) track.append(node('small','　暂无可执行步骤'));
    for(const e of p.events) {
      const fraction=(e.end-e.start)/span;
      const long=e.kind==='wait'?'等验收':e.id+' '+kindText[e.kind]+e.qty;
      const short=e.kind==='wait'?'等':kindText[e.kind]+e.qty;
      const space=fraction*(window.innerWidth<=800?window.innerWidth-70:Math.min(745,window.innerWidth*.94-480));
      const bar=node('div',space>long.length*8+20?long:space>38?short:space>18?short[0]:'','bar '+e.kind+(e.slack<0?' late':''));
      bar.style.width=fraction*100+'%';
      bar.title=period(e)+' '+e.id+' '+action(e)+' · '+outcome(e);
      bar.setAttribute('aria-label',bar.title);
      track.append(bar);
    }
    if(marker) {
      const line=node('i');
      line.style.left=(x.h-x.t)*100/span+'%';
      line.title=hm(x.h)+' 验收 '+x.a+' 袋';
      track.append(line);
    }
    const stats=node('div','','metrics');
    for(const [k,num] of [['迟交',p.late],['未排',p.blocked.length],['违规',p.errors.length],['共迟',p.delay]])
      stats.append(node(num?'em':'span',k+' '+num+(k==='共迟'?' 分':'')));
    lane.append(node('b',title),track,stats);
    chart.append(lane);
  }
}
function showSteps() {
  const p=current[selected], root=$('steps');
  root.replaceChildren();
  for(const id of ['base','rec']) $(id).setAttribute('aria-pressed',String(id===selected));
  const head=node('div','','step head');
  for(const label of ['作业时间','订单 / 版本 / 行','作业动作','新品可用量','截止与余量']) head.append(node('span',label));
  root.append(head);
  for(const e of p.events) {
    const row=node('div','','step'), j=current.x.jobs[e.i];
    row.append(node('span',period(e)),node('b',j?j.id+' / '+j.version+' / '+j.line:e.id),
      node('span',action(e),e.kind),node('span',balance(e)),
      node('span',(e.kind==='pick'?hm(j.due)+' · ':'')+outcome(e),e.slack<0?'late':''));
    root.append(row);
  }
  for(const b of p.blocked) root.append(node('p',b.id+' 暂缓退补，按此分配尚缺 '+b.short+' 袋，请采购核量。'));
  $('source').textContent=source+'　｜　旧米隔离，按补拣开始时刻扣减新品。交接单仅采用推荐顺序。';
}
function makeTicket() {
  const {x,rec,base}=current;
  const lines=[
    '17 · 仓库 → 复核岗　模拟预演 / 非出库凭证', source,
    '开班 '+hm(x.t)+'　RICE-B 期初 '+x.s+' 袋　验收 '+(x.a?hm(x.h)+' 增加 '+x.a+' 袋':'无到货'),
    '退 RICE-A 25 kg/袋（隔离），补 RICE-B 20 kg/袋','',labels.join(' | '),
    ...input.rows.map(r=>r.join(' | ')),'',
    $('cap').textContent+'　'+$('boundLabel').textContent+' '+$('bound').textContent+'　'+$('margin').textContent,
    '先来先办 → 推荐，准时 '+$('kpi').textContent,
    '推荐迟交 '+rec.late+'，未排 '+rec.blocked.length+'，违规 '+rec.errors.length+'，共迟 '+rec.delay+' 分钟',
    $('why').textContent,
    '先来先办迟交 '+base.late+'，未排 '+base.blocked.length+'，违规 '+base.errors.length+'，共迟 '+base.delay+' 分钟','',
    '推荐步骤 · 待人工核对'
  ];
  rec.events.forEach(e=>lines.push(period(e)+'  '+e.id+'  '+action(e)+'  '+balance(e)+'  '+outcome(e)));
  rec.blocked.forEach(b=>lines.push(b.id+' 暂缓退补，按当前分配缺 '+b.short+' 袋，采购核量。'));
  lines.push('','请核生效版本、品规、退回凭证和验收实数。短缺停补，迟交报班长。','计划变化请作废本单并重排。仍走原审批，不据此过账。','复核岗签字 __________　时间 ________');
  $('ticket').textContent=lines.join('\n');
}
$('scenario').onchange=()=>{
  lastSample=$('scenario').value;
  reset();
};
$('reset').onclick=reset;
$('go').onclick=run;
$('quickGo').onclick=run;
$('expand').onclick=()=>expand($('expand').getAttribute('aria-expanded')!=='true');
for(const id of [...params,'editor']) $(id).addEventListener('input',dirty);
$('editor').addEventListener('input',()=>{suppliedRows=true;});
$('append').onclick=()=>{
  addRow(['','V2','10',0,'',0,'','',1]);
  renumber();
  dirty();
  $('editor').lastChild.querySelector('input').focus();
};
$('later').onclick=()=>{
  try {
    const z=Planner.minute($('eta').value.trim(),'验收时间')+15;
    if(z>=1440) throw Error('验收跨日，请重新核对班次。');
    if(!Number($('add').value)) throw Error('未设到货量，请先核量。');
    $('eta').value=hm(z);
    run();
  } catch(e) {clearResult(e.message);}
};
$('format').textContent=labels.join('，');
$('paste').onclick=()=>{$('pasteError').textContent=''; $('import').showModal();};
$('example').onclick=()=>$('raw').value=cases.school.rows.map(row=>row.join(',')).join('\n');
$('apply').onclick=()=>{
  try {
    const rows=Planner.paste($('raw').value);
    Planner.parse(read(rows));
    fill(rows,true);
    $('import').close();
  } catch(e) { $('pasteError').textContent=e.message+'。原单据未替换。'; }
};
$('import').onclose=()=>$('raw').value='';
$('rules').onclick=()=>$('method').showModal();
$('handoff').onclick=()=>{if(current) $('sheet').showModal();};
for(const el of document.querySelectorAll('[data-close]')) el.onclick=()=>el.closest('dialog').close();
$('print').onclick=()=>window.print();
$('download').onclick=()=>{
  if(!current) return;
  const url=URL.createObjectURL(new Blob(['\uFEFF',$('ticket').textContent],{type:'text/plain;charset=utf-8'}));
  const a=node('a');
  a.href=url;
  a.download='仓库交期预演-模拟交接单.txt';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
for(const id of ['rec','base']) $(id).onclick=()=>{selected=id;showSteps();};
window.addEventListener('resize',()=>{if(current) draw();});
reset();
function openResume(){
  if(!current)return;
  const preset=!suppliedRows && YLResume.identity(input)===YLResume.identity(cases.school);
  window.openYLResume({
    input, initial:YLResume.initial(input,preset),
    source:preset?'学校改单与急单 · 复位时学校已退 20、补 25 袋，急单未动。时刻和余工时为试算值。':
      source+' · 以开班待办为起点，填写此后已办量。'
  });
}
$('resume').onclick=openResume;
if(location.hash==='#resume')openResume();
