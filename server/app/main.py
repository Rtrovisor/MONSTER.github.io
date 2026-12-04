"""PSST: API + frontend estático.

Sincronización: cada fila lleva `updated_at` (reloj del cliente, decide qué cambio gana) y
`srv_at` (reloj del servidor, sirve para `GET /api/sync?since=`). Así un móvil con la hora mal
no hace que otro se pierda cambios. Los borrados son lápidas (deleted=1).
"""
import hmac
import io
import json
import logging
import os
import re
import secrets
import tempfile
import threading
import time
import zipfile

import numpy as np
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps
from pydantic import BaseModel

from . import db, ocr
from .clip import MODEL_ID, Reconocedor
from .sabores import DEFAULT_FLAVORS, TWINS, prompts_for

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("psst")

TOKEN = os.environ.get("PSST_TOKEN", "")
WEB = os.environ.get("PSST_WEB", "/app/web")
MAX_PHOTO = 12 * 1024 * 1024
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
STARTED = time.time()

app = FastAPI(title="PSST", docs_url=None, redoc_url=None, openapi_url=None)
rec = Reconocedor(threads=int(os.environ.get("PSST_THREADS", "3")))


@app.on_event("startup")
def startup():
    if len(TOKEN) < 16:
        raise RuntimeError("PSST_TOKEN no está definido o es demasiado corto (mínimo 16 caracteres)")
    db.init(DEFAULT_FLAVORS)
    if os.environ.get("PSST_CLIP", "1") == "1":
        threading.Thread(target=_load_clip, daemon=True).start()


def _load_clip():
    rec.load()
    if rec.loaded:  # precalcula los vectores de los sabores antes de decir que está listo
        t = time.time()
        for f in _flavors():
            rec.flavor_vector(f["prompts"])
        rec.ready = True
        log.info("Vectores de sabores listos en %d ms", (time.time() - t) * 1000)
    if os.environ.get("PSST_OCR", "1") == "1":
        ocr.load()


def auth(authorization: str = Header(default="")):
    tok = authorization[7:] if authorization.startswith("Bearer ") else ""
    if not tok or not hmac.compare_digest(tok, TOKEN):
        raise HTTPException(401, "Token incorrecto")


def check_id(i: str) -> str:
    if not ID_RE.match(i or ""):
        raise HTTPException(400, "id no válido")
    return i


# ====================================================================== salud
@app.get("/api/health")
def health():
    c = db.conn()
    return {
        "ok": True, "app": "psst", "uptime_s": int(time.time() - STARTED), "now": db.now_ms(),
        "clip": "listo" if rec.ready else ("error" if rec.error else "cargando"),
        "model": MODEL_ID,
        "entries": c.execute("SELECT COUNT(*) FROM entries WHERE deleted=0").fetchone()[0],
        "photos": c.execute("SELECT COUNT(*) FROM photos WHERE deleted=0").fetchone()[0],
        "examples": c.execute("SELECT COUNT(*) FROM embeddings").fetchone()[0],
    }


@app.get("/api/auth", dependencies=[Depends(auth)])
def auth_check():
    return {"ok": True}


# ====================================================================== sincronización
ENTRY_COLS = ["id", "ts", "flavor", "name", "color", "ml", "price", "caf", "sug", "kcal", "photo_id", "updated_at", "deleted"]
FLAVOR_COLS = ["id", "name", "color", "caf", "sug", "kcal", "pos", "updated_at", "deleted"]


class SyncIn(BaseModel):
    entries: list[dict] = []
    flavors: list[dict] = []
    settings: dict = {}


def _num(v, cast, default=None):
    try:
        return cast(v) if v is not None and v != "" else default
    except (TypeError, ValueError):
        return default


