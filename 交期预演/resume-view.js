// A single local work surface for the standalone preview and the warehouse.
(function (R,P) {
  'use strict';
  const {hm}=P;
  const badge=(label,value)=>`<div><small>${label}</small><b>${value}</b></div>`;
  const field=(id,label,numeric=false)=>`<label>${label}<input id="${id}" autocomplete="off" ${numeric?'inputmode="numeric"':'placeholder="HH:MM"'}></label>`;
  const parcel=`<svg viewBox="0 0 64 70" fill="none" aria-hidden="true">
    <path d="M13 5h38l-5 10c8 11 12 27 11 38l3 9H4l3-9C6 41 10 24 18 15Z" fill="#fff0c2" stroke="#9d6129" stroke-width="2"/>
    <path d="M17 13h30M13 21h38M8 54h48M8 59h48M17 8l3 4m9-4 1 4m14-4-3 4" stroke="#d58a40" stroke-width="2"/>
    <g fill="#086455"><path d="M32 45Q14 38 20 30Q31 33 32 45M33 45Q50 40 45 30Q36 34 33 45M33 38Q24 28 33 24Q40 30 33 38"/><path d="M31 43h3v7h-3z"/></g>
    <path d="M3 66h58" stroke="#b97d44" stroke-width="3"/></svg>`;
  function open({input,initial,source,lock=false,verify,style}) {
    if(document.getElementById('restart-plan'))return;
    const original=P.parse(input);
    const slot='yl17-resume-v1:'+location.pathname;
    const signature=JSON.stringify([R.identity(input),initial]);
    const box=document.createElement('dialog');
    box.id='restart-plan';
    box.setAttribute('aria-label','中断后重排');
    box.style.cssText='padding:0;border:0;max-width:none;max-height:none;width:100%;height:100dvh;inset:0;margin:0;background:#eef3ef;overflow:auto;overscroll-behavior:contain';
    const panel=document.createElement('div');
    box.append(panel);
    const root=panel.attachShadow({mode:'open'});
    const $=id=>root.getElementById(id);
    const skin=document.createElement(style?'style':'link');
    if(style) skin.textContent=style;
    else {skin.rel='stylesheet';skin.href='./resume.css';}
    const paper=document.createElement('div');
    root.append(skin,paper);
    paper.innerHTML=`
      <header><div class="bar wrap">
        <h1><span>17　/　仓库</span>中断后重排</h1>
        <div class="row"><button id="reset" title="复位并清除此批的试算断点">复位试算</button><button id="close">返回${lock?'交班':'开班'}</button></div>
      </div></header>
      <div class="wrap work">
        <div class="source"><b>仅模拟</b><span id="source"></span></div>
        <div id="summary" role="status" aria-live="polite"></div>
        <div class="grid">
          <section class="controls">
            <div class="title"><h2>复工盘点</h2><span>RICE-B · 20 kg/袋</span></div>
            <div class="pair">${field('now','复工时刻')}${field('net','实点净可用 / 袋',true)}</div>
            <div class="quick"><button id="pause">晚 1 分钟复工</button><button id="loss">盘点少 1 袋</button></div>
            <div class="supply"><label>这批新品<select id="mode">
              <option value="future">待验收</option><option value="included">已计入盘点</option><option value="none">不再到货</option>
            </select></label>${field('add','到货 / 袋',true)}${field('eta','预计验收')}</div>
            <p id="tip" role="status"></p>
            <div id="stockline"></div>
            <button id="calc" class="primary">重排剩余任务</button>
            <details id="progress" open><summary>逐单核进度与余工时</summary><div id="inputs"></div></details>
            <p>从本版计划起累计。已退旧米隔离，不抵新品。改到部分完成时，重新估计剩余作业分钟。班内截止从开班方案带入。</p>
          </section>
          <div id="live">
            <section class="board">
              <div class="title"><h2>哪一步变了</h2><span id="compared"></span></div>
              <div id="orders"></div>
              <div id="impact"></div>
              <div class="title"><h2>接下来怎么做</h2><span>单人 · 只排余量</span></div>
              <ol id="timeline"></ol><div id="hold"></div>
            </section>
            <section class="handover">
              <div class="title"><h2>交给复核岗</h2><span>不写回仓库</span></div>
              <label class="agree"><input id="agree" type="checkbox">已核对版本、实物、库存差异和余工时，余货可调配，无未释放占用。</label>
              <div class="row"><button class="primary" id="issue" disabled>查看交班草稿</button>
              ${lock?'':'<button id="save">保存本页断点</button>'}</div>
              <p id="msg" role="status"></p>
              <div id="draft" hidden><pre id="text"></pre><button id="download">下载 TXT</button></div>
            </section>
          </div>
          <div id="pending" hidden><h2>请先更新试算</h2><p>旧建议和交班草稿已撤下。核对左侧或上方的现场数，再点「重排剩余任务」。</p></div>
        </div>
        <details><summary>范围、复算与恢复</summary>
          <p>余量 = 计划 − 已办。净可用量已扣已补和其他占用，已验收也要计入实点，不能再加。按补拣开始扣量，预计到货只在预计验收后计入，未实到要停补。</p>
          <p>顺做按接单序逐单收尾。重排优先让更多余单准时，再看未排数、准时优先级之和、迟交分钟、收工时间和穿插次数。最晚复工按当前验收条件求解，最迟验收按当前复工时刻求解，两个极限不可直接叠加。</p>
          <p>只支持同日单人、同品规整袋、一次到货，工时含交接与转场。已完成单不推算准时性，已开工停做须隔离并找班长核实。${lock?'源作业单保留已办进度，重开须复点库存与工时。':'仅本标签页保留最后一次主动保存的断点。自填方案须先重建相同开班输入。复位会清除此批断点，关页前请下载文本。'}</p>
        </details>
      </div>`;
    $('source').textContent=source;
    $('progress').open=innerWidth>760;
    const rows=original.jobs.map((j,i)=>{
      const row=document.createElement('fieldset');
      row.innerHTML=`<legend>${j.id} · ${j.version} · 行 ${j.line}</legend>
        <small>计划退 ${j.back} / 补 ${j.pick} 袋　截止 ${hm(j.due)}　${j.weight} 级</small>
        <div class="four">${field('r'+i,'已退袋',true)}${field('q'+i,'已补袋',true)}${field('u'+i,'余退分',true)}${field('v'+i,'余补分',true)}</div>`;
      $('inputs').append(row);
      if(lock&&i===0) {
        row.querySelector('small').textContent+=' · 进度只读';
        $('r'+i).readOnly=$('q'+i).readOnly=true;
      }
      return row;
    });
    document.body.append(box);
    const previousOverflow=document.documentElement.style.overflow;
    document.documentElement.style.overflow='hidden';
    box.addEventListener('close',()=>{document.documentElement.style.overflow=previousOverflow;box.remove()},{once:true});
    $('close').onclick=()=>box.close();
    let current=null,revision=0,busy=false;
    const params=['now','net','add','eta','mode'];
    const cols={r:'returned',q:'picked',u:'u',v:'v'};
    function sync(){
      $('add').disabled=$('mode').value==='none';
      $('eta').disabled=$('mode').value!=='future';
      $('tip').textContent=(!$('net').value?'请重新盘点。':'')+($('mode').value==='included'?'净可用须含本批实收，重排时不再加。':'填已扣除补拣和其他占用的现货。待验收数量不要提前加。');
      rows.forEach((_,i)=>{
        $('u'+i).disabled=$('r'+i).value!=='' && +$('r'+i).value===original.jobs[i].back;
        $('v'+i).disabled=$('q'+i).value!=='' && +$('q'+i).value===original.jobs[i].pick;
      });
    }
    function read() {
      const s=Object.fromEntries(params.map(k=>[k,$(k).value.trim()]));
      s.counts=rows.map((_,i)=>({key:initial.counts[i].key,
        ...Object.fromEntries(Object.entries(cols).map(([k,n])=>[n,$(k+i).value.trim()]))}));
      if(lock && (Number(s.counts[0].returned)!==initial.counts[0].returned || Number(s.counts[0].picked)!==initial.counts[0].picked))
        throw Error('仓库进度已改变，请返回交班页重新核对');
      return s;
    }
    function wipe() {
      if(current){
        for(const id of ['summary','stockline']) $(id).style.minHeight=$(id).offsetHeight+'px';
      }
      revision++;
      current=null;
      $('live').hidden=$('draft').hidden=true;
      $('pending').hidden=false;
      $('agree').checked=false;
      $('issue').disabled=true;
      for(const id of ['summary','stockline','orders','impact','timeline','hold','text','msg']) $(id).replaceChildren();
    }
    function notice(message,fail=false){
      wipe();
      $('summary').className=fail?'danger':'notice';
      $('summary').textContent=message;
    }
    function edit(e) {
      if(e.target===$('agree'))return;
      rows.forEach((_,i)=>{
        const j=original.jobs[i];
        for(const [field,time,max,minutes] of [['r','u',j.back,j.u],['q','v',j.pick,j.v]]) {
          if(e.target!==$(field+i))continue;
          if(field==='q') $('net').value='';
          const value=e.target.value;
          $(time+i).value=value===''?'':+value===max?0:+value===0?minutes:'';
        }
      });
      if(e.target===$('mode') || (e.target===$('add') && $('mode').value==='included')) $('net').value='';
      sync();
      notice('数据已变，请按现场重新核量、估时并重排。');
    }
    paper.addEventListener('input',edit);
    paper.addEventListener('keydown',e=>{
      if(e.repeat && e.key==='Enter'){e.preventDefault();return;}
      if(e.key==='Enter' && e.target.tagName==='INPUT' && e.target.type!=='checkbox'){
        e.preventDefault(); if(!e.repeat) run();
      }
    });
    function finish(p,i,due) {
      const t=p.done.get(i);
      return t==null?'未排':hm(t)+(t>due?' 迟 '+(t-due)+' 分':t===due?' 压线':'');
    }
    function paint(result) {
      const {plan,lines,picked,variance,net,expected,need,shortage,now,opening,future,completed}=result;
      const first=plan?.rec.events[0],n=plan?.x.jobs.length;
      const title=!plan?'本批已收尾':!first?'暂缓全部余单':first.kind==='wait'?'先等验收至 '+hm(first.end):
        (first.kind==='return'?'先退 ':'先补 ')+first.id+' · '+first.qty+' 袋';
      const reason=!plan?'已完成的任务不再进入排程。':shortage?
        '缺 '+shortage+' 袋 · '+plan.rec.blocked.map(b=>b.id).join('、')+' 暂缓，隔离已拣货并核量。':
        plan.rec.late?plan.rec.events.filter(e=>e.slack<0).map(e=>e.id+' 迟 '+(-e.slack)+' 分').join('，')+'，请联系经办。':
        (plan.restart===now?'须立即复工':'复工还能等 '+(plan.restart-now)+' 分钟')+(need>net?' · 最迟验收 '+hm(plan.limit):' · 不必等到货');
      const summary=$('summary');
      summary.className='hero'+(plan?.rec.miss?' warn':'');
      const goods=!first?'':first.kind==='return'?' · RICE-A 25 kg/袋':' · RICE-B 20 kg/袋';
      summary.innerHTML=`<div class="head"><small>${hm(now)}　复工建议${goods}</small><h2>${title}</h2><p>${reason}</p></div>
        ${plan?badge('顺做 → 重排 · 余单准时',(n-plan.base.miss)+'/'+n+' → '+(n-plan.rec.miss)+'/'+n)+
          badge('全准时 · 最晚复工',plan.restart<0?'无解':hm(plan.restart)):badge('已收尾',completed+' 单')}`;
      const max=Math.max(need,net+future,1);
      const strip=(cls,value)=>value?`<i class="${cls}" style="width:${100*value/max}%"></i>`:'';
      $('stockline').innerHTML=`<div class="math"><span>${opening} 期初${result.mode==='included'?' + '+result.add+' 已收':''} − ${picked} 已补 = ${expected} 袋</span>
        <b class="${variance?'risk':''}">${variance?'实点差 '+(variance>0?'+':'')+variance+' 袋':'与推算一致'}</b></div>
        <div class="meter">${strip('free',net)}${strip('incoming',future)}${strip('short',shortage)}</div>
        <div class="math"><span>现货 ${net} ＋ 待验 ${future}</span><b>余需 ${need} 袋</b></div>`;
      $('compared').textContent='已完成 '+completed+' 单 · 不重复排';
      for(const j of lines) {
        const item=document.createElement('article');
        const i=plan?.x.jobs.findIndex(v=>v.id===j.id);
        const changed=j.q||j.r;
        item.innerHTML=`<div class="order"><div><b>${j.id}</b> <small>${j.version} · 行 ${j.line}</small></div><small>${hm(j.due)} 截止 · ${j.weight} 级</small></div>
          <div class="flow">${parcel}<div>${changed?'已退 '+j.r+'/'+j.back+' · 已补 '+j.q+'/'+j.pick+' 袋':'未开始 · 退 '+j.back+' / 补 '+j.pick+' 袋'}
            <div class="remaining">${j.leftPick?'余退 '+j.leftBack+'　余补 '+j.leftPick+' 袋':'已办完'}</div></div>
            ${j.leftPick?`<div class="times"><small>顺做 → 重排</small><strong>${finish(plan.base,i,j.due)} → <em class="${plan.rec.done.get(i)<=j.due?'':'risk'}">${finish(plan.rec,i,j.due)}</em></strong></div>`:''}</div>`;
        $('orders').append(item);
      }
      if(!plan) {
        $('timeline').textContent='无剩余任务，请复核交班。';
        return;
      }
      const {base,rec,x}=plan;
      const delta=[];
      x.jobs.forEach((j,i)=>{
        const a=base.done.get(i),b=rec.done.get(i);
        if(a===b)return;
        delta.push(j.id+(a==null?' 改为可排':b==null?' 改为暂缓':(b>a?' 推后 ':' 提前 ')+Math.abs(b-a)+' 分'));
      });
      const tight=x.jobs.find(j=>j.due-j.u-j.v===plan.restart);
      const why=tight && plan.restart>=0?tight.id+' 截止 '+hm(tight.due)+' − 余工时 '+(tight.u+tight.v)+' 分 = 最晚复工 '+hm(plan.restart)+'。':
        rec.blocked.length && rec.miss===base.miss && rec.blocked.length===base.blocked.length && rec.weight>base.weight?
          '准时和未排单数相同，准时单优先级合计 '+base.weight+' → '+rec.weight+'。若已占货不可改派，请停下复核。':'';
      $('impact').textContent=(delta.length?delta.join('，'):'两种排法补完结果相同')+'。迟交合计 '+base.delay+' → '+rec.delay+' 分，未排 '+rec.blocked.length+' 单。'+why;
      for(const e of rec.events){
        const li=document.createElement('li');
        li.className=e.kind;
        const waiting=e.kind==='wait',back=e.kind==='return';
        const action=waiting?'等验收 '+(e.end-e.start)+' 分钟':(back?'← 退回 ':'补拣 → ')+e.qty+' 袋';
        li.innerHTML=`<time>${hm(e.start)}–${hm(e.end)}</time><strong>${e.id}</strong><b>${action}</b>
          <small>${waiting?'未到停补':back?'RICE-A 隔离':'RICE-B　'+e.free+' → '+e.left}</small>`;
        $('timeline').append(li);
      }
      $('hold').textContent=rec.blocked.map(b=>b.id+' 暂缓，按此分配还缺 '+b.short+' 袋。保留已办进度。').join(' ');
    }
    function run(){
      wipe();
      $('summary').style.minHeight=$('stockline').style.minHeight='';
      sync();
      try {
        current=R.recalculate(input,read());
        paint(current);
        $('live').hidden=false;
        $('pending').hidden=true;
        $('msg').textContent=lock?'当前学校进度只读，复工、库存、急单与工时为模拟条件。':'仅本标签页主动保存，刷新后按原批次恢复。';
      } catch(e){$('progress').open=true;notice('暂不能排 · '+e.message,true)}
      if($('summary').getBoundingClientRect().top<0)box.scrollTop=0;
    }
    function load(s) {
      params.forEach(k=>$(k).value=s[k]);
      rows.forEach((_,i)=>Object.entries(cols).forEach(([k,n])=>$(k+i).value=s.counts[i][n]));
      sync();run();
      box.scrollTop=0;
    }
    $('calc').onclick=run;
    $('pause').onclick=()=>{
      try {
        const t=P.minute($('now').value)+1;
        if(t>=1440)throw Error('复工跨日，请重新核对班次。');
        $('now').value=hm(t);run();
      }catch(e){notice(e.message,true)}
    };
    $('loss').onclick=()=>{
      if(!/^\d+$/.test($('net').value)||+$('net').value<1)return notice('先填大于 0 的实点净可用量。',true);
      $('net').value=+$('net').value-1;run();
    };
    $('reset').onclick=()=>{
      $('source').textContent=source;
      if(!lock)try{
        if(JSON.parse(sessionStorage.getItem(slot))?.signature===signature)sessionStorage.removeItem(slot);
      }catch{$('source').textContent+=' 无法清理断点，刷新后请复核。'}
      load(initial);
    };
    $('agree').onchange=()=>{
      revision++;
      $('issue').disabled=!current||!$('agree').checked;
      $('draft').hidden=true;
      $('text').textContent='';
    };
    async function issue(download){
      if(!current||!$('agree').checked||busy)return;
      busy=true;
      const started=revision;
      try {
        await verify?.();
        if(started!==revision || !box.open)return;
        const data=R.recalculate(input,read());
        if(JSON.stringify(data)!==JSON.stringify(current))throw Error('条件变化，请重排');
        const text=R.handoff(data,source);
        if(!download){
          $('text').textContent=text;
          $('draft').hidden=false;
          $('draft').scrollIntoView({block:'nearest'});
        } else if(!$('draft').hidden && text===$('text').textContent){
          const a=document.createElement('a');
          a.href=URL.createObjectURL(new Blob(['\uFEFF',text],{type:'text/plain;charset=utf-8'}));
          a.download='中断重排-模拟交班-'+data.now+'.txt';
          a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1200);
        }
      }catch(e){notice('交班暂停 · '+e.message,true);box.scrollTop=0}
      finally{busy=false}
    }
    $('issue').onclick=()=>issue(false);
    $('download').onclick=()=>issue(true);
    let restored=null;
    if(!lock) {
      $('save').onclick=()=>{
        if(!current)return;
        try{
          sessionStorage.setItem(slot,JSON.stringify({signature,state:read()}));
          $('msg').textContent='已保存本批断点。刷新后打开「中断后重排」再核对。';
        }catch{$('msg').textContent='此浏览器无法保存断点，请核对后下载 TXT。'}
      };
      try{
        const last=JSON.parse(sessionStorage.getItem(slot));
        if(last?.signature===signature){
          R.recalculate(input,last.state);
          restored=last.state;
        }
      }catch{}
    }
    box.showModal();
    load(restored||initial);
    if(restored) $('source').textContent='已恢复本标签页快照 · 重新核实版本、库存与工时。';
  }
  window.openYLResume=open;
})(window.YLResume,window.YLPlanner);
