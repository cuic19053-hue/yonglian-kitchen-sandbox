"""Local-only file:// checks. Requires an existing Python Playwright + Chromium installation."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "验收"
OUT.mkdir(exist_ok=True)
from playwright.sync_api import sync_playwright

def verify(browser):
    context = browser.new_context(viewport={"width": 1366, "height": 768}, offline=True,
                                  locale="zh-CN", accept_downloads=True)
    page = context.new_page()
    page.set_default_timeout(12000)
    problems, remote, passed = [], [], []
    data = {"browser": browser.version, "entry": "file:///…/交期预演/index.html",
            "offline": True, "checks": passed, "requestsOutsideFiles": remote,
            "errors": problems, "cases": {}, "viewports": []}
    page.on("pageerror", lambda error: problems.append(str(error)))
    page.on("console", lambda msg: problems.append(msg.text) if msg.type == "error" else None)
    page.on("request", lambda req: remote.append(req.url) if not req.url.startswith(("file:", "blob:", "data:")) else None)

    def ok(label, assertion):
        if not assertion:
            raise AssertionError(label + "\n" + page.locator('body').inner_text()[:1100])
        passed.append(label)
    def txt(sel):
        return page.locator(sel).inner_text()
    def shot(name):
        page.screenshot(path=OUT/(name+".png"), full_page=True)
    def record(label):
        data["cases"][label] = {key: txt("#"+key) for key in ("decision","chart","steps","source")}
    def field(name, value):
        page.locator("#"+name).fill(value)
    def click(name):
        page.locator("#"+name).click()
    def row(i,k):
        return page.locator("#editor .edit").nth(i).locator('[data-col="'+str(k)+'"]')
    def closing(which):
        page.locator("#"+which+" [data-close]").click()

    page.goto((ROOT/"index.html").as_uri())
    ok("直接打开独立入口", page.url.startswith("file:") and page.locator("#result").is_visible())
    ok("默认推荐与同样本基线", "URG-020" in txt("#first") and txt("#kpi")=="1/2 → 2/2"
       and txt("#bound")=="08:26" and "共迟 7 分" in txt("#chart") and txt("#chart").count("违规 0")==2)
    ok("核对推荐退补、余量和验收时刻", all(z in txt("#steps") for z in ["退 5 袋","65 → 45 袋","退 20 袋","08:15–08:24","65 → 0 袋"]))
    record("学校两单")
    shot("桌面-两单")
    click("base")
    ok("切换先来先办查看迟交", "迟 7 分" in txt("#steps"))
    click("handoff")
    ok("交接窗口按钮无需滚动",page.locator("#download").bounding_box()["y"]+38 <= 768)
    with page.expect_download() as info:
        click("download")
    output = OUT/"模拟交接单.txt"
    info.value.save_as(output)
    saved = output.read_text(encoding="utf-8-sig")
    ok("下载 TXT 与页面逐字一致且仍采用推荐", saved==page.locator("#ticket").text_content()
       and "08:00–08:02  URG-020" in saved and "DEMO-065 | V2 | 10" in saved)
    page.emulate_media(media="print")
    ok("打印样式仅显示交接正文", page.locator("#ticket").is_visible() and not page.locator("main").is_visible())
    page.emulate_media(media="screen")
    closing("sheet")
    click("rules")
    ok("可追查原料品规与补充参数", "DEMO-P01" in txt("#method") and "合成假设" in txt("#method"))
    closing("method")
    click("later")
    ok("推迟 15 分，无法全准时", txt("#kpi")=="1/2 → 1/2" and "需提前 4" in txt("#margin")
       and "共迟 22 分" in txt("#chart") and "共迟 4 分" in txt("#chart"))
    record("推迟验收")
    shot("桌面-推迟")
    row(0,8).select_option("3")
    row(1,8).select_option("1")
    click("go")
    ok("交换优先级后改保学校单", "DEMO-065" in txt("#first") and "迟 22 分" in txt("#steps"))
    record("交换优先级")
    click("reset")
    for eta,late in [("08:26","压线准时"),("08:27","迟 1 分")]:
        field("eta",eta)
        click("go")
        ok("逐分验收界限 "+eta,late in txt("#steps"))
    click("reset")
    field("add","19")
    click("go")
    ok("缺 1 袋，暂缓不孤退", txt("#bound")=="1 袋" and "DEMO-065 暂缓" in txt("#steps") and "退 20 袋" not in txt("#steps"))
    record("短缺一袋")
    field("stock","0")
    field("add","0")
    click("go")
    ok("零库存全批暂缓", "全部暂缓" in txt("#first") and "未排 2" in txt("#chart"))
    click("reset")
    row(1,0).fill("DEMO-065")
    ok("输入变动旧单立刻失效", page.locator("#handoff").is_disabled() and not page.locator("#ticket").text_content())
    click("go")
    ok("重复订单拦截", "重复" in txt("#error") and not page.locator("#result").is_visible())
    shot("桌面-重复拦截")
    click("reset")
    click("append")
    ok("加单待补资料时不可交接", page.locator("#editor .edit").count()==3 and page.locator("#handoff").is_disabled())
    page.locator("#editor .remove").last.click()
    ok("删除新增空行后重算", txt("#kpi")=="1/2 → 2/2")
    click("paste")
    field("raw","已暂停,需复核")
    click("apply")
    ok("错误粘贴整批拒绝且不覆盖当前数据", "原单据未替换" in txt("#pasteError") and row(1,0).input_value()=="URG-020")
    field("raw","D4,V2,10,4,21,3,5,10:36,1\nD3,V2,11,0,8,0,4,10:13,2\nD2,V3,12,1,10,2,4,10:11,3\nD1,V2,13,9,21,3,6,10:24,1")
    click("apply")
    for k,v in {"start":"10:00","stock":"18","add":"42","eta":"10:17"}.items():
        field(k,v)
    click("go")
    ok("粘贴四单留出并核对结果", txt("#bound")=="10:18" and txt("#kpi")=="1/4 → 4/4" and "共迟 51 分" in txt("#chart"))
    ok("自填来源与合成样例区分",page.input_value("#scenario")=="manual" and "人工录入" in txt("#source"))
    record("四单留出")
    shot("桌面-四单")
    page.select_option("#scenario","extra")
    ok("三单含仅补行", "共迟 32 分" in txt("#chart") and txt("#kpi")=="1/3 → 3/3")
    record("三单变体")
    page.select_option("#scenario","conflict")
    ok("反例没有改善也显示未排",txt("#kpi")=="1/3 → 1/3" and "未排 2" in txt("#chart"))
    record("缺货反例")
    shot("桌面-反例")
    page.select_option("#scenario","school")
    for width,height in [(1366,768),(1024,768),(800,900),(390,844),(360,740)]:
        page.set_viewport_size({"width":width,"height":height})
        page.evaluate("window.scrollTo(0,0)")
        page.wait_for_function("window.scrollY===0")
        box=page.locator("#decision").bounding_box()
        overflow=page.evaluate("document.documentElement.scrollWidth - innerWidth")
        data["viewports"].append({"width":width,"height":height,"horizontalOverflow":overflow,"decision":box})
        ok(str(width)+" 宽度无横向溢出且首屏可读建议",overflow==0 and box["y"]+box["height"]<=height)
        if width==390:
            shot("手机-首屏复测")
    context.close()
    mobile=browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,offline=True)
    touch=mobile.new_page()
    touch.set_default_timeout(5000)
    touch.on("pageerror", lambda error: problems.append(str(error)))
    touch.on("console", lambda msg: problems.append(msg.text) if msg.type=="error" else None)
    touch.on("request", lambda req: remote.append(req.url) if not req.url.startswith(("file:","blob:","data:")) else None)
    touch.goto((ROOT/"index.html").as_uri())
    touch.tap("#later")
    ok("触屏推迟验收", "需提前 4" in touch.inner_text("#margin"))
    touch.tap("#expand")
    touch.locator('#editor .edit').first.locator('[data-col="7"]').fill("08:40")
    touch.tap("#go")
    ok("触屏改班内截止，明细收起且结果更新", touch.inner_text("#kpi")=="1/2 → 2/2"
       and touch.locator("#editor").is_hidden() and touch.inner_text("#bound")=="08:31")
    touch.tap("#handoff")
    ok("触屏核对交接单与改后条件", "08:40" in touch.inner_text("#ticket") and "08:39" in touch.inner_text("#ticket"))
    touch.wait_for_timeout(350)
    touch.screenshot(path=OUT/"手机-交接.png")
    mobile.close()
    ok("无外部请求和浏览器错误", not remote and not problems)
    (OUT/"浏览器复测.json").write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding="utf-8")
    print(f"Chromium {browser.version} / {len(passed)} checks passed / HTTP {len(remote)} / errors {len(problems)}")
    print(data["viewports"])

if __name__=="__main__":
    with TemporaryDirectory(dir=ROOT,prefix="browser-run-") as tmp:
        for key in ("TEMP","TMP","TMPDIR"):
            os.environ[key]=tmp
        with sync_playwright() as p:
            b=p.chromium.launch(headless=True,args=["--disable-background-networking","--disable-sync"])
            try:
                verify(b)
            finally:
                b.close()
