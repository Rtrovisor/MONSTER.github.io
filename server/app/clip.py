"""Reconocimiento de la lata con CLIP (open_clip ViT-B-32, laion2b_s34b_b79k) en CPU.

CLIP convierte imágenes y frases en vectores del mismo espacio: si una foto se parece a una
descripción, sus vectores apuntan en la misma dirección (similitud coseno alta).

- Zero-shot: cada sabor tiene varias descripciones; se promedian sus vectores.
- Few-shot: las fotos que confirmas se guardan como ejemplos (kNN). Cuantos más ejemplos tiene
  un sabor, más pesa su parecido con ellos.
- Se puntúan la imagen entera y dos recortes centrales y se promedia (en las pruebas acierta algo
  más que quedarse con el mejor recorte).
"""
import hashlib
import io
import json
import logging
import os
import threading
import time
from collections import OrderedDict

import numpy as np
from PIL import Image, ImageOps

log = logging.getLogger("psst.clip")

MODEL = "ViT-B-32"
PRETRAINED = "laion2b_s34b_b79k"
MODEL_ID = f"{MODEL}/{PRETRAINED}"

TEMPLATES = [
    "a photo of {}.",
    "a close-up photo of {}.",
    "a photo of {} on a table.",
    "a photo of {} held in a hand.",
    "a blurry phone photo of {}.",
]

# Parámetros (ajustados con 136 fotos reales de Open Food Facts, ver informe)
ZS_SCALE = 100.0   # escala de logits de CLIP para la parte zero-shot
TIP_ALPHA = 1.0    # peso de los ejemplos (estilo Tip-Adapter): crece con sqrt(nº de ejemplos)
TIP_BETA = 5.5     # nitidez de la afinidad con cada ejemplo
GAP_ALTA = 0.50    # distancia 1.º-2.º para confianza alta
GAP_MEDIA = 0.20
TWIN_EXAMPLES = 20 # ejemplos por gemela para fiarse (con 5, CLIP ya las confundía con confianza alta)


def _softmax(x):
    x = x - x.max()
    e = np.exp(x)
    return e / e.sum()


