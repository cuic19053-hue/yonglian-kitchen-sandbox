'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {solve,hm,parse,paste,audit,labels}=require('./scheduler.js');
const {school,extra,conflict}=require('./samples.js');
const change=fields=>solve({...school,...fields});
function stats(p) { return [p.late,p.blocked.length,p.errors.length,p.delay]; }

test('同一输入，先退后补且旧米不抵新品，推荐挽回急单',()=>{
  const {base,rec,limit}=solve(school);
  assert.deepEqual(stats(base),[1,0,0,7]);
  assert.deepEqual(stats(rec),[0,0,0,0]);
  assert.deepEqual(rec.events.map(e=>[e.kind,e.id,hm(e.end)]),[
    ['return','URG-020','08:02'],['pick','URG-020','08:06'],
    ['return','DEMO-065','08:10'],['wait','DEMO-065','08:15'],['pick','DEMO-065','08:24']
  ]);
  assert.deepEqual(rec.events.filter(e=>e.kind==='pick').map(e=>[e.free,e.left]),[[65,45],[65,0]]);
  assert.equal(hm(limit),'08:26');
});
test('08:26 压线准时，08:27 超一分钟，08:30 两种顺序均失约一单',()=>{
  assert.equal(change({eta:'08:26'}).rec.late,0);
  assert.equal(change({eta:'08:27'}).rec.delay,1);
  const {base,rec}=change({eta:'08:30'});
  assert.deepEqual(stats(rec),[1,0,0,4]);
  assert.deepEqual(stats(base),[1,0,0,22]);
});
test('同样迟交一单时，互换权重会改变保住的单及总代价',()=>{
  const rows=structuredClone(school.rows);
  rows[0][8]=3;rows[1][8]=1;
  const {rec}=change({rows,eta:'08:30'});
  assert.equal(rec.events[0].id,'DEMO-065');
  assert.equal(rec.delay,22);
});
test('短一袋时不做孤立退回，零供给整批暂缓',()=>{
  const {rec}=change({add:19});
  assert.deepEqual(rec.blocked,[{id:'DEMO-065',short:1}]);
  assert.equal(rec.steps.length,2);
  assert.equal(change({stock:0,add:0}).rec.steps.length,0);
});
test('三单变体允许仅补行并倒推最迟验收',()=>{
  const {rec,base,limit}=solve(extra);
  assert.deepEqual(stats(base),[2,0,0,32]);
  assert.deepEqual(stats(rec),[0,0,0,0]);
  assert.deepEqual([...rec.done.values()].map(hm),['09:04','09:11','09:28']);
  assert.equal(hm(limit),'09:30');
});
test('缺货反例，避免为多做两张必迟小单而放弃一张准交大单',()=>{
  const {rec,base}=solve(conflict);
  assert.deepEqual(stats(rec),stats(base));
  assert.deepEqual(stats(rec),[0,2,0,0]);
  assert.equal(rec.done.has(0),true);
});
test('冻结排程逻辑后的四单留出，允许等货窗口先退另一单',()=>{
  const held={start:'10:00',stock:18,add:42,eta:'10:17',rows:[
    ['D4','V2','10',4,21,3,5,'10:36',1],
    ['D3','V2','11',0,8,0,4,'10:13',2],
    ['D2','V3','12',1,10,2,4,'10:11',3],
    ['D1','V2','13',9,21,3,6,'10:24',1]
  ]};
  const {rec,base,limit}=solve(held);
  assert.deepEqual(stats(base),[3,0,0,51]);
  assert.deepEqual(stats(rec),[0,0,0,0]);
  assert.deepEqual([...rec.done.values()].map(hm),['10:04','10:10','10:23','10:28']);
  assert.equal(hm(limit),'10:18');
});
test('复核器能检出未退先补、超发、重复、工时重叠和只退未补',()=>{
  const x=parse({...school,stock:0});
  const bad={i:0,ret:false,start:480,end:489};
  const result=audit(x,[bad,bad,{i:1,ret:true,start:489,end:491}]);
  for(const label of ['未退先补','超发','重复补拣','重叠','只退未补'])
    assert.ok(result.errors.some(e=>e.includes(label)));
});
test('表格粘贴与累计已退后的剩余 40 袋，不能重退重补',()=>{
  const rows=paste('\uFEFF'+labels.join('\t')+'\r\nDEM-1\tV3\t01\t0\t40\t0\t5\t08:20\t1\r\n');
  const {rec}=change({rows});
  assert.equal(rec.events.length,1);
  assert.deepEqual([rec.events[0].kind,rec.events[0].qty],['pick',40]);
  assert.equal(parse({...school,rows}).jobs[0].line,'01');
});
test('无效输入整体拦截，单号跨版不拼单，不把日期当分钟截止',()=>{
  for(const invalid of [{eta:'07:59'},{stock:''},{add:-1},{eta:'08:60'},{rows:[]},
    {rows:[...school.rows,...school.rows,...school.rows]},{rows:[['X','暂停']]},
    {rows:[school.rows[0],['demo-065','V3','01',2,4,1,2,'09:00',1]]}])
    assert.throws(()=>change(invalid));
  for(const [k,value] of [[0,'<img>'],[1,'草稿'],[2,''],[3,'-1'],[4,0],[4,'1.5'],[5,0],[6,0],[7,'2026-12-15'],[8,4]]) {
    const rows=structuredClone(school.rows);
    rows[0][k]=value;
    assert.throws(()=>change({rows}));
  }
});
test('齐料仍赶不上，与供给不足区分。跨午夜标明次日',()=>{
  const {rec,limit}=change({rows:[['N','V2','11',0,1,0,5,'23:59',1]],start:'23:58',add:0});
  assert.equal(limit,-1);
  assert.equal(hm(rec.end),'次日 00:03');
  assert.equal(rec.delay,4);
});
test('5 单上限与全同分枚举稳定',()=>{
  const rows=Array.from({length:5},(_,i)=>['X'+i,'V2','01',1,1,1,1,'08:55',1]);
  const {rec,count}=change({rows});
  assert.equal(count,126966);
  assert.deepEqual([...rec.done.keys()],[0,1,2,3,4]);
});

