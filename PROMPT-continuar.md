# Prompt para continuar con PSST en otra sesión de Claude Code

Copia todo lo que hay debajo de la línea y pégalo en la nueva sesión (en el servidor `zero`, o en una que llegue por `ssh zero`).

---

Hola, soy Marcos. Háblame de tú, de forma natural y directa, en español. Me gusta aprender: cuando hagas algo importante, explícame en 1-2 frases qué es y por qué, sin enrollarte.

Vienes a **continuar un trabajo a medias** de otra sesión de Claude. Antes de hacer nada, ponte al día leyendo:

1. `~/CLAUDE.md` (resumen del servidor que escribió la sesión anterior)
2. `~/psst/PENDIENTE_MARCOS.md`, si existe, y cualquier nota en `~/psst/`
3. El repo `~/psst/repo` (rama `servidor`): `git log --oneline -20`, `git status` y el `README`
4. `PROMPT-servidor.md` en el repo (rama `claude/charming-babbage-qkkx1q`): es el encargo original completo y sigue valiendo, salvo lo que cambie aquí abajo.

Luego dame un resumen de 5-8 líneas de dónde estamos y confírmame lo siguiente que vas a hacer.

## Qué es

**PSST** (antes VOLTIO): una PWA privada para contar las latas de Monster que me tomo. Es solo para mí y solo por Tailscale, así que no hace falta ser estricto con marcas ni nombres de bebidas. Aun así, el diseño lo quiero original porque me gusta así.

- Repo: `Rtrovisor/PSST` (**privado**). El trabajo está en la rama `servidor`. **No hagas merge a `main` ni push forzado sin preguntarme.** El push va por la deploy key (alias SSH `github-voltio`, clave `~/.ssh/voltio_deploy`).
- GitHub Pages ya no sirve (repo privado). La app vive solo en el servidor.

## Estado actual (hecho y funcionando)

- Contenedor Docker `psst`: FastAPI + SQLite (WAL) + CLIP ViT-B-32 en CPU. Escucha solo en `127.0.0.1:8770` (no hay cortafuegos: **nunca publiques en 0.0.0.0**).
- `tailscale serve`: `https://zero.taile0b2f3.ts.net:8443` → `127.0.0.1:8770`. La ruta `/` (443) es de **Claudia** (→ 127.0.0.1:8766): no la toques.
- Token en `~/psst/repo/.env` (`PSST_TOKEN`). No lo escribas nunca en el chat.
- Sincronización con `updated_at` y lápidas, cola sin conexión y vuelta a la detección por color si el servidor no responde: probado con Playwright en dos móviles simulados.
- Ya he conectado mi PC principal y he subido mis datos ("Conectado · todo subido"). El iPhone lo configuraré después.
- Reconocimiento con 136 fotos reales de Open Food Facts: 86,8 % de acierto a la primera, 95,2 % sin contar la Zero, y 100 % en las de confianza "alta". Tarda unos 0,5 s y gasta unos 0,9-1,1 GB de RAM.
- Colores reales de los sabores ya corregidos en la app (Mango Loco turquesa, Original y Zero negras, Ultra Paradise verde lima…).

## En lo que estaba la sesión anterior cuando se cortó

1. **Maquetas A y B**: copiándolas para servirlas en `https://zero.taile0b2f3.ts.net:8443/maquetas/` y que yo las vea en el iPhone. Los archivos están en `~/psst/maquetas/` (`a.html`, `b.html`) y/o `~/Imágenes/psst-maquetas/`. Termina esto lo primero y dame el enlace.
2. **IP de la red local del servidor**: averíguala (interfaz de la LAN, no la de Tailscale ni la de Docker) y dime cuál es y la MAC, para que reserve esa IP en el router.
3. **OCR para Original/Zero con RapidOCR**, probado en un contenedor desechable: lee «ZERO» en 10 de 12 latas Zero, tarda 0,6-1,5 s y gasta unos 350 MB más de RAM. Una foto etiquetada «Original» daba «ZERO SUGAR» y estabas comprobando si la etiqueta de Open Food Facts está mal. Termina esa comprobación, corrige la etiqueta si toca, y dame el acierto antes y después.

