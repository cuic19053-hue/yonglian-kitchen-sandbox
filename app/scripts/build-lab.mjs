import { build } from "vite";
import { readFile, writeFile } from "node:fs/promises";

for (const page of ["lab", "show", "floor", "line", "rice"]) {
  let source = await readFile(page + ".html", "utf8");
  // Inline in document order so a supplemental stylesheet is also available via file://.
  for (const [tag, path] of source.matchAll(/<link rel="stylesheet" href="\.\/(src\/[\w-]+\.css)"\s*\/?>/g)) {
    const css = await readFile(path, "utf8");
    source = source.replace(tag, () => "<style>" + css + "</style>");
  }
  const [{ output }] = await build({
    configFile: false,
    logLevel: "warn",
    build: {
      write: false,
      lib: {
        entry: "src/" + page + ".js",
        name: "Yonglian" + page,
        formats: ["iife"],
      },
    },
  });
  if (/<link rel="stylesheet"/.test(source)) throw Error(page + " has an external stylesheet");
  const standalone = source.replace(
    '<script type="module" src="./src/' + page + '.js"></script>',
    () => "<script>" + output[0].code.replaceAll("</script", "<\\/script") + "</script>",
  );
  await writeFile("dist/" + page + ".html", standalone);
}