function rand(seed) {return n=>(seed=seed*16807%2147483647)%n;}
function make(rnd,n) {
  const rows=Array.from({length:n},(_,i)=>{
    const r=rnd(2);
    return ['S'+i,'V2','10',r,rnd(26)+1,r?rnd(10)+1:0,rnd(10)+1,hm(480+rnd(70)),rnd(3)+1];
  });
  return {rows,start:'08:00',eta:hm(480+rnd(61)),stock:rnd(65),add:rnd(51)};
}
test('500 批合成输入，回放无违规、失约不增、最迟验收边界准确',()=>{
  const rnd=rand(13761);
  for(let i=0;i<500;i++){
    const c=make(rnd,1+rnd(4)), {rec,base,limit}=solve(c);
    assert.equal(rec.errors.length+base.errors.length,0);
    assert.ok(rec.miss<=base.miss);
    const at=m=>solve({...c,eta:hm(m)}).rec.miss;
    if(limit<0) assert.ok(at(480)>0);
    else {
      assert.equal(at(limit),0);
      if(limit<1439) assert.ok(at(limit+1)>0);
    }
  }
});
// Independent enumeration by subset, full token permutations and replay.
// No use of the production DFS, timeline audit, release formula or comparator.
function reference({jobs,s,a,t,h}) {
  const candidates=[];
  function permutations(rest,arr) {
    if(rest.length) {
      for(const j of rest) permutations(rest.filter(k=>k!==j),[...arr,j]);
      return;
    }
    let stock=s,now=t,arrived=false,risk=jobs.length,blocked=risk,weight=0,late=0;
    const ret=new Set();
    for(const idx of arr) {
      const j=jobs[Math.abs(idx)-1];
      if(idx<0) { ret.add(-idx); now+=j.u; continue; }
      if(j.back&&!ret.delete(idx)) return;
      if(stock<j.pick&&!arrived) {stock+=a; now=Math.max(now,h); arrived=true;}
      if(stock<j.pick) return;
      now+=j.v;stock-=j.pick;blocked--;
      if(now>j.due) late+=now-j.due;
      else {risk--;weight+=j.weight;}
    }
    candidates.push([risk,blocked,-weight,late,now]);
  }
  for(let mask=0;mask<1<<jobs.length;mask++) {
    const tasks=[];
    jobs.forEach((j,k)=>{if(mask & (1<<k)){if(j.back) tasks.push(-k-1);tasks.push(k+1);}});
    permutations(tasks,[]);
  }
  return candidates.sort((a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2]||a[3]-b[3]||a[4]-b[4])[0];
}
test('250 批三单，以独立排列回放对照前五个目标值',()=>{
  const rnd=rand(3389);
  for(let i=0;i<250;i++) {
    const {x,rec}=solve(make(rnd,3));
    assert.deepEqual([rec.miss,rec.blocked.length,-rec.weight,rec.delay,rec.end],reference(x));
  }
});
