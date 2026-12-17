import {test} from "node:test";
import assert from "node:assert/strict";
import {reconcileFiles} from "../src/rice-reconcile.js";
import {handoverLine} from "../src/rice-handover.js";
import {confirmation, countedMove, planHandover, validateRiceUpdate, versionKey} from "../src/rice-ledger.js";
import {fileSnapshot} from "../src/rice-file-flow.js";

const header=["订单号","行号","商品编码","品名","规格","单位","数量","交期","版本"];
const old=["A","原米","净重1","kg"],newer=["B","新米","净重2","箱"];
const due="2026-12-29";
function report({from="V1",to="V2",original=old,after=newer,prior=1,quantity=20,picked=0.7,delivery=due}={}) {
  const file = (...rows)=>({name:"模拟.csv",rows});
  return reconcileFiles({
    before:file(header,["O","01",...original,prior,due,from]),
    after:file(header,["O","01",...after,quantity,delivery,to]),
    prep:file(["订单号","行号","备货单号","商品编码","品名","规格","单位","已拣数量","版本"],["O","01","P1",...original,picked,from])
  });
}
const now="2026-12-17T05:00:00Z";
const base = (result=report())=>({result,progress:[2],receipts:[],lineIndex:0});
function move(h,n) {
  const update=confirmation(h.result,0,h.progress,h.receipts,"R"+h.receipts.length,now,n);
  const next={...h,...update};
  validateRiceUpdate({handover:h},{handover:next});
  return next;
}
test("cumulative partial return and partial pick keep separate balances and guard bad retries",()=>{
  const h=base(),line=h.result.lines[0];
  const first=move(h,"0.1");
  assert.equal(fileSnapshot(line,first.progress[0]).heldOld,0.6);
  for (const bad of ["0","0.1","-1","0.05","0.7001","0.100000000000000001","1kg",""])
    assert.throws(()=>countedMove(line,first.progress[0],bad));
  const second=move(first,0.3);
  const third=move(second);
  assert.equal(third.progress[0],3);
  const fourth=move(third,6);
  const staged=handoverLine(line,fourth.progress[0]);
  assert.deepEqual([staged.returned,staged.remainingReturn,staged.picked,staged.remainingPick],[0.7,0,6,14]);
  assert.equal(fileSnapshot(line,fourth.progress[0]).product.dockLabel,"6 箱");
  const done=move(fourth);
  assert.equal(done.progress[0],4);
  assert.deepEqual(done.receipts.map(r=>[r.quantity,r.unit]),[[0.1,"kg"],[0.2,"kg"],[0.4,"kg"],[6,"箱"],[14,"箱"]]);
  assert.throws(()=>move(done));
  assert.throws(()=>validateRiceUpdate({handover:done},{handover:fourth}));
  assert.throws(()=>validateRiceUpdate({handover:done},{handover:null}));
});
test("successor versions use actually staged product and quantity, including partial work",()=>{
  const a=base();
  const b=move(move(a),5);
  const params={from:"V2",to:"V3",original:newer,prior:20,picked:5,quantity:20,delivery:"2027-01-01"};
  const c=report(params);
  const plan=planHandover(c,b);
  assert.equal(plan.error,"");
  assert.equal(c.lines[0].carryPick,"V2");
  assert.equal(handoverLine(c.lines[0],2).remainingPick,15);
  assert.match(planHandover(report({...params,picked:0}),b).error,/5 箱/);
  assert.match(planHandover(report(params),a).error,/待退/);
  assert.match(planHandover(report({...params,original:old}),b).error,/不符/);
  assert.match(planHandover(report({...params,from:"V1"}),b).error,/当前已载入/);
  const reissued=report({from:"v001",to:"02"});
  assert.deepEqual(planHandover(reissued,b).progress,b.progress);
  assert.equal(versionKey("V000042"),"V42");
});
test("retained quantities and partial top-up sum exactly; ordinary demand is not a change task",()=>{
  const h=base(report({after:old,quantity:1.2,picked:0.1}));
  const next=move(h,0.2);
  const snap=fileSnapshot(h.result.lines[0],next.progress[0]);
  assert.equal(snap.product.dockLabel,"0.3 kg");
  assert.equal(snap.needNew,0.9);
  const dueOnly=report({after:old,quantity:1,picked:0.1,delivery:"2027-01-01"});
  const state=handoverLine(dueOnly.lines[0],4);
  assert.deepEqual([state.remainingPick,state.ordinary,state.status],[0,0.9,"已完成"]);
  assert.throws(()=>countedMove(dueOnly.lines[0],2,0.1));
});

test("a carry-over cannot be silently reset by a second copy of V3",()=>{
  const v2=move(move(base()),5);
  const args={from:"V2",to:"V3",original:newer,prior:20,picked:5,quantity:20,delivery:"2027-01-01"};
  const r=report(args);
  const plan=planHandover(r,v2);
  const v3={...base(r),progress:plan.progress,receipts:plan.receipts};
  validateRiceUpdate({handover:v2},{handover:v3});
  assert.match(planHandover(report({...args,picked:1}),v3).error,/同一版本/);
  const broken=structuredClone(v3);
  delete broken.result.lines[0].carryPick;
  assert.throws(()=>validateRiceUpdate({handover:v3},{handover:broken}),/接续补拣/);
  assert.equal(move(v3).receipts.at(-1).quantity,15);
});

