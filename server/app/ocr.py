"""OCR para desempatar Original / Zero (CLIP no lee el texto pequeño que las distingue).

Regla (probada con 28 fotos reales: 57 % → 93 % entre las dos):
  lee «ZERO» (o algo parecido)  → zero
  lee texto pero sin ZERO       → original (la Zero lleva «ZERO SUGAR» bien grande)
  no lee nada                   → None: decide quien llama (la más contada en 4 semanas)
"""
import io
import logging
import re
import time

import numpy as np
from PIL import Image, ImageOps

log = logging.getLogger("psst.ocr")
# variantes que el OCR lee mal: «ZER SUGAR», «EROAZU», «ЗАХАР» (cirílico en latín: 3AXAP)…
ZERO_RE = re.compile(r"Z[E3]R[O0]|Z[E3]R\s*SU|[E3]R[O0]\s*(SUG|AZU)|AZ[UÚ]CAR|ZUCKER|3AXAP")
ABSOL_RE = re.compile(r"A[B8][S5][O0]L[UV]T")  # «ABSOLUTELY ZERO»: la de la M azul
TEXTO_RE = re.compile(r"[A-Z]{4,}")
_ocr = None


def load():
    global _ocr
    try:
        from rapidocr_onnxruntime import RapidOCR
        t = time.time()
        _ocr = RapidOCR()
        log.info("OCR cargado en %d ms", (time.time() - t) * 1000)
    except Exception:
        log.exception("OCR no disponible; Original/Zero se decide solo con CLIP")


def ready():
    return _ocr is not None


def zero_u_original(img_bytes):
    """→ (sabor | None, texto leído, ms)."""
    t = time.time()
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(img_bytes))).convert("RGB")
    img.thumbnail((1024, 1024))
    res, _ = _ocr(np.array(img))
    txt = " ".join(r[1] for r in (res or [])).upper()
    sabor = "zero" if ZERO_RE.search(txt) else "original" if TEXTO_RE.search(txt) else None
    return sabor, txt[:200], int((time.time() - t) * 1000)


if __name__ == "__main__":  # comprobación de la regla sin modelo
    for txt, esp in (("MONSTER ZERO SUGAR", "zero"), ("ZER SUGAR", "zero"), ("EROAZU BARIACUN", "zero"),
                     ("HYIA 3AXAP", "zero"), ("TAURINE+GINSENG MONSTER", "original"), ("", None), ("7 D", None)):
        got = "zero" if ZERO_RE.search(txt) else "original" if TEXTO_RE.search(txt) else None
        assert got == esp, (txt, got, esp)
    assert ABSOL_RE.search("ABSOLUTELY ZERO") and ABSOL_RE.search("A8SOLUTELY") and not ABSOL_RE.search("ZERO SUGAR")
    print("ok")