def _entry_row(e):
    return {
        "id": check_id(str(e.get("id", ""))),
        "ts": _num(e.get("ts"), int, 0), "flavor": str(e.get("flavor") or "")[:64],
        "name": str(e.get("name") or "")[:80], "color": str(e.get("color") or "")[:16],
        "ml": _num(e.get("ml"), int), "price": _num(e.get("price"), float),
        "caf": _num(e.get("caf"), int), "sug": _num(e.get("sug"), float), "kcal": _num(e.get("kcal"), int),
        "photo_id": (check_id(str(e.get("photo_id") or e.get("photo"))) if (e.get("photo_id") or e.get("photo")) else None),
        "updated_at": _num(e.get("updated_at"), int, 0), "deleted": 1 if e.get("deleted") else 0,
    }


def _flavor_row(f, pos):
    return {
        "id": check_id(str(f.get("id", ""))), "name": str(f.get("name") or "")[:80],
        "color": str(f.get("color") or "")[:16], "caf": _num(f.get("caf"), float, 0),
        "sug": _num(f.get("sug"), float, 0), "kcal": _num(f.get("kcal"), float, 0),
        "pos": _num(f.get("pos"), int, pos), "updated_at": _num(f.get("updated_at"), int, 0),
        "deleted": 1 if f.get("deleted") else 0,
    }


def _upsert(c, table, cols, row, srv):
    """Inserta o actualiza si el cambio que llega es más nuevo (gana el último)."""
    names = cols + ["srv_at"]
    vals = [row[k] for k in cols] + [srv]
    upd = ", ".join(f"{k}=excluded.{k}" for k in names if k != "id")
    cur = c.execute(
        f"INSERT INTO {table}({','.join(names)}) VALUES({','.join('?' * len(names))}) "
        f"ON CONFLICT(id) DO UPDATE SET {upd} WHERE excluded.updated_at > {table}.updated_at",
        vals)
    return cur.rowcount


@app.post("/api/sync", dependencies=[Depends(auth)])
def sync_push(body: SyncIn):
    if len(body.entries) > 20000 or len(body.flavors) > 500:
        raise HTTPException(413, "Demasiados elementos en un envío")
    entries = [_entry_row(e) for e in body.entries]
    flavors = [_flavor_row(f, i) for i, f in enumerate(body.flavors)]
    srv = db.now_ms()
    applied = {"entries": 0, "flavors": 0, "settings": 0}
    c = db.conn()
    with db.write_lock:
        c.execute("BEGIN IMMEDIATE")
        try:
            for r in entries:
                applied["entries"] += _upsert(c, "entries", ENTRY_COLS, r, srv)
            for r in flavors:
                applied["flavors"] += _upsert(c, "flavors", FLAVOR_COLS, r, srv)
            for k, v in (body.settings or {}).items():
                if not isinstance(v, dict) or not re.match(r"^[A-Za-z0-9_.-]{1,64}$", k):
                    continue
                applied["settings"] += c.execute(
                    "INSERT INTO settings(key,value,updated_at,srv_at) VALUES(?,?,?,?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, srv_at=excluded.srv_at "
                    "WHERE excluded.updated_at > settings.updated_at",
                    (k, json.dumps(v.get("value"), ensure_ascii=False), _num(v.get("updated_at"), int, 0), srv)).rowcount
            c.execute("COMMIT")
        except Exception:
            c.execute("ROLLBACK")
            raise
    return {"ok": True, "now": srv, "applied": applied, "received": {"entries": len(entries), "flavors": len(flavors)}}


@app.get("/api/sync", dependencies=[Depends(auth)])
def sync_pull(since: int = Query(0, ge=0)):
    now = db.now_ms()
    ents = db.rows(f"SELECT {','.join(ENTRY_COLS)} FROM entries WHERE srv_at > ? ORDER BY ts", (since,))
    flv = db.rows(f"SELECT {','.join(FLAVOR_COLS)} FROM flavors WHERE srv_at > ? ORDER BY pos", (since,))
    st = {r["key"]: {"value": json.loads(r["value"]) if r["value"] else None, "updated_at": r["updated_at"]}
          for r in db.rows("SELECT key,value,updated_at FROM settings WHERE srv_at > ?", (since,))}
    # `now` se toma antes de leer: lo que entre mientras tanto llegará en la siguiente
    return {"now": now, "entries": ents, "flavors": flv, "settings": st}


