"""Cámara dentro de la app con una cámara falsa de Chromium (vídeo = foto de una Ultra White).
Uso: PSST_URL=... PSST_TOKEN=... python prueba_camara.py camara.y4m [capturas/]"""
import os, sys
from playwright.sync_api import sync_playwright
URL, TOKEN = os.environ["PSST_URL"].rstrip("/"), os.environ["PSST_TOKEN"]
Y4M, OUT = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else None)
fallos, errs = [], []
def check(nombre, ok, extra=""):
    print(("  OK  " if ok else "  FALLO ") + nombre + (f"  [{extra}]" if extra else ""))
    if not ok: fallos.append(nombre)
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", f"--use-file-for-fake-video-capture={Y4M}"])
    dev = dict(p.devices["iPhone 13"]); dev.pop("default_browser_type", None)
    c = b.new_context(**dev, locale="es-ES"); c.grant_permissions(["camera"], origin=URL)
    pg = c.new_page(); pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL + "/"); pg.wait_for_timeout(1500)
    pg.click("[data-tab=settings]"); pg.fill("#srvUrl", URL); pg.fill("#srvToken", TOKEN); pg.click("#srvTest"); pg.wait_for_timeout(1500)
    pg.click("[data-tab=count]"); pg.wait_for_timeout(600)
    pg.click("#btnPhoto")
    pg.wait_for_function("document.querySelector('#camLive').classList.contains('hit')", timeout=15000)
    live = pg.inner_text("#camLive")
    check("se abre la cámara a pantalla completa", pg.is_visible("#camView"))
    check("reconoce la lata en directo", "Ultra White" in live, live.replace("\n", " "))
    if OUT: pg.screenshot(path=f"{OUT}/cam-1-directo.png")
    pg.click("#camShutter"); pg.wait_for_timeout(1500)
    check("al disparar se cierra la cámara", not pg.is_visible("#camView"))
    check("la cámara se apaga (sin pistas vivas)", pg.evaluate("!document.querySelector('#camVideo').srcObject"))
    check("se abre la hoja de confirmar", pg.is_visible("#photoSheet"))
    det = pg.inner_text("#detectTxt")
    check("la hoja propone Ultra White", "Ultra White" in det, det)
    if OUT: pg.screenshot(path=f"{OUT}/cam-2-hoja.png")
    pg.click("#photoSheet [data-close].btn-ghost"); pg.wait_for_timeout(500)
    pg.click("#btnPhoto"); pg.wait_for_selector("#camView", state="visible")
    with pg.expect_file_chooser() as fc:
        pg.click("#camGallery")
    check("galería: cierra la cámara y abre el selector de archivos", not pg.is_visible("#camView") and fc.value is not None)
    check("galería: sin capture (deja elegir de la galería)", pg.get_attribute("#camInput", "capture") is None)
    check("sin errores de JavaScript", not errs, errs)
    c.close(); b.close()
print("FALLOS:", len(fallos))
