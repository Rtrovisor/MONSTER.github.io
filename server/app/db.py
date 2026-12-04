"""SQLite: esquema, conexión y utilidades.

Una conexión por hilo (FastAPI ejecuta los endpoints síncronos en un pool de hilos).
WAL permite leer mientras se escribe y hace las copias en caliente seguras.
"""
import json
import os
import sqlite3
import threading
import time

DATA = os.environ.get("PSST_DATA", "/data")
DB_PATH = os.path.join(DATA, "voltio.db")
PHOTOS = os.path.join(DATA, "photos")
THUMBS = os.path.join(DATA, "thumbs")

_local = threading.local()
write_lock = threading.Lock()  # SQLite admite un solo escritor: serializamos las escrituras


def now_ms() -> int:
    return int(time.time() * 1000)


def conn() -> sqlite3.Connection:
    c = getattr(_local, "c", None)
    if c is None:
        c = sqlite3.connect(DB_PATH, timeout=15, isolation_level=None)  # autocommit; transacciones a mano
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("PRAGMA synchronous=NORMAL")
        c.execute("PRAGMA foreign_keys=ON")
        c.execute("PRAGMA busy_timeout=15000")
        _local.c = c
    return c


SCHEMA = """
CREATE TABLE IF NOT EXISTS entries(
  id TEXT PRIMARY KEY, ts INTEGER NOT NULL, flavor TEXT, name TEXT, color TEXT,
  ml INTEGER, price REAL, caf INTEGER, sug REAL, kcal INTEGER, photo_id TEXT,
  updated_at INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0,
  srv_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS entries_ts ON entries(ts);
CREATE INDEX IF NOT EXISTS entries_srv ON entries(srv_at);

CREATE TABLE IF NOT EXISTS flavors(
  id TEXT PRIMARY KEY, name TEXT, color TEXT, caf REAL, sug REAL, kcal REAL,
  prompt TEXT, pos INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0,
  srv_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS flavors_srv ON flavors(srv_at);

CREATE TABLE IF NOT EXISTS photos(
  id TEXT PRIMARY KEY, path TEXT NOT NULL, created_at INTEGER NOT NULL,
  flavor_confirmed TEXT, bytes INTEGER, deleted INTEGER NOT NULL DEFAULT 0,
  srv_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS embeddings(
  photo_id TEXT PRIMARY KEY, flavor TEXT NOT NULL, vec BLOB NOT NULL,
  model TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS embeddings_flavor ON embeddings(flavor);

CREATE TABLE IF NOT EXISTS settings(
  key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER NOT NULL DEFAULT 0,
  srv_at INTEGER NOT NULL DEFAULT 0
);
"""


def init(default_flavors):
    os.makedirs(PHOTOS, exist_ok=True)
    os.makedirs(THUMBS, exist_ok=True)
    c = conn()
    c.executescript(SCHEMA)
    with write_lock:
        if c.execute("SELECT COUNT(*) FROM flavors").fetchone()[0] == 0:
            t = now_ms()
            c.execute("BEGIN")
            for i, f in enumerate(default_flavors):
                c.execute(
                    "INSERT INTO flavors(id,name,color,caf,sug,kcal,prompt,pos,updated_at,deleted,srv_at)"
                    " VALUES(?,?,?,?,?,?,?,?,?,0,?)",
                    (f["id"], f["name"], f["color"], f["caf"], f["sug"], f["kcal"],
                     json.dumps(f["prompts"], ensure_ascii=False), i, 1, t),
                )
            c.execute("COMMIT")
        # Sabores por defecto nuevos en una base ya creada (no revive los borrados: su fila sigue ahí)
        t = now_ms()
        for i, f in enumerate(default_flavors):
            c.execute(
                "INSERT OR IGNORE INTO flavors(id,name,color,caf,sug,kcal,prompt,pos,updated_at,deleted,srv_at)"
                " VALUES(?,?,?,?,?,?,?,?,?,0,?)",
                (f["id"], f["name"], f["color"], f["caf"], f["sug"], f["kcal"],
                 json.dumps(f["prompts"], ensure_ascii=False), i, t, t),
            )
        # Las descripciones de CLIP de los sabores por defecto vienen siempre de sabores.py
        # (la app no deja editarlas): así un cambio en el código llega también a una base ya creada.
        for f in default_flavors:
            c.execute("UPDATE flavors SET prompt=? WHERE id=?", (json.dumps(f["prompts"], ensure_ascii=False), f["id"]))


def rows(sql, args=()):
    return [dict(r) for r in conn().execute(sql, args).fetchall()]
