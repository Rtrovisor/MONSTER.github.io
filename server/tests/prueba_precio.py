"""Precio a 2 €: migración de latas viejas (1,65), que suba al servidor, y precio editable en el registro."""
import json, os, urllib.request
from playwright.sync_api import sync_playwright
URL, TOKEN = os.environ["PSST_URL"], os.environ["PSST_TOKEN"]
fallos = 0
def check(n, c, x=""):
    global fallos; fallos += 0 if c else 1; print(("  OK  " if c else "  FALLO ") + n + (f"  [{x}]" if x != "" else ""))
def srv_entries():
    r = urllib.request.Request(URL + "/api/sync?since=0", headers={"Authorization": "Bearer " + TOKEN})
    return {e["id"]: e for e in json.loads(urllib.request.urlopen(r).read())["entries"]}
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(**p.devices["Pixel 7"], locale="es-ES", service_workers="block")
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    respuestas = iter(["2,5"])
    pg.on("dialog", lambda d: d.accept(next(respuestas, None)))
    pg.goto(URL + "/")
    import time; now = int(time.time() * 1000)
    old = {"entries": [{"id": f"viejo{i}", "ts": now - i * 3600_000, "ml": 500, "price": 1.65, "flavor": "zero", "name": "Zero Sugar",
                        "color": "#202124", "caf": 160, "sug": 0, "kcal": 10, "photo": None, "updated_at": now - i * 3600_000} for i in range(3)],
           "settings": {"price": 1.65}, "selected": "zero"}
    pg.evaluate("""([o, url, tok]) => { localStorage.clear(); localStorage.setItem('voltio.v1', JSON.stringify(o));
        localStorage.setItem('voltio.sync', JSON.stringify({url, token: tok})); }""", [old, URL + "/", TOKEN])
    pg.reload(); pg.wait_for_selector("#btnAdd"); pg.wait_for_timeout(4000)
    st = pg.evaluate("JSON.parse(localStorage.getItem('voltio.v1'))")
    check("latas viejas a 2 € en local", all(e["price"] == 2 for e in st["entries"]), [e["price"] for e in st["entries"]])
    check("precio por defecto 2 €", st["settings"]["price"] == 2, st["settings"]["price"])
    se = srv_entries()
    check("las 3 latas a 2 € en el servidor", all(se.get(f"viejo{i}", {}).get("price") == 2 for i in range(3)))
    pg.click("#btnAdd"); pg.wait_for_timeout(500)
    st = pg.evaluate("JSON.parse(localStorage.getItem('voltio.v1'))")
    nueva = max(st["entries"], key=lambda e: e["ts"])
    check("+1 nuevo a 2 €", nueva["price"] == 2, nueva["price"])
    pg.wait_for_timeout(1500)  # que se cierre el aviso
    pg.click("#can"); pg.wait_for_timeout(700)
    pg.locator(f'#todayLog li[data-id="{nueva["id"]}"] .price').click(); pg.wait_for_timeout(2500)
    st = pg.evaluate("JSON.parse(localStorage.getItem('voltio.v1'))")
    e2 = next(e for e in st["entries"] if e["id"] == nueva["id"])
    check("precio editado a 2,50 en local", e2["price"] == 2.5, e2["price"])
    check("precio editado sube al servidor", srv_entries().get(nueva["id"], {}).get("price") == 2.5)
    check("texto del registro", "2,50" in pg.locator(f'#todayLog li[data-id="{nueva["id"]}"] .price').inner_text())
    pg.reload(); pg.wait_for_selector("#btnAdd"); pg.wait_for_timeout(2500)
    st = pg.evaluate("JSON.parse(localStorage.getItem('voltio.v1'))")
    check("la migración no se repite (2,50 se mantiene)", next(e for e in st["entries"] if e["id"] == nueva["id"])["price"] == 2.5)
    check("sin errores JS", not errs, errs)
    b.close()
print("FALLOS:", fallos); raise SystemExit(1 if fallos else 0)
