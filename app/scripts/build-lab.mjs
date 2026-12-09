import { build } from "vite";
import { readFile, writeFile } from "node:fs/promises";

for (const page of ["lab", "show", "floor", "line", "rice"]) {
  const source = await readFile(page + ".html", "utf8");
  const css = await readFile("src/" + page + ".css", "utf8");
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
  const standalone = source
    .replace(
      '<link rel="stylesheet" href="./src/' + page + '.css" />',
      () => "<style>" + css + "</style>",
    )
    .replace(
      '<link rel="stylesheet" href="./src/' + page + '.css">',
      () => "<style>" + css + "</style>",
    )
    .replace(
      '<script type="module" src="./src/' + page + '.js"></script>',
      () =>
        "<script>" +
        output[0].code.replaceAll("</script", "<\\/script") +
        "</script>",
    );
  await writeFile("dist/" + page + ".html", standalone);
}
