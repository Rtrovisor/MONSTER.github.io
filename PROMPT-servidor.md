# Prompt para Claude en el servidor (Debian)

Copia todo lo que hay debajo de la línea y pégaselo a Claude Code en tu servidor.

---

Hola. Soy Marcos. Háblame de tú, de forma natural y directa, en español. Me gusta aprender: cuando hagas algo importante (Docker, la API, SQLite, Tailscale), explícame en 1-2 frases qué es y por qué lo haces, sin enrollarte.

## Contexto

Tengo una web app (PWA) llamada **VOLTIO** para contar las latas de bebida energética que me tomo. Está en GitHub: `https://github.com/Rtrovisor/Voltio.github.io` (rama `main`). Ahora mismo es 100 % estática (GitHub Pages):

- `index.html`, `styles.css`, `app.js`, `sw.js` (service worker, caché `voltio-vN`), `manifest.webmanifest`, `icons/`
- Los datos se guardan en el navegador:
  - `localStorage['voltio.v1']` → `{ entries: [...], flavors: [...], settings: {...}, selected }`
  - Cada entrada: `{ id, ts, ml, price, flavor, name, color, caf, sug, kcal, photo }` (`id` lo genera el cliente; `photo` es una clave de IndexedDB o `null`)
  - Fotos en IndexedDB `voltio-photos`, store `photos` (clave → Blob JPEG)
- Funciones: contar +1 por sabor, **contar con foto** (detecta el sabor por color dominante en `detectColor()` de `app.js`), métricas, galería, ajustes de fotos (guardar en la app / copia en el dispositivo / calidad), exportar e importar JSON, animación de entrada.

El problema: la detección por color falla entre latas parecidas (Original y Zero son negras, Ultra White y Ultra Paradise son blancas, los naranjas y dorados se confunden) y las fotos solo viven en el navegador.

## Objetivo

Montar la app **en este servidor**, accesible **solo por mi tailnet de Tailscale** con HTTPS, con:

1. **Backend** con SQLite y fotos en disco (historial sincronizado, sin límite de espacio, copias de seguridad).
2. **Reconocimiento de la lata con CLIP** en CPU (zero-shot desde el primer día + aprendizaje con las fotos que yo confirme).
3. **Frontend** adaptado para usar el servidor, pero que **siga funcionando sin él** (GitHub Pages y modo sin conexión).

## Paso 0: revisa antes de tocar nada

- Mira el sistema y dame un resumen corto: versión de Debian, CPU (`nproc`), RAM (`free -h`), disco libre, si hay Docker y Docker Compose, si hay nginx o Caddy, `tailscale status` y `tailscale serve status`, y qué puertos están en uso (`ss -tlnp`).
- **Ya tengo otras webs en este servidor: no las rompas.** No cambies configuraciones de nginx, Caddy o `tailscale serve` que ya existan sin enseñarme antes el cambio y que yo te diga que sí.
- **Pídeme permiso antes de**: instalar paquetes del sistema (apt), instalar Docker, abrir puertos, crear servicios de systemd o tareas de cron.
- **No expongas nada a internet público.** Solo localhost y la tailnet.
- Si hay menos de 3 GB de RAM libre, avísame antes de usar CLIP y propón una alternativa más ligera.

## Arquitectura

- **Docker Compose** si hay Docker (o si acepto instalarlo). Si no, un venv de Python con un servicio de systemd.
- **Backend: Python + FastAPI + Uvicorn**, que también sirve el frontend estático.
- **SQLite** en un volumen, por ejemplo `./data/voltio.db`, y las fotos en `./data/photos/`. Activa el modo WAL.
- Escucha solo en `127.0.0.1:<puerto libre>` y publícalo en la tailnet con HTTPS mediante `tailscale serve` (la cámara y el service worker exigen HTTPS). Si `tailscale serve` ya se usa para otra web, propón una ruta (`/voltio`) u otro puerto HTTPS **sin pisar lo existente**, y la app tiene que funcionar bajo esa ruta: usa rutas relativas.
- Autenticación: un token sencillo en `.env` (cabecera `Authorization: Bearer`), que la app pide una vez en Ajustes. Aunque esté detrás de Tailscale, por si acaso.

### Tablas SQLite (orientativo)

- `entries(id TEXT PK, ts INTEGER, flavor TEXT, name TEXT, color TEXT, ml INTEGER, price REAL, caf INTEGER, sug REAL, kcal INTEGER, photo_id TEXT NULL, updated_at INTEGER, deleted INTEGER DEFAULT 0)`
- `flavors(id TEXT PK, name, color, caf, sug, kcal, prompt TEXT, updated_at, deleted)`
- `photos(id TEXT PK, path, created_at, flavor_confirmed TEXT NULL)`
- `embeddings(photo_id TEXT PK, flavor TEXT, vec BLOB)`: vectores de CLIP de las fotos confirmadas
- `settings(key PK, value)`

### API

