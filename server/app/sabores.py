"""Sabores por defecto: colores reales de la lata y descripciones para CLIP.

`color` es el color dominante del cuerpo de la lata (lo usa la app para el punto del sabor y
para la detección por color cuando no hay servidor). `prompts` describe lo que se ve en la foto:
color de fondo, color del logo y textos visibles. Valores nutricionales por 100 ml (versión UE).
Descripciones y colores de las latas que se venden en España (fichas de Alcampo, Mercadona y Eroski,
y Open Food Facts solo con productos vendidos en España; revisión del 03-12-2026). La «Zero» es la
Absolutely Zero (negra con la M azul). La Zero Sugar (negra con la M verde y franja verde) es otro sabor,
casi igual que la Original: entre las tres decide el OCR (ver main._desempatar).
"""

DEFAULT_FLAVORS = [
    {"id": "original", "name": "Original", "color": "#1b1d1c", "caf": 32, "sug": 11, "kcal": 47, "prompts": [
        "a black Monster Energy can with a neon green claw M logo",
        "the classic green Monster Energy drink in a black can",
        "a black energy drink can with green claw marks and the words Monster Energy",
    ]},
    {"id": "zero", "name": "Zero", "color": "#16222e", "caf": 32, "sug": 0, "kcal": 2, "prompts": [
        "a black Monster Energy Absolutely Zero can with a light blue claw M logo",
        "a black energy drink can with a sky blue claw M and a light blue band reading absolutely zero",
        "a black Monster can with a blue claw M, Absolutely Zero",
    ]},
    {"id": "zero-sugar", "name": "Zero Sugar", "color": "#1c1f1c", "caf": 32, "sug": 0, "kcal": 2, "prompts": [
        "a black Monster Energy Zero Sugar can with a green claw M logo and a green band reading zero sugar",
        "a black energy drink can with green claw marks and a bright green stripe, zero sugar",
        "a black Monster can with a green claw M, Zero Sugar",
    ]},
    {"id": "ultra-white", "name": "Ultra White", "color": "#e9eaec", "caf": 32, "sug": 0, "kcal": 2, "prompts": [
        "a white Monster Energy Ultra can with a silver grey claw M logo",
        "a white energy drink can with a grey claw M, light blue energy text and the word ultra",
        "a pearl white Monster Ultra can, zero azucar",
    ]},
    {"id": "ultra-paradise", "name": "Ultra Paradise", "color": "#8cc63f", "caf": 32, "sug": 0, "kcal": 2, "prompts": [
        "a lime green Monster Energy Ultra Paradise can with a silver claw M logo",
        "a bright green Monster Ultra can with a white silver claw",
        "a light green energy drink can with a silver claw M, kiwi lime flavor",
    ]},
    {"id": "mango-loco", "name": "Mango Loco", "color": "#3fb7e0", "caf": 32, "sug": 12, "kcal": 50, "prompts": [
        "a sky blue Juiced Monster Mango Loco can with an orange claw M logo",
        "a light blue energy drink can with an orange claw and colorful day of the dead skulls",
        "a turquoise blue can with orange claw marks and the words Juiced Mango Loco",
    ]},
    {"id": "pipeline", "name": "Pipeline Punch", "color": "#f0708a", "caf": 32, "sug": 11, "kcal": 47, "prompts": [
        "a pink Monster Pipeline Punch can with a dark claw logo",
        "a salmon pink Juiced Monster can, Pipeline Punch",
        "a pink energy drink can with a black claw M and tropical flowers",
    ]},
    {"id": "khaotic", "name": "Khaotic", "color": "#f08a2c", "caf": 32, "sug": 11, "kcal": 47, "prompts": [
        "an orange Monster Khaotic can with a turquoise claw logo",
        "an orange Juiced Monster can with a teal claw M",
        "a bright orange energy drink can with turquoise graffiti lettering",
    ]},
    {"id": "ultra-gold", "name": "Ultra Gold", "color": "#f0c450", "caf": 32, "sug": 0, "kcal": 2, "prompts": [
        "a pale golden yellow Monster Energy Ultra Golden Pineapple can with a white claw M logo",
        "a light gold energy drink can with a white claw M, pineapple flavor",
        "a yellow gold Monster Ultra can",
    ]},
    {"id": "ultra-violet", "name": "Ultra Violet", "color": "#6a4bc4", "caf": 32, "sug": 0, "kcal": 2, "prompts": [
        "a purple Monster Energy Ultra Violet can with a silver claw",
        "a violet energy drink can with a white claw M",
        "a deep purple Monster Ultra can",
    ]},
    {"id": "ultra-blue", "name": "Ultra Blue", "color": "#4f9fe0", "caf": 32, "sug": 0, "kcal": 2, "prompts": [
        "a blue Monster Energy Ultra Blue can with a silver claw",
        "a light blue energy drink can with a white claw M",
        "a medium blue Monster Ultra can",
    ]},
    {"id": "ultra-red", "name": "Ultra Red", "color": "#da3a44", "caf": 32, "sug": 0, "kcal": 2, "prompts": [
        "a red Monster Energy Ultra Red can with a silver claw M logo",
        "a bright red energy drink can with a white silver claw M and the words ultra red",
        "a red Monster Ultra can, zero azucar",
    ]},
]

# Latas casi idénticas en foto (solo cambia un texto pequeño). El reconocimiento no da confianza
# alta entre ellas hasta tener ejemplos tuyos de las dos, y la app te pregunta cuál es.
TWINS = [("original", "zero", "zero-sugar")]

COLOR_NAMES = [  # para generar una descripción si un sabor nuevo no trae prompt
    ("black", (25, 25, 25)), ("white", (235, 235, 235)), ("grey", (128, 128, 128)), ("silver", (190, 190, 195)),
    ("red", (210, 40, 50)), ("pink", (240, 90, 160)), ("orange", (245, 125, 30)), ("gold", (210, 165, 50)),
    ("yellow", (245, 215, 40)), ("green", (60, 170, 70)), ("light green", (180, 225, 150)),
    ("blue", (30, 110, 210)), ("light blue", (110, 180, 230)), ("turquoise", (40, 180, 190)),
    ("purple", (115, 70, 185)), ("brown", (120, 80, 40)),
]


def color_name(hexcolor):
    try:
        h = hexcolor.lstrip("#")
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    except Exception:
        return ""
    return min(COLOR_NAMES, key=lambda c: sum((a - b) ** 2 for a, b in zip(c[1], (r, g, b))))[0]


def prompts_for(flavor):
    """Descripciones de un sabor: las guardadas o unas genéricas a partir del nombre y el color."""
    import json
    p = flavor.get("prompt")
    if p:
        try:
            v = json.loads(p)
            if isinstance(v, list) and v:
                return [str(x) for x in v]
        except Exception:
            return [x.strip() for x in p.split("\n") if x.strip()]
    c = color_name(flavor.get("color") or "")
    n = flavor.get("name") or flavor["id"]
    return [f"a {c} {n} energy drink can".replace("  ", " "), f"a {c} Monster {n} can".replace("  ", " ")]
