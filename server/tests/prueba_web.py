"""Prueba del frontend con un navegador de verdad (Playwright, móvil emulado).

Simula dos móviles contra una instancia de prueba: modo local, conectar, subir datos,
contar con foto (reconocimiento + aprender), sincronizar entre dispositivos, borrar,
sin conexión (cola) y servidor caído (detección por color).
Uso: PSST_URL=http://127.0.0.1:8771 PSST_TOKEN=... python prueba_web.py foto1.jpg
"""
import json, os, sys, time, urllib.request
from playwright.sync_api import sync_playwright

URL = os.environ["PSST_URL"].rstrip("/")
TOKEN = os.environ["PSST_TOKEN"]
FOTO = sys.argv[1]
fallos = 0


def check(n, c, extra=""):
    global fallos
    fallos += 0 if c else 1
    print(("  OK  " if c else "  FALLO ") + n + (f"  [{extra}]" if extra != "" else ""))


def health():
    return json.loads(urllib.request.urlopen(URL + "/api/health").read())


def nuevo_movil(b, errores, nombre):
    ctx = b.new_context(**b._pw.devices["Pixel 7"], locale="es-ES", service_workers="block")
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errores.append(f"{nombre}: {e}"))
    # los fallos de red esperados (sin conexión, servidor caído) no cuentan como errores de la app
    pg.on("console", lambda m: m.type == "error" and "Failed to load resource" not in m.text and errores.append(f"{nombre} consola: {m.text}"))
    pg.on("dialog", lambda d: d.accept())
    pg.goto(URL + "/")
    pg.wait_for_selector("#btnAdd")
    pg.wait_for_timeout(1900)  # animación de entrada
    return ctx, pg


def n_latas(pg):
    return pg.evaluate("JSON.parse(localStorage.getItem('voltio.v1') || '{\"entries\":[]}').entries.length")


def ir(pg, tab):
    pg.click(f'#tabs button[data-tab="{tab}"]')
    pg.wait_for_timeout(250)


with sync_playwright() as p:
    b = p.chromium.launch()
    b._pw = p
    errores = []

    print("== móvil A, sin servidor (como siempre)")
    ctxA, A = nuevo_movil(b, errores, "A")
    A.click("#btnAdd"); A.wait_for_timeout(300); A.click("#btnAdd"); A.wait_for_timeout(1200)
    check("cuenta en local sin servidor", n_latas(A) == 2, n_latas(A))
    check("no toca el servidor", health()["entries"] == 0)

    print("== conectar y subir lo local")
    ir(A, "settings")
    A.fill("#srvUrl", URL); A.fill("#srvToken", TOKEN); A.click("#srvTest")
    A.wait_for_function("document.querySelector('#srvStatus').textContent.startsWith('Conectado')", timeout=15000)
    check("probar conexión → conectado", True, A.text_content("#srvBadge"))
    A.click("#srvUpload")
    A.wait_for_function("document.querySelector('#srvStatus').textContent.includes('todo subido')", timeout=20000)
    check("subir datos locales", health()["entries"] == 2, health()["entries"])
    A.click("#srvUpload"); A.wait_for_timeout(2500)
    check("repetir la subida no duplica", health()["entries"] == 2, health()["entries"])

    print("== contar con foto (reconocimiento en el servidor)")
    ir(A, "count")
    A.set_input_files("#camInput", FOTO)
    A.wait_for_selector("#detectBadge:not([hidden])", timeout=15000)
    txt = A.text_content("#detectTxt")
    check("sugiere un sabor", txt.startswith("Parece"), txt)
    check("lo sugiere el servidor (no el color)", "por color" not in txt, txt)
    A.click("#btnConfirmPhoto")
    t = time.time()
    while time.time() - t < 20 and (health()["photos"] < 1 or health()["examples"] < 1):
        time.sleep(0.5)
    h = health()
    check("foto subida y aprendida", h["photos"] == 1 and h["examples"] == 1 and h["entries"] == 3, h)

    print("== móvil B: mismo servidor")
    ctxB, B = nuevo_movil(b, errores, "B")
    ir(B, "settings")
    B.fill("#srvUrl", URL); B.fill("#srvToken", TOKEN); B.click("#srvTest")
    B.wait_for_function("document.querySelector('#srvStatus').textContent.includes('todo subido')", timeout=20000)
    B.wait_for_function("JSON.parse(localStorage.getItem('voltio.v1') || '{\"entries\":[]}').entries.length === 3", timeout=15000)
    check("B recibe las 3 latas", n_latas(B) == 3, n_latas(B))
    ir(B, "gallery")
    B.wait_for_function("[...document.querySelectorAll('#gallery img')].some(i => i.src.startsWith('blob:') && i.naturalWidth > 0)", timeout=15000)
    check("galería de B carga la foto del servidor", True)
    B.click("#gallery button"); B.wait_for_selector("#viewer:not([hidden])")
    B.wait_for_function("document.querySelector('#viewerImg').naturalWidth > 0", timeout=15000)
    check("visor abre la foto completa", True, B.evaluate("document.querySelector('#viewerImg').naturalWidth"))
    B.click("#viewerClose")

    print("== borrar en B → desaparece en A")
    ir(B, "count")
    B.click("#can"); B.wait_for_timeout(700)
    B.click("#todayLog li .x"); B.wait_for_timeout(2500)
    check("servidor con 2 latas", health()["entries"] == 2, health()["entries"])
    A.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); A.wait_for_timeout(3000)
    check("A también tiene 2", n_latas(A) == 2, n_latas(A))

    print("== sin conexión (cola)")
    ctxA.set_offline(True)
    A.click("#btnAdd"); A.wait_for_timeout(2500)
    ir(A, "settings")
    st = A.text_content("#srvStatus")
    check("se queda pendiente sin conexión", "pendiente" in st and n_latas(A) == 3, st)
    ctxA.set_offline(False)
    A.evaluate("window.dispatchEvent(new Event('online'))")
    A.wait_for_function("document.querySelector('#srvStatus').textContent.includes('todo subido')", timeout=20000)
    check("se sube al volver la conexión", health()["entries"] == 3, health()["entries"])

    print("== servidor caído → detección por color")
    A.fill("#srvUrl", "http://127.0.0.1:9"); A.dispatch_event("#srvUrl", "change")
    ir(A, "count")
    t = time.time()
    A.evaluate("document.querySelector('#camInput').value = ''")  # como hace el botón Foto
    A.set_input_files("#camInput", FOTO)
    A.wait_for_selector("#detectBadge:not([hidden])", timeout=15000)
    txt = A.text_content("#detectTxt")
    check("cae a detección por color", "por color" in txt or "No lo tengo claro" in txt, f"{txt} · {time.time()-t:.1f} s")
    A.click("#photoSheet [data-close].btn-ghost")

    check("sin errores de JavaScript", not errores, errores[:5])
    b.close()

print(f"\n{'TODO BIEN' if not fallos else str(fallos) + ' FALLOS'}")
sys.exit(1 if fallos else 0)
