// Only a synthetic, current school order can cross into the what-if tool.
// Never pass the workspace, raw files, historical documents or movement log.
import '../../交期预演/scheduler.js';
import '../../交期预演/samples.js';
import '../../交期预演/resume.js';
import '../../交期预演/resume-view.js';
import style from '../../交期预演/resume.css?raw';
import { fileBalance, stageOf } from './rice-file-flow.js';
import { versionOf } from './rice-ledger.js';

const $=id=>document.getElementById(id);
function project(h) {
  const report=h.result, line=report.lines[0], progress=h.progress[0];
  if(report.blocked || report.lines.length!==1 || line.blocked)
    throw Error('请先逐行复核，不能把多行或跨单位的任务并入同一袋装库存。');
  if(h.viewed!==stageOf(progress))
    throw Error('正在回看，关闭交班单并返回当前节点后再试。');
  if(!$('apply-staging').hidden)
    throw Error('已拣量尚未重算，请先重算任务或恢复原值。');
  const {returned,picked,ordinary}=fileBalance(line,progress);
  if(ordinary) throw Error('仅改交期或常规备货不进入补拣排程。');
  const product=v=>[v?.sku,v?.spec,v?.unit].join('|');
  return {id:report.orderId,version:versionOf(report),line:line.id,
    before:product(line.before),after:product(line.after),back:line.toReturn,pick:line.toPick,
    kept:line.keep,returned,picked,demand:line.after?.quantity};
}
export function connectRestart({snapshot,held,inspect,panel}) {
  const launch=$('open-restart');
  launch.onclick=async()=>{
    if(launch.disabled || !$('shift-sheet').open)return;
    launch.disabled=true;
    $('restart-error').textContent='';
    try{
      const h=snapshot();
      if(!h?.active || held(h))throw Error('作业暂停，请核对最新版本。');
      const source=project(h);
      const sample=source.version==='V2'?'change':'third';
      if(!['before','after','prep'].every(k=>h.inputs?.[k]?.sample===sample))
        throw Error('仅接续已核清的学校换米示例。上传单、仅改期等请回原单处理。');
      const revision=panel.store.savedRevision;
      const verify=async()=>{
        const fail=()=>{throw Error('记录已变化或尚未保存，关闭交班单，刷新后按最新进度重开。')};
        if(revision==null || panel.reading || $('save-guard').open)fail();
        let head;
        try{[head]=await panel.store.history({limit:1})}
        catch{throw Error('暂时无法核对保存版本。恢复后刷新并核对原单。')}
        const live=snapshot();
        if(!live?.active || held(live) || panel.store.savedRevision!==revision ||
            (head?.revision||0)!==revision || JSON.stringify(project(live))!==JSON.stringify(source))fail();
      };
      if(await inspect(h))throw Error('原件与当前单据不符，请先恢复原件。');
      await verify();
      if(!$('shift-sheet').open)return;
      const {input,snapshot:initial}=window.YLResume.warehouse(source,window.YLExamples.school);
      const carried=source.kept?' · 前版沿用 '+source.kept+' 袋，已扣除':'';
      window.openYLResume({input,initial,lock:true,style,verify,
        source:'作业单 '+source.id+' · '+source.version+' 行 '+source.line+carried+
          '。已办进度只读，急单、时刻、库存和工时为合成试算。'});
    }catch(e){$('restart-error').textContent=e.message;}
    finally{launch.disabled=false;}
  };
  $('shift-sheet').addEventListener('close',()=>{$('restart-error').textContent='';});
}
