"""Vídeo limpio de las animaciones (Chromium, iPhone 13, sin capturas que lo interrumpan)."""
import sys, time, datetime
from playwright.sync_api import sync_playwright
URL, OUT = sys.argv[1], sys.argv[2]
DAY = 86400000
hoy0 = int(datetime.datetime.combine(datetime.date.today(), datetime.time(9, 30)).timestamp() * 1000)
def e(i, ts, fl="zero", name="Zero", color="#16222e"):
    return {"id": f"s{i}", "ts": ts, "ml": 500, "price": 2, "flavor": fl, "name": name, "color": color, "caf": 160, "sug": 0, "kcal": 10, "photo": None, "updated_at": ts}
ents = [e(1, hoy0), e(2, hoy0 + 3 * 3600e3, "mango-loco", "Mango Loco", "#3fb7e0"), e(3, hoy0 + 5 * 3600e3)]
k = 10
for d in range(1, 12):
    for j in range(3 if d == 2 else 1 + d % 3):
        ents.append(e(k, hoy0 - d * DAY + j * 3600e3)); k += 1
state = {"entries": ents, "selected": "zero", "settings": {"limit": 800, "price": 2}}
with sync_playwright() as p:
    b = p.chromium.launch()
    dev = dict(p.devices["iPhone 13"]); dev.pop("default_browser_type", None)
    # 1.º: sembrar datos sin grabar
    c0 = b.new_context(**dev, locale="es-ES"); pg0 = c0.new_page(); pg0.goto(URL + "/")
    st = c0.storage_state()
    pg0.evaluate("s => { localStorage.setItem('voltio.v1', JSON.stringify(s)); localStorage.setItem('voltio.mig.price2', '1'); }", state)
    st = c0.storage_state(); c0.close()
    # 2.º: grabar
    ctx = b.new_context(**dev, locale="es-ES", storage_state=st, record_video_dir=OUT, record_video_size={"width": 390, "height": 844})
    pg = ctx.new_page(); pg.goto(URL + "/")
    pg.wait_for_timeout(4200)                       # arranque + cascada
    pg.click("#btnAdd"); pg.wait_for_timeout(3200)  # +1 con récord
    pg.mouse.wheel(0, 600); pg.wait_for_timeout(900)
    pg.locator("#todayLog li .x").first.click(); pg.wait_for_timeout(1400)  # borrar
    pg.mouse.wheel(0, -900); pg.wait_for_timeout(700)
    pg.click("[data-tab=stats]"); pg.wait_for_timeout(1100)
    pg.click("[data-tab=count]"); pg.wait_for_timeout(1300)
    for _ in range(3):
        pg.click("#btnAdd"); pg.wait_for_timeout(1500)  # hasta pasar el límite
    pg.wait_for_timeout(1500)
    ctx.close(); b.close()
print("ok")
