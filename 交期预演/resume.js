// Shared between the file:// planner and the bundled warehouse. Only the
// remaining order lines go to the scheduler. No warehouse writes.
(function (P) {
  'use strict';
  function check(ok, reason) { if (!ok) throw Error(reason); }
  function number(value, max, field, min=0) {
    const s=String(value??'').trim();
    check((typeof value==='number'||typeof value==='string') && /^\d+$/.test(s) &&
      +s>=min && +s<=max,field+'须填 '+min+'–'+max+' 的整数');
    return +s;
  }
  function identity(input) {
    const {jobs,t,s,a,h}=P.parse(input);
    return JSON.stringify([jobs,t,s,a,h]);
  }
  const key=j=>[j.id,j.version,j.line].join('/');
  function initial(input, preset=false) {
    const {jobs,t,s,a,h}=P.parse(input);
    const counts=jobs.map(j=>({key:key(j),returned:0,picked:0,u:j.u,v:j.v}));
    if(preset) {
      check(jobs[0].back===20 && jobs[0].pick===65 && s>=25,'断点与开班计划不同，请重新核对');
      Object.assign(counts[0],{returned:20,picked:25,u:0,v:6});
    }
    return {counts,now:preset?'08:06':P.hm(t),net:s-(preset?25:0),add:a,eta:P.hm(h),mode:a?'future':'none'};
  }
  function recalculate(input, snapshot) {
    const {jobs,t,s}=P.parse(input);
    const {counts,mode,eta}=snapshot;
    const now=P.minute(snapshot.now,'复工时刻');
    check(now>=t,'复工不能早于开班，请核对同日时刻');
    check(['future','included','none'].includes(mode),'请选择本批到货状态');
    const net=number(snapshot.net,99999,'实点净可用量');
    const add=mode==='none'?0:number(snapshot.add,99999,mode==='included'?'已验收量':'预计到货量',1);
    const future=mode==='future'?add:0;
    if(future) check(P.minute(eta,'预计验收')>=now,'预计验收早于复工。已验收请选「已计入盘点」，否则更新预计时刻');
    check(Array.isArray(counts) && counts.length===jobs.length,'断点缺行或多行，重新从当班单据核对');
    const rows=[],lines=[];
    let picked=0;
    jobs.forEach((job,i)=>{
      const c=counts[i], prefix=job.id+' · ';
      check(c?.key===key(job),prefix+'订单、版本或行号不一致，重新取数');
      const r=number(c.returned,job.back,prefix+'累计已退');
      const q=number(c.picked,job.pick,prefix+'累计已补');
      const back=job.back-r,pick=job.pick-q;
      check(!back||!q,prefix+'旧货仍有 '+back+' 袋未退，不能先补。请核对累计数');
      const u=number(c.u,back?120:0,prefix+'余退分钟',back?1:0);
      const v=number(c.v,pick?120:0,prefix+'余补分钟',pick?1:0);
      picked+=q;
      lines.push({...job,r,q,leftBack:back,leftPick:pick,ru:u,rv:v});
      if(pick) rows.push([job.id,job.version,job.line,back,pick,u,v,P.hm(job.due),job.weight]);
    });
    const expected=s+(mode==='included'?add:0)-picked;
    check(expected>=0,'已补量超出已知可用来源。请核对期初、已验收量和实点进度');
    // A counted net balance already excludes prior picks and includes accepted
    // arrivals. The expected balance explains a difference, never overrides it.
    const plan=rows.length?P.solve({rows,start:P.hm(now),stock:net,add:future,eta:future?eta:P.hm(now)}):null;
    const need=rows.reduce((n,r)=>n+r[4],0);
    return {lines,now,net,expected,variance:net-expected,need,mode,add,future,eta:future?eta:'',opening:s,
      picked,completed:jobs.length-rows.length,shortage:Math.max(0,need-net-future),plan};
  }

  // No historic or user-imported ledger is accepted into the synthetic rice exercise.
  function warehouse(source, example) {
    check(source && !source.paused,'作业暂停或资料待核。请返回作业单核对最新版本');
    const {id,version,line,before,after,back,pick,kept,returned,picked}=source;
    check(/^DEMO-065(?:-[a-f0-9]{8})?$/.test(id) && line==='10' &&
      ((version==='V2' && before==='RICE-A|25 kg/袋|袋' && kept===0 && pick===65) ||
       (version==='V3' && before==='RICE-B|20 kg/袋|袋' && !back)) &&
      after==='RICE-B|20 kg/袋|袋','仅支持本项目学校换米单与已生效的同品规续补，其他品规或单位请单独核对');
    check(Number.isInteger(back) && back>=0 && back<=65 && Number.isInteger(pick) && pick>=0 &&
      Number.isInteger(kept) && kept>=0 && kept<=65 && kept+pick===source.demand,'本版余量或沿用数不符，请检查货位与版本');
    check(pick>0 && picked!==pick,'当前行没有待补任务，已完成、只退或仅改期不再进入补拣排程');
    const input={...example,stock:example.stock-kept,rows:[
      [id,version,line,back,pick,back?4:0,9,example.rows[0][7],example.rows[0][8]],example.rows[1].slice()
    ]};
    const snapshot=initial(input);
    Object.assign(snapshot.counts[0],{returned,picked,
      u:back===returned?0:returned?'':4,
      v:version==='V2'&&picked===25?6:picked||version==='V3'?'':9});
    snapshot.now='08:06';
    snapshot.net=input.stock-picked;
    return {input,snapshot};
  }
  const names={return:'退库',pick:'补拣',wait:'等验收'};
  function describe(e) {
    return P.hm(e.start)+'–'+P.hm(e.end)+'  '+e.id+'  '+names[e.kind]+
      (e.kind==='wait'?'，到货后复点':(' '+e.qty+' 袋'))+
      (e.kind==='pick'?'，可用 '+e.free+' → '+e.left+' 袋'+(e.slack<0?'，迟 '+(-e.slack)+' 分':''):'');
  }
  function handoff(res, origin) {
    const {lines,plan,now,net,expected,opening,variance,mode,add,eta,completed}=res;
    const out=['17 · 中断后重排 / 模拟交班草稿 · 不可用于出库',origin,
      '仅适用于下列版本及盘点时点。再有作业、改版或验收变化即作废。',
      '复工 '+P.hm(now)+' · RICE-B 20 kg/袋 · 期初 '+opening+' 袋 · 已补 '+res.picked+' 袋',
      '盘点净可用 '+net+' 袋，推算 '+expected+' 袋，差异 '+variance+' 袋。旧米 RICE-A 25 kg/袋隔离。',
      mode==='future'?eta+' 待验收 '+add+' 袋，未到不可扣。':mode==='included'?add+' 袋已计入盘点，勿再加。':'无后续到货。',
      '已完成 '+completed+' 单，不计入余单准时率。累计量仅核对，不再执行。',''];
    lines.forEach(j=>out.push(key(j)+'　已退 '+j.r+'/'+j.back+'，已补 '+j.q+'/'+j.pick+' 袋　余退 '+j.leftBack+' 袋 / '+j.ru+' 分　余补 '+j.leftPick+' 袋 / '+j.rv+' 分　截止 '+P.hm(j.due)+'　优先级 '+j.weight));
    if(!plan) out.push('全部完成，无需再退补。');
    else {
      const {rec,base,restart,limit,x}=plan,n=x.jobs.length;
      out.push('','余单按接单序 → 推荐，准时 '+(n-base.miss)+'/'+n+' → '+(n-rec.miss)+'/'+n,
        '最晚复工 '+(restart<0?'当前条件无法全准时':P.hm(restart))+'，最迟验收 '+(res.need<=net?'无需等货':limit<0?'无全准时解':P.hm(limit)),
        '推荐迟交 '+rec.late+' 单，未排 '+rec.blocked.length+' 单，累计迟交 '+rec.delay+' 分。');
      if(rec.blocked.length)out.push('两种排法未排单数 '+base.blocked.length+' → '+rec.blocked.length+'，准时单优先级合计 '+base.weight+' → '+rec.weight+'。若已占货不可改派，请停下复核。');
      const finish=(p,i)=>p.done.has(i)?P.hm(p.done.get(i)):'未排';
      x.jobs.forEach((j,i)=>out.push(key(j)+'　补完 '+finish(base,i)+' → '+finish(rec,i)));
      out.push('','只执行经人工复核的剩余步骤',...rec.events.map(describe));
      rec.blocked.forEach(b=>out.push(b.id+' 暂缓，按此分配缺 '+b.short+' 袋。保留已办进度，隔离已拣货，找采购核量。'));
    }
    out.push('','复核岗核最新版、净库存、余工时及可否换单。迟交联系班长和经办，断货停补。');
    return out.join('\n');
  }
  const api={recalculate,initial,warehouse,identity,describe,handoff};
  if(typeof window!=='undefined') window.YLResume=api;
  else module.exports=api;
})(typeof window!=='undefined'?window.YLPlanner:require('./scheduler.js'));
