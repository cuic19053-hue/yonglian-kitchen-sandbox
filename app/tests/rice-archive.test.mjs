import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { unzipSync,zipSync } from "fflate";
import Papa from "papaparse";
import { reconcileFiles,checkStockDiff } from "../src/rice-reconcile.js";
import { reviewArchive,unpackComparison } from "../src/rice-archive.js";
import { planHandover } from "../src/rice-ledger.js";

const example=readFileSync(new URL("../../演示样例/01-减量复算-合成.zip",import.meta.url));
const asZip = bytes => new File([bytes],"对照.zip");
async function read(bytes=example) {
  const files=await unpackComparison(asZip(bytes));
  for (const [key,file] of Object.entries(files)) {
    const parsed=Papa.parse(await file.text(),{delimiter:","});
    assert.deepEqual(parsed.errors,[]);
    files[key]={name:file.name,rows:parsed.data};
  }
  return files;
}
const audit = files => reviewArchive(files,reconcileFiles(files));
test("01 approved reduction has read-only differences, never a second return",async()=>{
  const files=await read();
  const result=reconcileFiles(files);
  const {rows,issues,note}=reviewArchive(files,result);
  assert.deepEqual(issues,[]);
  assert.match(planHandover({...result,readOnly:note}).error,/仅供历史复算/);
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(r=>[r.行号,r.原版本,r.新版本,r.原单位,r.原累计已拣,r.复算保留,r.复算退拣差额,r.原已拣未覆盖新需求]),
    [["010","V4","V6","袋",80,70,10,0],["020","V4","V6","桶",2,2,0,7]]);
  assert.ok(rows.every(row=>row.新交期==="" && !Object.hasOwn(row,"待退回")));
  checkStockDiff(result.lines[0]);
  assert.throws(()=>checkStockDiff({...result.lines[0],toReturn:9}));
  for(const key of Object.keys(files)) files[key].name="file-"+key+".csv";
  assert.deepEqual(audit(files).rows.map(r=>r.复算退拣差额),[10,0]);
});
test("01 package refuses incomplete, mixed, reversed or extra members before the active draft changes",async()=>{
  const entries=unzipSync(example);
  const [before,prep,after]=["before","prep","after"].map(k=>Object.keys(entries).find(n=>n.startsWith(k)));
  const edit=(a,b)=>Object.fromEntries(Object.entries(entries).map(([n,v])=>[n===a?b:n,v]));
  for(const set of [
    {[before]:entries[before],[prep]:entries[prep]},
    edit(after,after.replace("17091","17888")),edit(prep,prep.replace("V4","V2")),edit(after,after.replace("V6","V3")),
    {...entries,["other.csv"]:entries[prep]}, {...entries,[after.replace("V6","V7")]:entries[after]},
    edit(prep,"subdir/"+prep),{},
  ]) await assert.rejects(unpackComparison(asZip(zipSync(set))),/原始 01/);
  await assert.rejects(unpackComparison(asZip(new Uint8Array(4*1024*1024+1))),/4 MiB/);
});
test("shipped, inconsistent, version-swapped and ambiguous data never expose a movement quantity",async()=>{
  const controls=[
    [f=>{f.prep.rows[1][9]="20";f.prep.rows[1][10]="60"},/已有发车/],
    [f=>{f.prep.rows[1][10]="73"},/不一致/],
    [f=>{f.prep.rows[1][9]=""},/不一致/],
    [f=>{f.prep.name=f.prep.name.replace("V4","V5")},/文件名/],
    [f=>{f.after.rows[1][2]="4"},/版本/],
    [f=>{f.prep.rows[0][11]="当前待发"},/表头重复/],
  ];
  for(const [change,message] of controls) {
    const f=await read(); change(f);
    const result=audit(f);
    assert.match(result.issues.join(" "),message);
    assert.ok(result.rows.every(r=>r.复算退拣差额==="" && r.原已拣未覆盖新需求===""));
  }
  const f=await read();
  f.prep.rows.splice(1,1);
  assert.match(audit(f).rows[0].需核实事项,/缺少备货凭证/);
});
if(process.env.RICE_PEER) test("optional live 01 module · generate fresh synthetic comparison entirely in memory",async()=>{
  const data=execFileSync(process.env.PYTHON||"python",["-I","-B","-X","utf8","tests/rice-peer.py",process.env.RICE_PEER]);
  assert.deepEqual(await read(data),await read());
});

