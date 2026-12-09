import { readFile, writeFile } from "node:fs/promises";
const root = new URL("../dist/", import.meta.url);
let html = (await readFile(new URL("index.html", root), "utf8")).replace(
  "<head>",
  '<head>\n    <meta name="yonglian-runtime" content="standalone" />',
);
for (const [tag, asset] of [
  ...html.matchAll(
    /<(?:script[^>]+src|link[^>]+href)="\/(assets\/[^"]+)"[^>]*>(?:<\/script>)?/g,
  ),
]) {
  const content = await readFile(new URL(asset, root), "utf8");
  html = html.replace(tag, () =>
    asset.endsWith(".css")
      ? "<style>" + content + "</style>"
      : '<script type="module">' +
        content.replaceAll("</script", "<\\/script") +
        "</script>",
  );
}
await writeFile(new URL("永联央厨异常处置沙盘.html", root), html);