- `GET /api/health`
- `GET /api/sync?since=<ms>` y `POST /api/sync`: sincronización por `updated_at`, con borrados como lápidas (`deleted=1`). Gana el último cambio.
- `POST /api/photos` (subir JPEG), `GET /api/photos/{id}`, `DELETE /api/photos/{id}`
- `POST /api/recognize` (imagen) → lista de sabores ordenada con puntuación y confianza
- `POST /api/recognize/confirm` → `{photo_id, flavor}`: guarda el embedding como ejemplo de ese sabor
- `GET /api/export` → JSON + zip de fotos

## Reconocimiento (lo importante)

- **open_clip**, modelo `ViT-B-32` con pesos `laion2b_s34b_b79k`, en CPU. Instala **torch CPU** (índice `https://download.pytorch.org/whl/cpu`) para que la imagen no pese gigas de CUDA. Carga el modelo una vez al arrancar y guarda los pesos en un volumen para no descargarlos en cada build.
- **Zero-shot**: cada sabor tiene un `prompt` descriptivo (ej. "a photo of a black Monster Energy Zero Sugar can"). Antes de escribirlos, **busca en internet cómo es de verdad cada lata** (color de fondo, color del logo, texto visible) y **corrige también los colores por defecto de `DEFAULT_FLAVORS` en `app.js`** si no son reales (sospecho que Mango Loco no es naranja). Usa varias frases por sabor y promedia sus embeddings.
- **Few-shot**: cuando confirmo un sabor en la app, guarda el embedding de esa foto. Puntuación final = mezcla de similitud zero-shot + similitud kNN con mis ejemplos. Cuantos más ejemplos tenga un sabor, más peso tiene el kNN.
- Recorta el centro de la imagen (la lata suele estar centrada) y prueba también la imagen entera; quédate con la mejor puntuación.
- Devuelve la confianza (alta / media / baja) según la distancia entre el 1.º y el 2.º sabor.
- **Prueba el reconocimiento** con unas cuantas fotos reales de latas que encuentres en internet (solo para probar, no las guardes en el repo) y dime qué tal acierta, sobre todo con los pares difíciles: Original/Zero, Ultra White/Paradise y los naranjas y dorados.
- (Opcional, fase 2: OCR con PaddleOCR para desempatar por texto. No lo hagas sin preguntarme.)

## Cambios en el frontend

- **Mantén el diseño y todo lo que ya funciona.** Solo añade.
- En Ajustes, una sección **"Servidor"**: URL (vacía = modo local como ahora), token, botón "Probar conexión", estado (conectado / sin conexión / pendientes de subir) y botón **"Subir mis datos locales al servidor"**, que migra `localStorage` + IndexedDB sin duplicar (los `id` ya son únicos).
- Si hay servidor configurado:
  - Las entradas y fotos se guardan en local **y** se sincronizan. Si no hay conexión, se quedan en una cola y se suben al volver.
  - "Contar con foto" usa `/api/recognize`. Si falla o tarda más de 4 s, se usa `detectColor()` como ahora.
  - Al confirmar, llama a `/recognize/confirm` para que aprenda.
  - La galería carga las fotos del servidor.
- Si **no** hay servidor configurado, la app se comporta exactamente igual que ahora. La versión de GitHub Pages no se puede romper.
- Sube la versión de caché del `sw.js` y que el service worker **no** cachee las llamadas a `/api/`.

## Nombre nuevo (antes de rediseñar)

"VOLTIO" no me acaba de convencer. Propónme **6-8 nombres** originales, cortos y con gancho (que no sean nombres ni marcas de bebidas reales), cada uno con una frase de por qué encaja y una idea de logo. **Espera a que elija** antes de aplicarlo.

Cuando elija:
- Cámbialo en todas partes: `<title>`, cabecera, pantalla de arranque, `manifest.webmanifest` (`name`, `short_name`), iconos (regenéralos con el logo nuevo, en PNG 192/512/maskable/apple-touch y SVG), textos de la app, README y nombres de archivos exportados.
- **No pierdas datos**: la app guarda en `localStorage['voltio.v1']` y en IndexedDB `voltio-photos`. Si cambias esas claves, haz una migración que lea las antiguas y las pase a las nuevas. Lo más seguro es dejar las claves internas como están.
- Sube la versión de caché del `sw.js`.
- Ojo: si en algún momento hay que renombrar el repo, avísame tú; no lo hagas.

## Rediseño: más maximalista

La web está bien, pero la quiero **más maximalista**: ahora es demasiado minimalista (fondo oscuro, tarjetas de cristal, poco elemento gráfico). Quiero que tenga mucha más personalidad y energía, sin perder usabilidad en el móvil. Ideas por las que tirar (elige y combina con criterio, que quede cohesionado y no un batiburrillo):

