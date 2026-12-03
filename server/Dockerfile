# PSST: FastAPI + CLIP en CPU. Se construye desde la raíz del repo:
#   docker compose up -d --build
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/models XDG_CACHE_HOME=/models PSST_DATA=/data PSST_WEB=/app/web

# torch solo CPU (sin los gigas de CUDA)
RUN pip install torch==2.5.1 torchvision==0.20.1 --index-url https://download.pytorch.org/whl/cpu

WORKDIR /app
COPY server/requirements.txt .
RUN pip install -r requirements.txt
# OCR (Original/Zero). Sin --no-deps arrastraría opencv-python, que pide librerías gráficas (libxcb)
RUN pip install onnxruntime==1.32.0 opencv-python-headless==5.1.0.95 pyclipper==1.4.0 shapely==2.2.0 six==1.17.0 \
 && pip install --no-deps rapidocr-onnxruntime==1.4.4

COPY server/app ./app
COPY index.html styles.css app.js sw.js manifest.webmanifest ./web/
COPY icons ./web/icons

USER 1000:1000
EXPOSE 8000
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health',timeout=4).status==200 else 1)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-server-header"]
