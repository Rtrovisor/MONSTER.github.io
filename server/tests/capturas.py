"""Capturas y vídeo de la pantalla principal (WebKit, iPhone 13). Uso: python capturas.py URL salida/"""
import sys, time, os
from playwright.sync_api import sync_playwright
URL, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
now = int(time.time() * 1000)
DAY = 86400000
import datetime
hoy0 = int(datetime.datetime.combine(datetime.date.today(), datetime.time(9, 30)).timestamp() * 1000)
def e(i, ts, fl, name, color):
    return {"id": f"s{i}", "ts": ts, "ml": 500, "price": 2, "flavor": fl, "name": name, "color": color, "caf": 160, "sug": 0, "kcal": 10, "photo": None, "updated_at": ts}
ents = [e(1, hoy0, "zero", "Zero", "#16222e"), e(2, hoy0 + 3 * 3600e3, "mango-loco", "Mango Loco", "#3fb7e0"), e(3, hoy0 + 5 * 3600e3, "zero", "Zero", "#16222e")]
k = 10
for d in range(1, 12):
    for j in range(3 if d == 2 else 1 + d % 3):
        ents.append(e(k, hoy0 - d * DAY + j * 3600e3, "zero", "Zero", "#16222e")); k += 1
state = {"entries": ents, "selected": "zero", "settings": {"limit": 800, "price": 2}}
errs = []
with sync_playwright() as p:
    b = (p.webkit if os.environ.get("WK") else p.chromium).launch()
    dev = dict(p.devices["iPhone 13"]); dev["device_scale_factor"] = 2
    if not os.environ.get("WK"): dev.pop("default_browser_type", None)
    ctx = b.new_context(**dev, locale="es-ES", **({} if os.environ.get("WK") else dict(record_video_dir=OUT, record_video_size={"width": 390, "height": 844})))
    pg = ctx.new_page()
    pg.on("pageerror", lambda x: errs.append(str(x)))
    pg.goto(URL + "/")
    pg.evaluate("s => { localStorage.clear(); localStorage.setItem('voltio.v1', JSON.stringify(s)); localStorage.setItem('voltio.mig.price2', '1'); }", state)
    pg.reload()
    for i, t in enumerate((150, 350, 550, 800, 1100, 1500, 1800, 2000, 2300, 2700, 3200)):
        pg.wait_for_timeout(t - (0 if i == 0 else (150, 350, 550, 800, 1100, 1500, 1800, 2000, 2300, 2700, 3200)[i - 1]))
        pg.screenshot(path=f"{OUT}/arranque_{i:02d}_{t}ms.png")
    pg.wait_for_timeout(1200)
    pg.screenshot(path=f"{OUT}/principal.png")
    pg.screenshot(path=f"{OUT}/principal_entera.png", full_page=True)
    # +1 (4.ª lata: récord, el mejor día era 3)
    pg.click("#btnAdd")
    t0 = time.time()
    for i in range(12):
        pg.screenshot(path=f"{OUT}/mas1_{i:02d}_{int((time.time() - t0) * 1000)}ms.png", clip={"x": 0, "y": 0, "width": 390, "height": 520})
        pg.wait_for_timeout(70)
    pg.wait_for_timeout(2600)
    pg.screenshot(path=f"{OUT}/despues_mas1.png")
    # borrar la última (se tacha)
    pg.evaluate("window.scrollTo(0, document.body.scrollHeight)"); pg.wait_for_timeout(400)
    pg.locator("#todayLog li .x").first.click()
    for i in range(5):
        pg.wait_for_timeout(110); pg.screenshot(path=f"{OUT}/borrar_{i:02d}.png")
    pg.wait_for_timeout(800)
    pg.evaluate("window.scrollTo(0, 0)")
    # pestañas
    pg.click("[data-tab=stats]"); pg.wait_for_timeout(120); pg.screenshot(path=f"{OUT}/pestana_0.png")
    pg.wait_for_timeout(500); pg.screenshot(path=f"{OUT}/pestana_1.png")
    pg.click("[data-tab=count]"); pg.wait_for_timeout(700)
    # varios +1 seguidos hasta pasar el límite (800 mg)
    for _ in range(3):
        pg.click("#btnAdd"); pg.wait_for_timeout(900)
    pg.wait_for_timeout(1500)
    pg.screenshot(path=f"{OUT}/limite.png")
    ctx.close(); b.close()
print("errores JS:", errs)