# ====================================================================== fotos
def _validate_jpeg(data: bytes):
    if len(data) > MAX_PHOTO:
        raise HTTPException(413, "Foto demasiado grande")
    try:
        im = Image.open(io.BytesIO(data))
        im.verify()
    except Exception:
        raise HTTPException(400, "No es una imagen válida")
    if im.format not in ("JPEG", "PNG", "WEBP"):
        raise HTTPException(400, "Formato no admitido")


def _photo_path(pid):
    return os.path.join(db.PHOTOS, pid[:2], pid + ".jpg")


def _store_photo(pid, data, created_at=None):
    _validate_jpeg(data)
    path = _photo_path(pid)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if Image.open(io.BytesIO(data)).format != "JPEG":
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
        buf = io.BytesIO(); im.save(buf, "JPEG", quality=88); data = buf.getvalue()
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data); f.flush(); os.fsync(f.fileno())
    os.replace(tmp, path)
    c = db.conn()
    with db.write_lock:
        c.execute(
            "INSERT INTO photos(id,path,created_at,bytes,deleted,srv_at) VALUES(?,?,?,?,0,?) "
            "ON CONFLICT(id) DO UPDATE SET path=excluded.path, bytes=excluded.bytes, deleted=0, srv_at=excluded.srv_at",
            (pid, os.path.relpath(path, db.DATA), created_at or db.now_ms(), len(data), db.now_ms()))
    return len(data)


@app.post("/api/photos", dependencies=[Depends(auth)])
async def photo_upload(file: UploadFile = File(...), id: str = Form(None), created_at: int = Form(None)):
    pid = check_id(id) if id else secrets.token_urlsafe(12)
    data = await file.read()
    n = _store_photo(pid, data, created_at)
    return {"ok": True, "id": pid, "bytes": n}


@app.get("/api/photos", dependencies=[Depends(auth)])
def photo_list():
    return {"photos": db.rows("SELECT id, created_at, flavor_confirmed, bytes FROM photos WHERE deleted=0 ORDER BY created_at DESC")}


@app.get("/api/photos/{pid}", dependencies=[Depends(auth)])
def photo_get(pid: str, w: int = Query(0, ge=0, le=2000)):
    check_id(pid)
    path = _photo_path(pid)
    if not os.path.exists(path):
        raise HTTPException(404, "No existe")
    headers = {"Cache-Control": "private, max-age=31536000, immutable"}
    if not w:
        return FileResponse(path, media_type="image/jpeg", headers=headers)
    w = min((256, 512, 1024), key=lambda x: abs(x - w))  # pocas medidas para que la caché sirva
    th = os.path.join(db.THUMBS, f"{pid}_{w}.jpg")
    if not os.path.exists(th) or os.path.getmtime(th) < os.path.getmtime(path):
        im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        im.thumbnail((w, w * 2))
        tmp = th + f".{os.getpid()}.tmp"
        im.save(tmp, "JPEG", quality=82)
        os.replace(tmp, th)
    return FileResponse(th, media_type="image/jpeg", headers=headers)


@app.delete("/api/photos/{pid}", dependencies=[Depends(auth)])
def photo_delete(pid: str):
    check_id(pid)
    path = _photo_path(pid)
    for p in [path] + [os.path.join(db.THUMBS, f"{pid}_{w}.jpg") for w in (256, 512, 1024)]:
        if os.path.exists(p):
            os.remove(p)
    c = db.conn()
    with db.write_lock:
        c.execute("UPDATE photos SET deleted=1, srv_at=? WHERE id=?", (db.now_ms(), pid))
        c.execute("DELETE FROM embeddings WHERE photo_id=?", (pid,))
    return {"ok": True}


