import test from "node:test";
import assert from "node:assert/strict";
import { fileBalance } from "../src/rice-file-flow.js";
import { ticketAmount, movementOf } from "../src/rice-ticket.js";

const row = {
  before:{sku:"G1", name:"籼米", spec:"25 kg", quantity:17, unit:"袋", due:"2026-12-16"},
  after:{sku:"G2", name:"小包装粳米", spec:"2 kg × 6", quantity:23, unit:"箱", due:"2026-12-19"},
  changes:["品规"], keep:0, staged:4.5, toReturn:4.5, toPick:23
};

test("the ticket presents independent balances, never the ordered quantity as the return task", () => {
  const balances = [2, {stage:2,counted:1.2}, 3, {stage:3,counted:5}, 4];
  const matrix = balances.map(progress => {
    const live = progress.stage ?? progress;
    return [false, true].map(next => {
      const amt = ticketAmount(row, fileBalance(row, progress), next, live);
      return [amt.label, amt.value, amt.unit];
    });
  });
  assert.deepEqual(matrix, [
    [["待退",4.5,"袋"],["待补",23,"箱"]],
    [["待退",3.3,"袋"],["待补",23,"箱"]],
    [["已退",4.5,"袋"],["待补",23,"箱"]],
    [["已退",4.5,"袋"],["待补",18,"箱"]],
    [["已退",4.5,"袋"],["已补",23,"箱"]]
  ]);
});

test("date changes, ordinary work, cancellation and an absent prior line stay distinct", () => {
  const date = {...row, after:{...row.before,due:"2026-12-20"},toReturn:0,toPick:12.5,keep:4.5};
  const balance = fileBalance(date,2);
  assert.deepEqual(ticketAmount(date,balance,false,2),{label:"原交期",note:"2026-12-16"});
  assert.deepEqual(ticketAmount(date,balance,true,2),{label:"新交期",note:"2026-12-20"});
  const retained = {...date,after:date.before,changes:[]};
  assert.deepEqual(ticketAmount(retained,balance,true,2),{label:"原单未拣",value:12.5,unit:"袋"});
  assert.equal(ticketAmount({...row,after:null},balance,true,2),null);
  assert.equal(ticketAmount({...row,before:null},balance,false,2),null);
  const repeat = {...date,carryPick:"V3"};
  assert.equal(ticketAmount(repeat,fileBalance(repeat,2),true,2).label,"待补");
});

test("an earlier ticket shows order and prep separately, only positive physical receipts yield directions", () => {
  assert.equal(ticketAmount(row,{},false,0).value,17);
  assert.equal(ticketAmount(row,{},false,1).value,4.5);
  assert.equal(movementOf({action:"退库",quantity:.2}),"return");
  assert.equal(movementOf({action:"补拣",quantity:3}),"pick");
  for (const data of [null,undefined,{action:"核交期",quantity:4},{action:"退库",quantity:0},{action:"补拣",quantity:-1}])
    assert.equal(movementOf(data),null);
});
