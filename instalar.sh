#!/usr/bin/env bash
# Instalación en un paso: verifica Node, instala dependencias y corre las pruebas.
# No escribe claves ni toca nada fuera de esta carpeta.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "✗ Falta Node.js. Instala la versión 22.13 o superior (https://nodejs.org)." >&2
  exit 1
fi
version="$(node -v | sed 's/^v//')"
mayor="${version%%.*}"; resto="${version#*.}"; menor="${resto%%.*}"
if [ "$mayor" -lt 22 ] || { [ "$mayor" -eq 22 ] && [ "$menor" -lt 13 ]; }; then
  echo "✗ Node $version es muy antiguo. Se necesita 22.13 o superior (usa el SQLite integrado)." >&2
  exit 1
fi
echo "✓ Node $version"

echo "→ Instalando dependencias…"
npm install --no-audit --no-fund --loglevel=error
echo "✓ Dependencias instaladas"

# PDF escaneados e imágenes: solo hace falta si vas a cargarlos (CSV, TXT y PDF con texto no lo necesitan).
faltan=""
for h in pdftotext pdftoppm tesseract; do command -v "$h" >/dev/null 2>&1 || faltan="$faltan $h"; done
if [ -n "$faltan" ]; then
  echo "! Opcional: faltan$faltan (PDF e imágenes)."
  echo "    macOS: brew install poppler tesseract tesseract-lang"
  echo "    Debian/Ubuntu: apt install poppler-utils tesseract-ocr tesseract-ocr-spa"
else
  echo "✓ Herramientas de PDF e imágenes (poppler y tesseract)"
fi

echo "→ Verificando tipos y corriendo las pruebas (no usan red ni modelo)…"
npm run -s typecheck
npm test --silent
echo "✓ Pruebas en verde"

cat <<'TXT'

Listo. Para correr el caso con el agente real:
  cp .env.example .env              # y completa las claves (ese archivo no se sube)
  # recomendado: LLM=deepseek,groq con DEEPSEEK_API_KEY, GROQ_API_KEY y GEMINI_API_KEY (imágenes)

  npm run servidor                                   # interfaz en http://127.0.0.1:8787

  npm run analizar                                   # lee las cotizaciones y propone la compra
  npm run estado                                     # dudas por resolver y órdenes
  npm run decidir -- <idLinea> si --por ana          # una persona resuelve una duda
  npm run aprobar -- OC-B --por carlos --conformidad # el Jefe de compras aprueba
TXT