# ====================================================================== reconocimiento
def _flavors():
    fl = db.rows("SELECT id,name,color,prompt FROM flavors WHERE deleted=0 ORDER BY pos, name")
    for f in fl:
        f["prompts"] = prompts_for(f)
    return fl


def _examples():
    out = {}
    for r in db.conn().execute("SELECT flavor, vec FROM embeddings WHERE model=?", (MODEL_ID,)):
        out.setdefault(r["flavor"], []).append(np.frombuffer(r["vec"], dtype=np.float32))
    return {k: np.stack(v) for k, v in out.items()}


def _need_clip():
    if not rec.ready:
        raise HTTPException(503, "El reconocimiento aún no está listo" if not rec.error else "Reconocimiento no disponible")


@app.post("/api/recognize", dependencies=[Depends(auth)])
def recognize(file: UploadFile = File(...), photo_id: str = Form(None)):
    _need_clip()  # síncrono: FastAPI lo ejecuta en un hilo y el OCR no bloquea las demás peticiones
    data = file.file.read()
    _validate_jpeg(data)
    fl = _flavors()
    if len(fl) < 1:
        raise HTTPException(409, "No hay sabores")
    out = rec.recognize(data, fl, _examples(), TWINS)
    vec = out.pop("vec")
    _desempatar(out, data)
    if photo_id:
        rec.remember(check_id(photo_id), vec)
    out["photo_id"] = photo_id
    log.info("reconocer: %s (%s, brecha %.2f) en %d ms", out["results"][0]["flavor"], out["confidence"], out["gap"], out["ms"])
    return out


def _desempatar(out, data):
    """Original / Zero (M azul) / Zero Sugar (M verde): CLIP casi no las distingue; el OCR busca «ZERO».

    Lee ZERO → una de las dos Zero: «ABSOLUTELY» la delata; si no, la que CLIP ve mejor (el color de la M).
    Lee texto sin ZERO → Original. No lee nada → la que más has contado de ese grupo en 4 semanas."""
    res = out["results"]
    grupo = next((g for g in TWINS if res[0]["flavor"] in g), None)
    if not grupo or not ocr.ready():
        return
    ids = [r["flavor"] for r in res]
    cand = [g for g in ids if g in grupo]  # en el orden de CLIP
    if len(cand) < 2:
        return
    try:
        sabor, txt, ms = ocr.zero_u_original(data)
    except Exception:
        log.exception("OCR falló")
        return
    if sabor == "zero":
        zeros = [g for g in cand if g != "original"]
        sabor = "zero" if ocr.ABSOL_RE.search(txt) or not zeros else zeros[0]
    out["ocr"] = {"flavor": sabor, "text": txt, "ms": ms}
    if sabor is None:
        desde = int(time.time() * 1000) - 28 * 86400 * 1000
        q = ",".join("?" * len(cand))
        n = dict(db.conn().execute(f"SELECT flavor, COUNT(*) FROM entries WHERE deleted=0 AND ts>=? "
                                   f"AND flavor IN ({q}) GROUP BY flavor", (desde, *cand)).fetchall())
        if n:
            sabor = max(cand, key=lambda g: n.get(g, 0))
            out["ocr"]["recent"] = n
    if sabor in cand:
        otro = next(g for g in cand if g != sabor)
        for k, fid in enumerate((sabor, otro)):  # el sabor el 1.º, la gemela más probable el 2.º
            r = next(x for x in res if x["flavor"] == fid)
            res.remove(r)
            res.insert(k, r)
        out["twin"] = otro
        out["confidence"] = "media" if out["ocr"]["flavor"] else "baja"
    out["ms"] += ms


class ConfirmIn(BaseModel):
    photo_id: str
    flavor: str


