# Pruebas del frontend en un contenedor desechable (puerto 8771, base de datos vacía en /tmp). Uso: bash server/tests/correr_pruebas.sh
cd ~/psst/repo && docker compose build -q 2>&1 | tail -2
rm -rf /tmp/psst-prueba && mkdir -p /tmp/psst-prueba && true
docker rm -f psst-prueba >/dev/null 2>&1; docker run -d --name psst-prueba --env-file .env -p 127.0.0.1:8771:8000 -u 1000:1000 -v /tmp/psst-prueba:/data -v ~/psst/repo/models:/models psst:latest >/dev/null
until docker logs psst-prueba 2>&1 | grep -q "OCR cargado"; do sleep 2; done
[ -f ~/psst/pruebas/camara.y4m ] || ffmpeg -loglevel error -loop 1 -i ~/psst/pruebas/es/ultra-white__al-889011.jpg -t 2 -r 15 -vf "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p" ~/psst/pruebas/camara.y4m
T=$(grep ^PSST_TOKEN= .env | cut -d= -f2-)
docker run --rm --network host -e PSST_URL=http://127.0.0.1:8771 -e PSST_TOKEN=$T -v ~/psst/repo/server/tests:/t -v ~/psst/pruebas:/p mcr.microsoft.com/playwright/python:v1.49.1-noble sh -c "pip install -q --break-system-packages playwright==1.49.1 >/dev/null 2>&1; python /t/prueba_web.py /p/off/zero__5061013945868.jpg; echo ===== PRECIO; python /t/prueba_precio.py; echo ===== CAMARA; python /t/prueba_camara.py /p/camara.y4m" 2>&1 | grep -v "^\[notice\]" | tail -60
docker rm -f psst-prueba >/dev/null; rm -rf /tmp/psst-prueba
