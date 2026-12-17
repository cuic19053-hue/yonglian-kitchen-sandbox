// Package a fresh local demonstration. Never walk the workspace or copy a browser profile.
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { zipSync, unzipSync } from "fflate";

const root = fileURLToPath(new URL("../../", import.meta.url));
const label = "永联17-央厨异常处置沙盘/";
const pages = ["index","rice","line","floor","workday","show","lab"];
const assets = [
  ...["index.html","yl-third.js","app.js","samples.js","scheduler.js","style.css","resume.js","resume-view.js","resume.css"]
    .map(name=>"交期预演/"+name),
  "启动项目.cmd", "THIRD_PARTY_NOTICES.txt", "演示样例/01-减量复算-合成.zip",
  "app/server.mjs", "app/backend/local.mjs", "app/backend/service.mjs",
  "app/data/business.json", "app/data/simulation.json",
  "app/src/line-feed.js", "app/src/engine.js", "app/src/scenario.js",
  "app/src/rice-ledger.js", "app/src/rice-handover.js", "app/src/rice-reconcile.js", "app/src/rice-file-flow.js",
];
const files = {};
let modified = 0;
async function add(path,source = path) {
  const file = join(root,source);
  const data = await readFile(file);
  modified = Math.max(modified,(await stat(file)).mtimeMs);
  files[label+path] = data;
  return data;
}
for (const name of pages) {
  const file = name+".html";
  const built = name==="index" ? "永联央厨异常处置沙盘.html" : file;
  const page = await add(file);
  const check = await readFile(join(root,"app/dist",built));
  if (!check.equals(page)) throw Error(file+" 与构建页不一致，请先核对版本并同步。");
}
for (const path of assets) await add(path);
await add("启动说明.md","app/scripts/demo-start.md");
files[label+"app/package.json"] = Buffer.from(JSON.stringify({private:true,type:"module"})+"\n");

const zip = zipSync(files,{level:6,mtime:new Date(modified)});
const hash = createHash("sha256").update(zip).digest("hex");
const output = join(root,"本机演示包");
const file = join(output,"永联17-本机演示-"+hash.slice(0,10)+".zip");
await mkdir(output,{recursive:true});
try {
  await writeFile(file,zip,{flag:"wx"});
} catch (error) {
  if (error.code!=="EEXIST") throw error;
}
const bytes = await readFile(file);
if (!bytes.equals(zip)) throw Error("同名文件内容不一致，未覆盖已有文件。");
const entries = unzipSync(bytes);
if (Object.keys(entries).length!==Object.keys(files).length ||
    Object.entries(files).some(([key,data])=>!entries[key] || !data.equals(entries[key])))
  throw Error("演示包回读不一致");
console.log(file);
console.log("Checked "+Object.keys(files).length+" files, "+bytes.length+" bytes, SHA-256 "+hash);