- **Tipografía protagonista**: números y titulares enormes, mezcla de 2-3 tipografías con carácter (display condensada, otra ancha o pesada, una mono para datos), texto rotado o en vertical en los bordes, contorno (`-webkit-text-stroke`) combinado con relleno.
- **Más color y capas**: paleta más amplia y saturada, colores en bloques sólidos además de degradados, patrones (rayas, puntos, cuadrículas, ruido, halftone), formas grandes de fondo que se solapen, sombras duras desplazadas tipo neobrutalista y bordes gruesos.
- **Elementos gráficos**: pegatinas y sellos rotados ("+1", "RÉCORD", "RACHA 🔥"), cintas de texto en movimiento (marquee) con datos ("640 MG HOY · 4 LATAS · RACHA 4 DÍAS…"), iconos y formas decorativas, la lata dibujada a lo grande en la pantalla principal llenándose según las latas o la cafeína.
- **Movimiento**: más microanimaciones al contar (explosión más grande, sacudida, número que "rebota"), transiciones entre pestañas con más carácter, y una pantalla de arranque acorde al nuevo estilo.
- **Métricas con más impacto**: KPIs como bloques de color grandes, el dato principal gigante, gráficas más gruesas y vistosas (pero legibles: ejes y etiquetas claros, tooltip al tocar, tabla accesible como ahora).
- Mantén: buena legibilidad (contraste suficiente en textos), botones grandes y cómodos con el pulgar, `prefers-reduced-motion` respetado, todas las funciones actuales.

**Dirección elegida: maximalismo street / grafiti.** Esa estética de lata energética callejera, pero **original**:
- Tipografías de grafiti y calle (Google Fonts, por ejemplo: *Rubik Spray Paint*, *Rubik Wet Paint*, *Sedgwick Ave Display*, *Permanent Marker*, *Bangers*, *Anton*; elige 2-3 que combinen y comprueba que los números se leen bien).
- Texturas de spray, chorretones (drips), salpicaduras, stencil, pósters pegados (wheatpaste), cinta americana, pegatinas despegándose, fondo de pared, hormigón o ladrillo sutil, tags garabateados de fondo y trazos de rotulador subrayando datos.
- Colores saturados y ácidos en bloques, con contraste fuerte.
- **Límite legal y de estilo**: nada de copiar la identidad de Monster ni de ninguna marca. Sin garras ni marcas de arañazo tipo logo, sin su tipografía, sin el combo negro + verde neón como identidad principal, sin sus lemas. Inspiración en la cultura del grafiti, no en una marca concreta.

**Importante: originalidad y criterio, no un catálogo.** Todo lo de arriba es inspiración, **no una lista que haya que meter entera**. No quiero un collage de tópicos callejeros con spray, drips y pegatinas por todas partes. Quiero que **aportes tu propia idea**: un concepto visual con personalidad propia que se reconozca a la primera, elementos que no sean los típicos del género y algún detalle inesperado que sea la firma de la app. Usa pocos recursos y bien elegidos, con jerarquía clara. Lo importante (el número de hoy y el botón de +1) tiene que destacar por encima de la decoración. Si algo no aporta, fuera. En cada propuesta dime cuál es la idea central y qué la hace distinta.

Antes de rediseñar todo, hazme **2 propuestas de dirección visual** en una frase cada una (paleta + tipografías + elementos clave). Puedes acompañarlas de una captura de prueba de la pantalla principal con cada una (Playwright con emulación de móvil). Luego aplica la que elija a **todas** las pantallas (Contar, Métricas, Galería, Ajustes, hoja de foto, visor, pantalla de arranque). Al terminar, mándame capturas de cada pantalla en móvil.

## Revisión general

Revisa también todo lo que hay en el repo con ojo crítico (código, textos, valores por defecto de los sabores, accesibilidad, rendimiento en móvil) y dime qué mejorarías. Arregla los fallos claros; las mejoras de gusto o grandes, pregúntamelas antes.

## Orden de trabajo

1. Paso 0 (revisar el servidor) → resumen.
2. Propuestas de nombre y de dirección visual → espero mi elección.
3. Backend + reconocimiento + sincronización.
4. Nombre nuevo + rediseño maximalista del frontend (sobre la versión ya conectada al servidor).
5. Copias de seguridad, pruebas, capturas e informe final.

## Copias de seguridad

- Un script `backup.sh` que copie `voltio.db` (con `sqlite3 .backup` o la API de backup de Python, no `cp` en caliente) y `photos/` a una carpeta de copias con fecha, guardando las de 14 días. Propón ejecutarlo a diario con cron o un timer de systemd (pregúntame antes de activarlo).

## Git

- Trabaja en una rama nueva `servidor` del repo `Rtrovisor/Voltio.github.io`. Haz commits claros. **No hagas merge a `main` ni push forzado sin preguntarme.**
- Nada de secretos en el repo: `.env` va en `.gitignore`, y deja un `.env.example`.

## Al terminar, dame

1. La URL de Tailscale para abrirla en el móvil y cómo instalarla como app.
2. Resultado de las pruebas: `health`, sincronización y precisión del reconocimiento con las latas de prueba.
3. Cuánta RAM gasta en reposo y al reconocer.
4. Cómo **actualizar** (`git pull` + `docker compose up -d --build` o lo que toque), cómo ver los logs y cómo restaurar una copia.
5. Una mini guía para trastear con la base de datos: cómo abrir `voltio.db` con `sqlite3` y 3 o 4 consultas útiles de ejemplo (latas por mes, sabor favorito, hora punta, cafeína por semana), explicadas en una línea cada una.
