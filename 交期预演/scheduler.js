// Classic script for file:// and CommonJS for the independent regression suite.
const Planner = (() => {
  'use strict';
  const labels = ['订单号','生效版本','行号','待退回','待补拣','退分钟','补分钟','班内截止','优先级'];
  function check(ok, msg) { if (!ok) throw Error(msg); }
  function integer(raw, min, max, field) {
    check(/^\d+$/.test(raw) && +raw>=min && +raw<=max,field+'须为 '+min+'–'+max+' 的整数');
    return +raw;
  }
  function minute(s, field='时间') {
    check(/^([01]\d|2[0-3]):[0-5]\d$/.test(s),field+'须为当天 HH:MM，例如 08:15');
    return +s.slice(0,2)*60 + +s.slice(3);
  }
  const pad = n => String(n).padStart(2,'0');
  const hm = n => (n>=1440?'次日 ':'')+pad(Math.floor(n/60)%24)+':'+pad(n%60);

  // Explicit 9-column projection only. A date alone is not an intraday cutoff.
  function paste(text) {
    const rows = text.replace(/^\uFEFF/,'').replace(/[\r\n]+$/,'').split(/\r?\n/)
      .map(line=>line.split(/[,，\t]/).map(v=>v.trim()));
    if (rows[0].join(',')===labels.join(',')) rows.shift();
    return rows;
  }
  function parse({rows,start,stock,add,eta}) {
    const t=minute(start,'开班时间'), s=integer(stock,0,99999,'期初可用量');
    const a=integer(add,0,99999,'到货量'), h=a ? minute(eta,'验收时间') : t;
    check(h>=t,'已在开班前验收的数量请并入期初，避免重复计入');
    check(rows.length>=1 && rows.length<=5,'限同一班次 1–5 单，不要拆分共用库存后分别承诺');
    const ids=new Set();
    const jobs=rows.map((row,i)=>{
      const k='第 '+(i+1)+' 行 · ';
      check(row.length===9,k+'应为 9 列，仅接受指定的脱敏余量格式');
      const [id,version,line,r,q,u,v,d,w]=row.map(z=>String(z).trim());
      check(/^[A-Za-z0-9一-龥_-]{1,18}$/.test(id),k+'请填写有效单号，限 18 字');
      check(!ids.has(id.toUpperCase()),k+'单号重复，本页每单限一个生效行，跨版请先复核');
      ids.add(id.toUpperCase());
      check(/^V[1-9]\d{0,5}$/i.test(version),k+'请填生效版本，如 V2');
      check(/^[A-Za-z0-9_-]{1,10}$/.test(line),k+'行号缺失或非法');
      const back=integer(r,0,99999,k+'待退回');
      const pick=integer(q,1,99999,k+'待补拣');
      return {id,version:version.toUpperCase(),line,back,pick,
        u:integer(u,back?1:0,back?120:0,k+'退分钟'),v:integer(v,1,120,k+'补分钟'),
        due:minute(d,k+'班内截止'),weight:integer(w,1,3,k+'优先级')};
    });
    return {jobs,t,s,a,h};
  }

  function less(x,y) {
    for(let i=0;i<x.length;i++) if(x[i]!==y[i]) return x[i]<y[i];
    return false;
  }
  // Reference policy holds the worker on each order until its pick ends.
  // An order that can never be covered is skipped without moving its old stock.
  function fifo({jobs,t,s,a,h}) {
    const steps=[];
    let now=t, used=0;
    jobs.forEach((j,i)=>{
      if(used+j.pick>s+a) return;
      if(j.back) {
        steps.push({i,ret:true,start:now,end:now+j.u});
        now+=j.u;
      }
      used+=j.pick;
      if(used>s) now=Math.max(now,h);
      steps.push({i,ret:false,start:now,end:now+j.v});
      now+=j.v;
    });
    return steps;
  }

  function optimize({jobs,t,s,a,h}) {
    const n=jobs.length, path=[], state=jobs.map(()=>0); // 0 未动，1 已退，2 补完
    let best, limit=-1, restart=-1, count=0;
    function visit(now,used,held,done,late,weight,delay,wait,cut,bound,cross,lastStart) {
      // held is the outstanding pick volume of started returns. Never recommend an orphan return.
      if(!held) {
        const score=[n-done+late,n-done,-weight,delay,now,cross];
        count++;
        if(!best||less(score,best.score)) best={score,steps:path.slice()};
        if(done===n && bound>=0) limit=Math.max(limit,bound);
        // For this fixed sequence the finish of a pick is the later of
        // restart + work so far and receipt + work since the first shortage.
        // Only sequences feasible with the entered receipt time can buy a pause.
        if(done===n && bound>=h) restart=Math.max(restart,lastStart);
      }
      for(let i=0;i<n;i++) {
        const j=jobs[i], old=state[i];
        if(old===2 || (!old && used+held+j.pick>s+a)) continue;
        const ret=!old && j.back>0, qty=ret?0:j.pick;
        const start=used+qty>s ? Math.max(now,h) : now;
        const end=start+(ret?j.u:j.v), lag=ret?0:Math.max(0,end-j.due);
        // Single inbound lot: any wait can occur only at the first pick beyond opening stock.
        // Remove its wait. Each later deadline bounds the latest possible receipt time.
        const idle=wait+(start-now), bare=end-idle;
        const first=cut<0 && used+qty>s ? now : cut;
        let b=bound;
        if(!ret) b=bare>j.due ? -1 : first<0 ? b : Math.min(b,first+j.due-bare);
        path.push({i,ret,start,end});
        state[i]=ret?1:2;
        visit(end, used+qty, held+(ret?j.pick:old?-j.pick:0), done+Number(!ret),
          late+Number(lag>0), weight+(!ret&&!lag?j.weight:0), delay+lag, idle, first, b,
          cross+Number(held>0&&!old),ret?lastStart:Math.min(lastStart,j.due-(bare-t)));
        state[i]=old;
        path.pop();
      }
    }
    visit(t,0,0,0,0,0,0,0,-1,1439,0,1439);
    return {...best,limit,restart,count};
  }

  // Reconstruct available balances from the clock and the actual steps, independently of DFS.
  function audit({jobs,t,s,a,h},steps) {
    const backs=new Set(), done=new Map(), events=[], errors=[];
    let now=t, used=0, late=0, weight=0, delay=0;
    for(const {i,ret,start,end} of steps) {
      const j=jobs[i], free=s+(start>=h?a:0)-used;
      if(start<now || end-start!==(ret?j.u:j.v)) errors.push(j.id+' 重叠或工时错误');
      if(start>now) events.push({kind:'wait',start:now,end:start,id:j.id});
      if(ret) {
        if(!j.back || backs.has(i) || done.has(i)) errors.push(j.id+' 退回异常');
        backs.add(i);
      } else {
        if(j.back&&!backs.has(i)) errors.push(j.id+' 未退先补');
        if(done.has(i)) errors.push(j.id+' 重复补拣');
        if(free<j.pick) errors.push(j.id+' 超发');
        done.set(i,end);
        used+=j.pick;
        if(end>j.due) {late++; delay+=end-j.due;} else weight+=j.weight;
      }
      events.push({kind:ret?'return':'pick',start,end,id:j.id,i,
        qty:ret?j.back:j.pick,free,left:ret?free:free-j.pick,slack:ret?null:j.due-end});
      now=end;
    }
    for(const i of backs) if(!done.has(i)) errors.push(jobs[i].id+' 只退未补');
    const remaining=s+a-used;
    const blocked=jobs.filter((_,i)=>!done.has(i)).map(j=>({id:j.id,short:j.pick-remaining}));
    return {events,errors,blocked,late,delay,weight,done,end:now,miss:late+blocked.length,steps};
  }

  function solve(input) {
    const x=parse(input), {steps,limit,restart,count,score}=optimize(x);
    const rec=audit(x,steps), base=audit(x,fifo(x));
    const errors=rec.errors.concat(base.errors);
    check(!errors.length,'交接已拦截 · '+errors.join('、'));
    const need=x.jobs.reduce((sum,j)=>sum+j.pick,0);
    return {x,rec,base,need,limit,restart,count,score};
  }
  return {solve,parse,hm,minute,paste,audit,labels};
})();
if (typeof module!=='undefined') module.exports=Planner;
if (typeof window!=='undefined') window.YLPlanner=Planner;