class Reconocedor:
    def __init__(self, threads=3, cache_dir="/models"):
        self.threads = threads
        self.cache_dir = cache_dir
        self.loaded = False   # modelo en memoria
        self.ready = False    # modelo + vectores de los sabores calculados (lo marca main)
        self.error = None
        self.lock = threading.Lock()
        self._text_cache = {}          # hash de frases -> vector
        self._recent = OrderedDict()   # photo_id -> {"vec": best crop vector}
        self.load_ms = None

    # ------------------------------------------------------------------ carga
    def load(self):
        t = time.time()
        try:
            import torch
            import open_clip
            torch.set_num_threads(self.threads)
            self.torch = torch
            self.model, _, self.preprocess = open_clip.create_model_and_transforms(
                MODEL, pretrained=PRETRAINED, cache_dir=self.cache_dir)
            self.model.eval()
            self.tokenizer = open_clip.get_tokenizer(MODEL)
            self.loaded = True
            self._load_disk_cache()
            self.load_ms = int((time.time() - t) * 1000)
            log.info("CLIP cargado en %d ms", self.load_ms)
        except Exception as e:  # el resto de la app sigue funcionando sin reconocimiento
            self.error = repr(e)
            log.exception("No se pudo cargar CLIP")

    # ------------------------------------------------------------------ vectores
    def _encode_texts(self, texts):
        with self.lock, self.torch.no_grad():
            tok = self.tokenizer(texts)
            v = self.model.encode_text(tok).float()
            v = v / v.norm(dim=-1, keepdim=True)
            return v.numpy()

    def _cache_file(self):
        return os.path.join(self.cache_dir, "psst-textvec.json")

    def _load_disk_cache(self):
        try:
            d = json.load(open(self._cache_file()))
            if d.get("model") == MODEL_ID:
                self._text_cache.update({k: np.array(v, dtype=np.float32) for k, v in d["vec"].items()})
        except (OSError, ValueError, KeyError):
            pass

    def _save_disk_cache(self):
        try:
            tmp = self._cache_file() + ".tmp"
            json.dump({"model": MODEL_ID, "vec": {k: v.tolist() for k, v in self._text_cache.items()}}, open(tmp, "w"))
            os.replace(tmp, self._cache_file())
        except OSError:
            log.warning("No pude guardar la caché de vectores de texto")

    def flavor_vector(self, prompts):
        key = hashlib.sha1(json.dumps([TEMPLATES, prompts], ensure_ascii=False).encode()).hexdigest()
        v = self._text_cache.get(key)
        if v is None:
            texts = [tpl.format(p) for p in prompts for tpl in TEMPLATES]
            v = self._encode_texts(texts).mean(axis=0)
            v = (v / np.linalg.norm(v)).astype(np.float32)
            self._text_cache[key] = v
            self._save_disk_cache()
        return v

    @staticmethod
    def crops(img):
        """Imagen entera (con bandas para que quepa todo) y dos recortes centrados."""
        img = ImageOps.exif_transpose(img).convert("RGB")
        w, h = img.size
        s = max(w, h)
        full = Image.new("RGB", (s, s), (127, 127, 127))
        full.paste(img, ((s - w) // 2, (s - h) // 2))
        out = {"entera": full}
        m = min(w, h)
        for name, frac in (("centro", 0.75), ("centro-cerca", 0.5)):
            c = int(m * frac)
            l, t = (w - c) // 2, (h - c) // 2
            out[name] = img.crop((l, t, l + c, t + c))
        return out

    def encode_images(self, imgs):
        with self.lock, self.torch.no_grad():
            x = self.torch.stack([self.preprocess(i) for i in imgs])
            v = self.model.encode_image(x).float()
            v = v / v.norm(dim=-1, keepdim=True)
            return v.numpy()

    # ------------------------------------------------------------------ puntuación
    def score(self, vec, flavors, examples):
        """Logit = zero-shot + afinidad con tus ejemplos confirmados (Tip-Adapter).

        vec: vector de la imagen. flavors: [{id,name,prompts}]. examples: {flavor: matriz (n, d)}.
        Cada ejemplo suma exp(-beta*(1-similitud)); dividir por sqrt(n) hace que más ejemplos
        pesen más sin que un sabor con muchas fotos se coma a los demás.
        """
        T = np.stack([self.flavor_vector(f["prompts"]) for f in flavors])
        zs = T @ vec
        logit = ZS_SCALE * zs
        knn = np.full(len(flavors), np.nan)
        n = np.zeros(len(flavors), dtype=int)
        for i, f in enumerate(flavors):
            E = examples.get(f["id"])
            if E is not None and len(E):
                sims = E @ vec
                logit[i] += TIP_ALPHA * np.exp(-TIP_BETA * (1 - sims)).sum() / np.sqrt(len(E))
                knn[i] = float(sims.max())
                n[i] = len(E)
        return _softmax(logit), zs, knn, n

    def recognize(self, img_bytes, flavors, examples, twins=()):
        """Promedia la puntuación de la imagen entera y dos recortes centrales."""
        t0 = time.time()
        img = Image.open(io.BytesIO(img_bytes))
        cr = self.crops(img)
        names = list(cr)
        V = self.encode_images([cr[k] for k in names])
        parts = [self.score(v, flavors, examples) for v in V]
        s = np.mean([p[0] for p in parts], axis=0)
        zs = np.mean([p[1] for p in parts], axis=0)
        knn = np.nanmax(np.stack([p[2] for p in parts]), axis=0) if any((~np.isnan(p[2])).any() for p in parts) else parts[0][2]
        n = parts[0][3]
        order = np.argsort(-s)
        gap = float(s[order[0]] - (s[order[1]] if len(order) > 1 else 0))
        conf = "alta" if gap >= GAP_ALTA else "media" if gap >= GAP_MEDIA else "baja"
        ids = [f["id"] for f in flavors]
        top = ids[order[0]]
        twin = None
        for group in twins:  # latas casi idénticas: CLIP no lee el texto pequeño que las distingue
            if top in group:
                others = [g for g in group if g != top and g in ids]
                if others and min(n[ids.index(g)] for g in group if g in ids) < TWIN_EXAMPLES:
                    twin = others[0]
                    conf = "baja" if conf != "alta" else "media"
        res = [{
            "flavor": ids[i], "name": flavors[i]["name"], "score": round(float(s[i]), 4),
            "zero_shot": round(float(zs[i]), 4),
            "knn": None if np.isnan(knn[i]) else round(float(knn[i]), 4),
            "examples": int(n[i]),
        } for i in order]
        vec = V[names.index("centro")]
        return {"results": res, "confidence": conf, "gap": round(gap, 4), "twin": twin,
                "ms": int((time.time() - t0) * 1000), "vec": vec}

    # ------------------------------------------------------------------ memoria corta
    def remember(self, photo_id, vec):
        self._recent[photo_id] = vec
        self._recent.move_to_end(photo_id)
        while len(self._recent) > 64:
            self._recent.popitem(last=False)

    def recall(self, photo_id):
        return self._recent.get(photo_id)
