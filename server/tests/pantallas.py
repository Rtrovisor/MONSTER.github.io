import sys, json, datetime, random
from playwright.sync_api import sync_playwright
URL, OUT = sys.argv[1], sys.argv[2]
random.seed(3); DAY = 86400000
base = int(datetime.datetime.combine(datetime.date.today(), datetime.time(0, 0)).timestamp() * 1000)
FL = [("ultra-white", "Ultra White", "#e9eaec"), ("zero", "Zero", "#16222e"), ("mango-loco", "Mango Loco", "#3fb7e0"), ("original", "Original", "#1b1d1c")]
ents = []; k = 0
for d in range(0, 30):
    for j in range(([2, 3, 1, 4, 2][d % 5]) if d else 2):
        f = FL[(d + j) % 4] if d else FL[j % 2]
        h = 8 + j * 3 + random.random() * 2
        ts = base - d * DAY + int(h * 3600e3)
        ents.append({"id": f"s{k}", "ts": ts, "ml": 500, "price": 2, "flavor": f[0], "name": f[1], "color": f[2], "caf": 160, "sug": 0, "kcal": 10, "photo": None, "updated_at": ts}); k += 1
state = {"entries": ents, "selected": "ultra-white", "settings": {"limit": 400, "price": 2}}
errs = []
with sync_playwright() as p:
    b = p.chromium.launch(); dev = dict(p.devices["iPhone 13"]); dev.pop("default_browser_type", None)
    dev["viewport"] = dev["screen"] = {"width": 390, "height": 844}
    c = b.new_context(**dev, locale="es-ES"); pg = c.new_page()
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL + "/"); pg.evaluate("s => { localStorage.setItem('voltio.v1', JSON.stringify(s)); localStorage.setItem('voltio.mig.price2','1'); localStorage.setItem('psst.mig.limit400','1'); }", state)
    pg.reload(); pg.wait_for_timeout(3200); pg.screenshot(path=f"{OUT}/1-contar.png")
    pg.click("#btnAdd"); pg.wait_for_timeout(1800); pg.screenshot(path=f"{OUT}/2-contar-pasado.png")
    pg.click("#can"); pg.wait_for_timeout(900); pg.screenshot(path=f"{OUT}/3-hoja-hoy.png")
    pg.click("#daySheet .btn-ghost"); pg.wait_for_timeout(300)
    pg.click("[data-tab=stats]"); pg.wait_for_timeout(2000); pg.screenshot(path=f"{OUT}/4-metricas-a.png")
    for i, y in enumerate([760, 1520, 2280]):
        pg.evaluate(f"window.scrollTo(0,{y})"); pg.wait_for_timeout(700); pg.screenshot(path=f"{OUT}/4-metricas-{'bcd'[i]}.png")
    pg.click("[data-tab=gallery]"); pg.wait_for_timeout(900); pg.screenshot(path=f"{OUT}/5-galeria.png")
    pg.click("[data-tab=settings]"); pg.wait_for_timeout(1200); pg.screenshot(path=f"{OUT}/6-ajustes-a.png"); pg.evaluate("window.scrollTo(0,760)"); pg.wait_for_timeout(500); pg.screenshot(path=f"{OUT}/6-ajustes-b.png")
    pg.evaluate("window.scrollTo(0,0)"); pg.click("#themeBtn"); pg.click("[data-tab=count]"); pg.wait_for_timeout(1500); pg.screenshot(path=f"{OUT}/7-claro.png")
    pg.click("[data-tab=stats]"); pg.wait_for_timeout(2000); pg.screenshot(path=f"{OUT}/8-metricas-claro.png")
    c.close(); b.close()
print(json.dumps(errs))
