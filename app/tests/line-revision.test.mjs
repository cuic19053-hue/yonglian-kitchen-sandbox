import test from "node:test";
import assert from "node:assert/strict";
import { defaults, schedule } from "../src/line-engine.js";
import { newBudget } from "../src/line-business.js";
import { compareRevision, revisionRows } from "../src/line-revision.js";

const input = {id:"YL-101",quantity:620,workers:2,tables:2,openMinute:30,vehicles:3,hire:120};
function lunch(orders = []) {
  const demand = orders.reduce((n,o)=>n+o.quantity,0)||1300;
  return { plan:schedule(demand,false), settings:{...defaults}, orders, cfg:newBudget(), holds:new Set() };
}
function verify(report) {
  for(const [i,scenario] of report.scenarios.entries()) {
    const shipments=report.customers.flatMap(c=>c.steps[i].trips);
    const pieces=entries=>entries.reduce((n,r)=>n+r.quantity,0);
    assert.equal(pieces(shipments),scenario.demand);
    assert.equal(pieces(shipments.filter(t=>t.serve>report.deadline)),scenario.late);
    for(const c of report.customers) {
      assert.equal(pieces(c.steps[i].trips),c.steps[i].quantity);
      assert.equal(Math.max(...c.steps[i].trips.map(t=>t.serve)),c.steps[i].last);
    }
    for(const item of scenario.food) {
      const grams=Math.ceil((scenario.demand*item.grams*100)/(100-item.loss));
      assert.equal(item.need,grams/1000);
      assert.equal(item.buy,Math.max(0,grams-Math.round(item.stock*1000))/1000);
    }
  }
  assert.deepEqual(report.scenarios[1].food,report.scenarios[2].food);
}
test("meal correction separates the change of demand from the change of resources by order and trip",()=>{
  const ctx=lunch(), original = structuredClone(ctx);
  const report=compareRevision(ctx,input);
  assert.deepEqual(ctx,original);
  verify(report);
  assert.deepEqual(report.scenarios.map(s=>[s.demand,s.late,s.pending]),[[1300,300,270],[1340,720,310],[1340,180,30]]);
  assert.deepEqual(report.customers.map(c=>[c.id,c.steps[2].quantity,c.quantityImpact,c.resourceImpact]),
    [["YL-101",620,0,20],["YL-102",420,420,-420],["YL-103",300,0,-140]]);
  assert.equal(report.resourceCost,58.6);
  assert.equal(report.purchaseDelta,192.17);
  const rows=revisionRows(report);
  assert.equal(rows.length,3+3*3+5);
  assert.ok(rows.every(r=>Object.hasOwn(r,"新补采kg") && Object.hasOwn(r,"车次明细")));
  assert.equal(rows.find(r=>r.品名==="大米").新补采kg,report.food[0].nextBuy);
});
test("uneven same-name orders remain separate, a reduction changes buying, and unchanged resources have no effect",()=>{
  const ctx=lunch([{id:"A",customer:"同校",quantity:761,zone:0},{id:"B",customer:"同校",quantity:612,zone:1}]);
  const result=compareRevision(ctx,{...input,id:"B",quantity:25,vehicles:2,tables:1});
  verify(result);
  assert.ok(result.purchaseDelta<0);
  assert.equal(result.resourceCost,0);
  assert.equal(result.scenarios[2].demand,786);
  assert.ok(result.customers.every(c=>c.resourceImpact===0));
  assert.equal(result.customers[0].steps[1].quantity,761);
  const zero=compareRevision(ctx,{...input,id:"B",quantity:612});
  assert.equal(zero.purchaseDelta,0);
  assert.ok(zero.customers.every(c=>c.quantityImpact===0));
});
test("missing orders, impossible resources, held batches and already started orders cannot be silently replanned",()=>{
  for(const change of [{id:"other"},{quantity:0},{quantity:0.1},{quantity:4281},{workers:5},{vehicles:1},{hire:1.003},{openMinute:60}])
    assert.throws(()=>compareRevision(lunch(),{...input,...change}));
  const ctx=lunch();
  ctx.holds.add("IN-01");
  assert.throws(()=>compareRevision(ctx,input),/拦截/);
  ctx.holds.clear();
  ctx.plan.resume={time:1200};
  assert.throws(()=>compareRevision(ctx,input),/开工/);
});