test("saving a movement recomputes the order balance and rejects ambiguous versions",()=>{
  const h=base();
  assert.match(planHandover(report({from:"春",to:"冬"})).error,/无法比较版本/);
  for(const field of ["toPick","toReturn","staged","keep"]) {
    const wrong=structuredClone(h);
    wrong.result.lines[0][field]++;
    assert.throws(()=>validateRiceUpdate({handover:h},{handover:wrong}),/凭证与退补数量/);
  }
  const wrong=structuredClone(h);
  wrong.result.lines[0].picks.push({...wrong.result.lines[0].picks[0],quantity:0});
  assert.throws(()=>validateRiceUpdate(null,{handover:wrong}),/凭证与退补数量/);
  const prev=move(h,0.2);
  const over=move(prev,0.6);
  over.receipts.at(-1).quantity=0.6;
  assert.throws(()=>validateRiceUpdate({handover:prev},{handover:over}),/确认凭证/);
});

test("a held version follows its own order across switches until applied or explicitly withdrawn",()=>{
  const h={...move(base()),inputs:{before:{ref:"old"},after:{ref:"active"},prep:{ref:"stock"}}};
  const held={order:"O",version:"V3",draft:{slots:{after:{ref:"new"}}}};
  const a={handover:h,heldDrafts:[held]};
  const other=base();
  other.result.orderId="O-2";
  const switched={handover:other,otherOrders:[h],heldDrafts:[held]};
  validateRiceUpdate({handover:h},a);
  validateRiceUpdate(a,switched);
  validateRiceUpdate(switched,{...switched,handover:move(other)});
  const old={handover:h,draft:{slots:h.inputs}};
  assert.throws(()=>validateRiceUpdate(a,old),/草稿待核/);
  assert.throws(()=>validateRiceUpdate(a,{...a,handover:move(h)}),/旧版动作/);
  const withdraw={...old,draftRelease:{order:"O",version:"V3"}};
  assert.throws(()=>validateRiceUpdate(a,{...withdraw,handover:move(h)}),/草稿待核/);
  assert.throws(()=>validateRiceUpdate(a,{...withdraw,draft:held.draft}),/草稿待核/);
  validateRiceUpdate(a,withdraw);
  const result=report({from:"V2",to:"V3",original:newer,prior:20,picked:0,quantity:17});
  const accepted={...base(result),receipts:h.receipts};
  validateRiceUpdate(a,{handover:accepted});
  assert.equal(move(accepted).receipts.at(-1).quantity,17);
});

test("V1–V3 independent item and unit balances, including a return to the original SKU",()=>{
  // Rebuild the dock from the opening pick and signed movements, without
  // using the reconciliation totals or carrying quantities between units.
  const identity = goods=>JSON.stringify(["O","01",...goods]);
  const alternatives=[newer,["B","新米","净重2","袋"],["B","新米","净重3","箱"],old];
  for(const already of [0,1,9,19,20]) for(const quantity of [1,9,20,31]) for(const after of alternatives) {
    const v1=base(report({picked:1}));
    let v2=move(v1);
    if (already) v2=move(v2,already);
    const input={from:"V2",to:"V3",original:newer,prior:20,after,quantity,picked:already,delivery:"2027-01-02"};
    const result=report(input);
    const plan=planHandover(result,v2);
    assert.equal(plan.error,"");
    const keep=identity(after)===identity(newer)?Math.min(already,quantity):0;
    const start=handoverLine(result.lines[0],plan.progress[0]);
    assert.deepEqual([start.remainingReturn,start.remainingPick],[already-keep,quantity-keep]);
    let v3={...base(result),progress:plan.progress,receipts:plan.receipts};
    validateRiceUpdate({handover:v2},{handover:v3});
    for(let i=0;i<2 && handoverLine(result.lines[0],v3.progress[0]).status==="待处置";i++) v3=move(v3);
    assert.equal(handoverLine(result.lines[0],v3.progress[0]).status,"已完成");
    const stock=new Map([[identity(old),1]]);
    const keys=new Set();
    for(const r of v3.receipts) {
      const key=JSON.stringify([r.order,r.line,r.sku,r.name,r.spec,r.unit]);
      const action=JSON.stringify([r.version,key,r.action]);
      assert.ok(!keys.has(action));
      keys.add(action);
      if (r.action!=="退库" && r.action!=="补拣") {assert.equal(r.quantity,0);continue;}
      stock.set(key,(stock.get(key)||0)+(r.action==="退库"?-r.quantity:r.quantity));
      assert.ok(stock.get(key)>=0);
    }
    assert.deepEqual([...stock].filter(([,n])=>n!==0),[[identity(after),quantity]]);
    const repeated=planHandover(report(input),v3);
    assert.deepEqual(repeated.progress,v3.progress);
    assert.deepEqual(repeated.receipts,v3.receipts);
    assert.match(planHandover(v2.result,v3).error,/旧版晚到/);
  }
});
