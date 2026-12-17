const test=require('node:test'),assert=require('node:assert/strict');
const P=require('./scheduler.js'), R=require('./resume.js');
const {school,extra}=require('./samples.js');
const fresh=()=>R.initial(school,true);
const recalc=(overrides={})=>R.recalculate(school,{...fresh(),...overrides});
const job={id:'DEMO-065',version:'V2',line:'10',before:'RICE-A|25 kg/袋|袋',after:'RICE-B|20 kg/袋|袋',kept:0,returned:20,back:20,picked:25,pick:65,demand:65};

test('中断后接上 20/25，复算不改变任何输入，不再退学校旧米',()=>{
  const x=R.warehouse(job,school), copy=structuredClone(x);
  const r=R.recalculate(x.input,x.snapshot);
  assert.deepEqual(r,recalc());
  assert.deepEqual([r.expected,r.need,r.shortage],[40,60,0]);
  const {base,rec,restart,limit}=r.plan;
  assert.deepEqual([base.miss,base.delay,rec.miss,rec.delay,restart,limit],[1,7,0,0,486,509]);
  assert.deepEqual([base,rec].map(p=>[...p.done.entries()].sort()),[[[0,492],[1,499]],[[0,501],[1,492]]]);
  assert.deepEqual(rec.events.map(e=>[e.kind,e.id,e.qty]),[['return','URG-020',5],['pick','URG-020',20],['wait','DEMO-065',undefined],['pick','DEMO-065',40]]);
  assert.equal(R.handoff(r,'模拟'),R.handoff(R.recalculate(x.input,x.snapshot),'模拟'));
  assert.deepEqual(x,copy);
});
test('复工和验收两个边界分别偏移 1 分钟',()=>{
  assert.deepEqual([recalc({eta:'08:29'}).plan.rec.miss,recalc({eta:'08:30'}).plan.rec.delay],[0,1]);
  const {base,rec,restart}=recalc({now:'08:07'}).plan;
  assert.deepEqual([rec.miss,rec.delay,base.delay,restart],[1,1,7,-1]);
  assert.throws(()=>recalc({now:'08:16'}),/验收早于复工/);
  assert.throws(()=>recalc({now:'07:59'}),/早于开班/);
});
test('少一袋时分配对象改变，不能声称准时单数增加',()=>{
  const r=recalc({net:39}),{base,rec}=r.plan;
  assert.deepEqual([r.variance,r.shortage,base.miss,rec.miss],[-1,1,1,1]);
  assert.deepEqual(rec.blocked,[{id:job.id,short:1}]);
  assert.equal(base.blocked[0].id,'URG-020');
  assert.ok(!rec.events.some(e=>e.id===job.id));
  assert.match(R.handoff(r,'模拟'),/DEMO-065 暂缓/);
});
test('实收已计盘点不重复加，零库存不孤退',()=>{
  const r=recalc({mode:'included',net:60,now:'08:16'});
  assert.deepEqual([r.expected,r.future,r.plan.x.a,r.plan.rec.events.at(-1).left],[60,0,0,0]);
  assert.equal(recalc({mode:'included',net:40}).shortage,20);
  const empty=recalc({mode:'none',net:0});
  assert.equal(empty.plan.rec.events.length,0);
  assert.equal(empty.plan.rec.blocked.length,2);
  assert.throws(()=>recalc({net:''}),/实点/);
  assert.throws(()=>recalc({net:-1}),/实点/);
  assert.throws(()=>recalc({add:0}),/到货量/);
});
test('拒绝缺行、行号或版本不符、超退、先补与缺余工时',()=>{
  const edit=o=>{const a=fresh();Object.assign(a.counts[0],o);return recalc(a)};
  assert.throws(()=>recalc({counts:[]}),/缺行/);
  for(const key of ['DEMO-065/V1/10','DEMO-065/V2/20','OTHER/V2/10'])assert.throws(()=>edit({key}),/不一致/);
  for(const [bad,msg] of [[{returned:21},/累计已退/],[{picked:66},/累计已补/],[{returned:19},/先补/],[{v:''},/余补/],[{u:1},/余退/],[{v:1.2},/余补/]])assert.throws(()=>edit(bad),msg);
});
test('完成行退出分母，全办完无动作，不能补超已知来源',()=>{
  const a=fresh(); Object.assign(a.counts[0],{picked:65,v:0});
  a.net=0;
  const one=recalc(a);
  assert.equal(one.completed,1); assert.equal(one.plan.x.jobs[0].id,'URG-020');
  Object.assign(a.counts[1],{picked:20,returned:5,u:0,v:0});
  assert.throws(()=>recalc(a),/已知可用来源/);
  const all=recalc({...a,mode:'included'});
  assert.equal(all.plan,null); assert.match(R.handoff(all,'模拟'),/全部完成/);
});
test('只允许支持的模拟品规、版本、单位、行和状态',()=>{
  for(const bad of [{paused:true},{line:'20'},{version:'V5'},{picked:65},{demand:60},{after:'RICE-B|20 kg/袋|箱'},{before:'RICE-Z|25 kg/袋|袋'},{id:'A01'}])
    assert.throws(()=>R.warehouse({...job,...bad},school));
  const {input,snapshot}=R.warehouse({...job,returned:7,picked:0},school);
  assert.throws(()=>R.recalculate(input,snapshot),/余退分钟/);
  snapshot.counts[0].u=3;
  assert.equal(R.recalculate(input,snapshot).lines[0].leftBack,13);
});
test('V3 50 袋沿用 V2 的 25 袋，只扣一次；无新估时不排',()=>{
  const {input,snapshot}=R.warehouse({...job,version:'V3',kept:25,pick:25,picked:0,demand:50,before:job.after,back:0,returned:0},school);
  assert.throws(()=>R.recalculate(input,snapshot),/余补分钟/);
  snapshot.counts[0].v=4;
  const r=R.recalculate(input,snapshot);
  assert.deepEqual([r.expected,r.net,r.need,r.lines[0].leftPick],[40,40,45,25]);
});
test('完整输入签名隔离重排前的不同批次',()=>{
  const a=structuredClone(school);
  assert.equal(R.identity(a),R.identity(school));
  for(const k of [0,1,2,3,4,5,6,7,8]){
    const x=structuredClone(a); x.rows[0][k]=['B','V4','15',15,40,5,8,'08:20',2][k];
    assert.notEqual(R.identity(x),R.identity(a));
  }
});
// Independent yes/no feasibility oracle for small sets: try every possible
// next action, with no optimizer scores, bound propagation or release shortcut.
function feasible(x,time,stock,remaining){
  if(!remaining.length)return true;
  return remaining.some((j,i)=>{
    const ret=!!j.back;
    const begin=!ret && stock<j.pick?Math.max(time,x.h):time;
    const end=begin+(ret?j.u:j.v);
    if(!ret && (end>j.due || stock+(begin>=x.h?x.a:0)<j.pick))return false;
    const next=remaining.slice();
    if(ret) next[i]={...j,back:0}; else next.splice(i,1);
    return feasible(x,end,stock-(ret?0:j.pick),next);
  });
}
test('独立枚举每分钟可行性与最晚复工一致，覆盖三单和无需等货',()=>{
  for(const sample of [school,extra])for(const stock of [0,20,39,65,100])for(const add of [0,36,90]){
    const {x,restart}=P.solve({...sample,stock,add});
    let latest=-1;
    for(let t=x.t;t<=Math.max(...x.jobs.map(j=>j.due));t++)if(feasible(x,t,x.s,x.jobs))latest=t;
    assert.equal(restart,latest,JSON.stringify([sample.name,stock,add]));
  }
});
