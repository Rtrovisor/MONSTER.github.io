"""Prueba de punta a punta de la API (solo biblioteca estándar).

Uso: PSST_URL=http://127.0.0.1:8771 PSST_TOKEN=... python3 prueba_api.py [carpeta_con_fotos]
Pensado para una instancia de prueba con datos temporales, no para la de verdad.
"""
import glob, io, json, os, sys, time, uuid, urllib.request, urllib.error, zipfile

URL = os.environ.get("PSST_URL", "http://127.0.0.1:8771").rstrip("/")
TOKEN = os.environ["PSST_TOKEN"]
ok_count = fail_count = 0


def req(method, path, body=None, token=TOKEN, ctype=None, raw=False):
    h = {"Authorization": f"Bearer {token}"} if token else {}
    if isinstance(body, (dict, list)):
        body = json.dumps(body).encode(); ctype = "application/json"
    if ctype: h["Content-Type"] = ctype
    r = urllib.request.Request(URL + path, data=body, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            data = resp.read()
            return resp.status, (data if raw else json.loads(data or b"null")), dict(resp.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


def multipart(fields, files):
    b = uuid.uuid4().hex; out = io.BytesIO()
    for k, v in fields.items():
        out.write(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    for k, (name, data) in files.items():
        out.write(f'--{b}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\nContent-Type: image/jpeg\r\n\r\n'.encode())
        out.write(data); out.write(b"\r\n")
    out.write(f"--{b}--\r\n".encode())
    return out.getvalue(), f"multipart/form-data; boundary={b}"


def check(name, cond, extra=""):
    global ok_count, fail_count
    if cond: ok_count += 1
    else: fail_count += 1
    print(("  OK  " if cond else "  FALLO ") + name + (f"  [{extra}]" if extra else ""))


print("== salud y token")
s, d, _ = req("GET", "/api/health", token=None)
check("health responde", s == 200 and d["ok"], d.get("clip"))
check("sin token → 401", req("GET", "/api/sync", token=None)[0] == 401)
check("token malo → 401", req("GET", "/api/sync", token="x" * 40)[0] == 401)
check("token bueno", req("GET", "/api/auth")[0] == 200)
check("ruta /api inexistente → 404", req("GET", "/api/nada")[0] == 404)
s, html, h = req("GET", "/", token=None, raw=True)
check("sirve el frontend", s == 200 and b"<html" in html.lower(), h.get("content-type"))
check("index sin caché", "no-cache" in h.get("cache-control", ""))

print("== sincronización")
t0 = int(time.time() * 1000)
s, d, _ = req("GET", "/api/sync?since=0")
check("sabores por defecto sembrados", s == 200 and len(d["flavors"]) == 11, len(d["flavors"]))
since0 = d["now"]
e1 = {"id": "t_e1", "ts": t0, "flavor": "original", "name": "Original", "color": "#1b1d1c", "ml": 500, "price": 1.65,
      "caf": 160, "sug": 55, "kcal": 235, "photo": None, "updated_at": t0}
e2 = dict(e1, id="t_e2", ts=t0 + 1, flavor="mango-loco", name="Mango Loco")
s, d, _ = req("POST", "/api/sync", {"entries": [e1, e2], "flavors": [], "settings": {"price": {"value": 1.7, "updated_at": t0}}})
check("subir 2 latas + ajuste", s == 200 and d["applied"]["entries"] == 2 and d["applied"]["settings"] == 1, d)
s, d, _ = req("GET", f"/api/sync?since={since0}")
check("bajar cambios desde since", {e["id"] for e in d["entries"]} == {"t_e1", "t_e2"} and d["settings"]["price"]["value"] == 1.7)
since1 = d["now"]
# gana el último: un cambio viejo no pisa
s, d, _ = req("POST", "/api/sync", {"entries": [dict(e1, name="VIEJO", updated_at=t0 - 1000)]})
check("cambio más viejo se ignora", d["applied"]["entries"] == 0)
s, d, _ = req("POST", "/api/sync", {"entries": [dict(e1, name="Nuevo", updated_at=t0 + 5000)]})
check("cambio más nuevo se aplica", d["applied"]["entries"] == 1)
# reenvío idéntico (p. ej. reintento tras corte): no duplica
req("POST", "/api/sync", {"entries": [dict(e1, name="Nuevo", updated_at=t0 + 5000)]})
s, d, _ = req("GET", "/api/sync?since=0")
check("sin duplicados al reintentar", sum(1 for e in d["entries"] if e["id"] == "t_e1") == 1)
# lápida
s, d, _ = req("POST", "/api/sync", {"entries": [dict(e2, deleted=1, updated_at=t0 + 6000)]})
s, d, _ = req("GET", f"/api/sync?since={since1}")
tomb = [e for e in d["entries"] if e["id"] == "t_e2"]
check("borrado viaja como lápida", tomb and tomb[0]["deleted"] == 1)
s, d, _ = req("GET", "/api/health", token=None)
check("health cuenta sin borrados", d["entries"] == 1, d["entries"])
# sabor nuevo y editado
s, d, _ = req("POST", "/api/sync", {"flavors": [{"id": "f_prueba", "name": "Sabor prueba", "color": "#ff00aa", "caf": 30, "sug": 1, "kcal": 6, "updated_at": t0 + 1}]})
check("sabor nuevo", d["applied"]["flavors"] == 1)
check("id no válido → 400", req("POST", "/api/sync", {"entries": [dict(e1, id="../x")]})[0] == 400)

print("== fotos")
fotos = sorted(glob.glob(os.path.join(sys.argv[1] if len(sys.argv) > 1 else "/p/off", "*.jpg")))
assert fotos, "sin fotos de prueba"
data = open(fotos[0], "rb").read()
body, ct = multipart({"id": "p_prueba1"}, {"file": ("a.jpg", data)})
s, d, _ = req("POST", "/api/photos", body, ctype=ct)
check("subir foto", s == 200 and d["id"] == "p_prueba1", d)
s, img, h = req("GET", "/api/photos/p_prueba1", raw=True)
check("descargar foto igual", s == 200 and img == data)
s, th, h = req("GET", "/api/photos/p_prueba1?w=256", raw=True)
check("miniatura más pequeña", s == 200 and len(th) < len(data), f"{len(th)} B")
body, ct = multipart({"id": "p_mala"}, {"file": ("a.jpg", b"esto no es una imagen")})
check("archivo no imagen → 400", req("POST", "/api/photos", body, ctype=ct)[0] == 400)
check("foto inexistente → 404", req("GET", "/api/photos/p_noexiste", raw=True)[0] == 404)

print("== reconocimiento")
s, d, _ = req("GET", "/api/health", token=None)
for _ in range(60):
    if d["clip"] != "cargando": break
    time.sleep(2); s, d, _ = req("GET", "/api/health", token=None)
tiempos = []
for f in fotos[:6]:
    body, ct = multipart({"photo_id": "p_rec_" + os.path.basename(f)[:20].replace(".", "_")}, {"file": ("a.jpg", open(f, "rb").read())})
    t = time.time(); s, d, _ = req("POST", "/api/recognize", body, ctype=ct); tiempos.append(time.time() - t)
    real = os.path.basename(f).split("__")[0]
    print(f"     {real:15s} → {d['results'][0]['flavor']:15s} {d['confidence']:5s} {d['ms']} ms (total {tiempos[-1]*1000:.0f} ms)")
check("reconoce y devuelve lista ordenada", s == 200 and len(d["results"]) >= 11 and d["results"][0]["score"] >= d["results"][1]["score"])
check("reconocer < 4 s (límite de la app)", max(tiempos) < 4, f"máx {max(tiempos)*1000:.0f} ms")
s, d, _ = req("POST", "/api/recognize/confirm", {"photo_id": "p_prueba1", "flavor": os.path.basename(fotos[0]).split("__")[0]})
check("confirmar desde foto guardada", s == 200 and d["examples"] == 1, d)
pid = "p_rec_" + os.path.basename(fotos[1])[:20].replace(".", "_")
s, d, _ = req("POST", "/api/recognize/confirm", {"photo_id": pid, "flavor": os.path.basename(fotos[1]).split("__")[0]})
check("confirmar desde memoria (sin subir foto)", s == 200, d)
check("confirmar sabor desconocido → 404", req("POST", "/api/recognize/confirm", {"photo_id": "p_prueba1", "flavor": "nope"})[0] == 404)
s, d, _ = req("GET", "/api/recognize/stats")
check("ejemplos guardados", sum(d["examples"].values()) == 2, d["examples"])

print("== exportar y borrar")
s, z, h = req("GET", "/api/export", raw=True)
zf = zipfile.ZipFile(io.BytesIO(z))
check("zip con json y fotos", "psst.json" in zf.namelist() and "photos/p_prueba1.jpg" in zf.namelist(), zf.namelist()[:3])
check("json del export con latas", len(json.loads(zf.read("psst.json"))["entries"]) == 1)
check("borrar foto", req("DELETE", "/api/photos/p_prueba1")[0] == 200)
check("foto borrada → 404", req("GET", "/api/photos/p_prueba1", raw=True)[0] == 404)
s, d, _ = req("GET", "/api/recognize/stats")
check("su ejemplo también se borra", sum(d["examples"].values()) == 1, d["examples"])

print(f"\n{ok_count} correctas, {fail_count} fallos")
sys.exit(1 if fail_count else 0)
