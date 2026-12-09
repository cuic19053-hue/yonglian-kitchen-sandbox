import { copyFile } from "node:fs/promises";

const dist = new URL("../dist/", import.meta.url);
const pages = new URL("../../", import.meta.url);
for (const name of ["line", "rice", "lab", "show", "floor", "workday"]) {
  const filename = name + ".html";
  await copyFile(new URL(filename, dist), new URL(filename, pages));
}
await copyFile(new URL("永联央厨异常处置沙盘.html", dist), new URL("index.html", pages));