@app.post("/api/recognize/confirm", dependencies=[Depends(auth)])
def recognize_confirm(body: ConfirmIn):
    _need_clip()
    pid, fid = check_id(body.photo_id), check_id(body.flavor)
    if not db.conn().execute("SELECT 1 FROM flavors WHERE id=? AND deleted=0", (fid,)).fetchone():
        raise HTTPException(404, "Sabor desconocido")
    vec = rec.recall(pid)
    if vec is None:  # no está en memoria: se calcula desde la foto guardada (recorte central)
        path = _photo_path(pid)
        if not os.path.exists(path):
            raise HTTPException(404, "No tengo esa foto ni su reconocimiento reciente")
        crops = rec.crops(Image.open(path))
        vec = rec.encode_images([crops["centro"]])[0]
    c = db.conn()
    with db.write_lock:
        c.execute(
            "INSERT INTO embeddings(photo_id,flavor,vec,model,created_at) VALUES(?,?,?,?,?) "
            "ON CONFLICT(photo_id) DO UPDATE SET flavor=excluded.flavor, vec=excluded.vec, model=excluded.model",
            (pid, fid, np.asarray(vec, dtype=np.float32).tobytes(), MODEL_ID, db.now_ms()))
        c.execute("UPDATE photos SET flavor_confirmed=? WHERE id=?", (fid, pid))
    n = c.execute("SELECT COUNT(*) FROM embeddings WHERE flavor=?", (fid,)).fetchone()[0]
    return {"ok": True, "flavor": fid, "examples": n}


@app.get("/api/recognize/stats", dependencies=[Depends(auth)])
def recognize_stats():
    return {"model": MODEL_ID, "ready": rec.ready, "load_ms": rec.load_ms,
            "examples": {r["flavor"]: r["n"] for r in db.rows("SELECT flavor, COUNT(*) n FROM embeddings GROUP BY flavor")}}


# ====================================================================== exportar
@app.get("/api/export", dependencies=[Depends(auth)])
def export(photos: int = Query(1, ge=0, le=1)):
    data = {
        "app": "psst", "version": 1, "exported_at": db.now_ms(),
        "entries": db.rows(f"SELECT {','.join(ENTRY_COLS)} FROM entries WHERE deleted=0 ORDER BY ts"),
        "flavors": db.rows("SELECT id,name,color,caf,sug,kcal,prompt,pos FROM flavors WHERE deleted=0 ORDER BY pos"),
        "settings": {r["key"]: json.loads(r["value"]) if r["value"] else None for r in db.rows("SELECT key,value FROM settings")},
    }
    stamp = time.strftime("%Y-%m-%d")
    if not photos:
        return JSONResponse(data, headers={"Content-Disposition": f'attachment; filename="psst-{stamp}.json"'})
    tmp = tempfile.NamedTemporaryFile(prefix="psst-export-", suffix=".zip", delete=False, dir=db.DATA)
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as z:  # las fotos ya van comprimidas
        z.writestr("psst.json", json.dumps(data, ensure_ascii=False, indent=1))
        for r in db.rows("SELECT id FROM photos WHERE deleted=0"):
            p = _photo_path(r["id"])
            if os.path.exists(p):
                z.write(p, f"photos/{r['id']}.jpg")
    tmp.close()
    from starlette.background import BackgroundTask
    return FileResponse(tmp.name, media_type="application/zip", filename=f"psst-{stamp}.zip",
                        background=BackgroundTask(os.remove, tmp.name))


# ====================================================================== frontend
@app.middleware("http")
async def headers(request, call_next):
    resp = await call_next(request)
    p = request.url.path
    if p.startswith("/api/"):
        resp.headers.setdefault("Cache-Control", "no-store")
    elif p.endswith(("sw.js", ".html", "/", ".webmanifest")):
        resp.headers["Cache-Control"] = "no-cache"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    return resp


@app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "DELETE"])
def api_404(rest: str):
    raise HTTPException(404, "No existe")


if os.path.isdir(WEB):
    app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