## Decisiones ya tomadas

- **Nombre: PSST.** No hace falta comprobar si coincide con ninguna bebida. Aplícalo en el rediseño (título, cabecera, pantalla de arranque, manifest, iconos, textos). **No pierdas datos**: deja las claves internas (`localStorage['voltio.v1']`, IndexedDB `voltio-photos`) o migra las antiguas a las nuevas.
- **OCR: sí.** Casi siempre tomo **Zero**, aunque varío. Actívalo solo cuando el top-2 sea Original/Zero, buscando «ZERO» (y variantes que lea mal) en la parte de arriba de la lata. Si no lee nada claro, propón la que más haya contado de las dos en las últimas 4 semanas.
- **Precio**: casi siempre pago **2 €**.
  - Pon 2 € como precio por defecto.
  - Actualiza a 2 € todas las latas ya guardadas, con `updated_at` nuevo para que se sincronice a todos los dispositivos (no a mano sin actualizar la marca de tiempo).
  - Para el 10 % de veces que cuesta otra cosa: que pueda cambiar el precio de una lata concreta desde la hoja de «Contar con foto» y desde el registro.
- **nginx / puerto 443**: sí al arreglo. nginx escucha en el 443 de todas las IPs y le quita el 443 a Tailscale por IPv4 (pasa desde el 28-11, con unos 15 000 avisos en el log de tailscaled). Que escuche solo en la IP de la LAN. **Primero enséñame el cambio exacto** y espera a que haya reservado la IP en el router. Antes de recargar, `nginx -t`. Después comprueba Claudia por la tailnet (IPv4) y dime cómo pruebo Nextcloud desde fuera (con datos móviles).
- **Grupo docker**: la sesión anterior vio en `PENDIENTE_MARCOS.md` que el 29-11 se quitó a `zero` del grupo docker **a propósito**, y hoy se volvió a meter. Explícame por qué se quitó, si hay una forma de evitarlo (por ejemplo, Docker rootless o comandos concretos con sudo) y qué me recomiendas. No cambies nada sin preguntar.

## Pendiente de mí

- Elegir estilo **A (la pared del recuento)** o **B (póster riso)** cuando vea las maquetas en el iPhone.
- Reservar la IP en el router.
- Aprobar el cambio de nginx y ejecutar los `sudo` que me pases (yo los ejecuto: tú no tienes mi contraseña).

## Después, en este orden

1. Terminar el OCR e integrarlo en el contenedor.
2. Precio a 2 € y precio editable por lata.
3. Cuando elija estilo: **rediseño maximalista street/grafiti + nombre PSST** en todas las pantallas (Contar, Métricas, Galería, Ajustes, hoja de foto, visor y pantalla de arranque). Con idea propia, sin recargar y con el número de hoy y el +1 por encima de la decoración (todo lo detallado en `PROMPT-servidor.md`). Si es la A, la firma es el palote que se pinta en directo al pulsar +1, con un «psst» corto y vibración.
4. Copias de seguridad (`backup.sh` con la API de backup de SQLite, 14 días; pregúntame antes de activar cron o un timer).
5. Tanda de pruebas completa (API, Playwright y reconocimiento) y capturas en móvil de cada pantalla.
6. Informe final:
   - URL y cómo instalarla en el iPhone
   - RAM
   - cómo actualizar, ver logs y restaurar una copia
   - mini guía de `sqlite3` con 3-4 consultas útiles

## Normas

- Pídeme permiso antes de: instalar paquetes, usar sudo, abrir puertos, tocar nginx, `tailscale serve` o la config de Claudia/Nextcloud, crear servicios o crons.
- Nada a internet público. Nada de secretos en el repo (`.env` en `.gitignore`).
- Commits claros en la rama `servidor`; súbelos con la deploy key.
- Si algo de lo que digo aquí no cuadra con lo que ves en el servidor, fíate de lo que veas y avísame.
