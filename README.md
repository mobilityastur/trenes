# Trenes en Vivo

Aplicación web progresiva (PWA) para visualizar en tiempo real los trenes de Renfe en España (Cercanías/Rodalies, Media Distancia, Larga Distancia y Alta Velocidad), con especial detalle para **Asturias**:

- **Mapa limpio en modo claro y oscuro** (ESRI Light/Dark Gray con respaldo automático a OpenStreetMap) y recuerdo de la última vista.
- **Contraste GPS / Renfe / Horario**: detecta posiciones GPS congeladas o atrasadas frente al estado de Renfe y al horario programado más el retraso en tiempo real, con interpolación en el mapa.
- **Buscador «Cómo ir» en Asturias**: calcula rutas directas y con hasta 2 transbordos buscando **por población o concejo** (Oviedo, Gijón, Avilés, Langreo, Mieres, Siero, Grado, etc.) o por estación, incluyendo **enlaces cortos a pie** entre estaciones cercanas, modo **Salir / Llegar antes de** y **replanificación con retrasos y cancelaciones en directo**.

## Configuración regional de Asturias

Toda la parametrización específica está centralizada en [`config.json`](config.json):
- Zona inicial por defecto (`"defaultZone": "asturias"`), núcleo (`"20"`), rectángulo geográfico (`bbox`), radio de fusión de estaciones (`250 m`) y enlaces a pie (`650 m`).
- Tiempos mínimos de transbordo específicos para intercambiadores (`Oviedo` y `Gijón-Sanz Crespo`: 5 min; `Avilés`: 4 min).
- Catálogo `poblaciones` con las paradas asociadas a cada concejo o núcleo urbano.

## Estructura del proyecto

- `index.html`, `styles.css`, `sw.js`, `manifest.webmanifest`: shell PWA sin bundler.
- `src/`: módulos ES puros (`app.js`, `api.js`, `config.js`, `delays.js`, `gps.js`, `map.js`, `planner.js`, `ui.js`, `utils.js`).
- `scripts/generar_datos.py`: descarga los GTFS de Renfe y genera `datos/` con ventana de 4 días.
- `worker/`: código versionado del Cloudflare Worker (`/?url=` y `/live.json` con caché de 15 s).
- `tests/`: pruebas unitarias en `node --test` y `unittest`/`pytest`.

## Pruebas y desarrollo en local

```bash
# Ejecutar tests JS y Python
node --test tests/*.test.mjs
python3 -m unittest discover -s tests -p "test_*.py" -v

# Generar datos reales de Renfe y servir en local
python3 scripts/generar_datos.py --config config.json --out _preview/datos
rsync -a --exclude='.*' --exclude='_site' --exclude='_preview' --exclude='datos' --exclude='tests' --exclude='scripts' --exclude='worker' ./ _preview/
python3 -m http.server 8765 --directory _preview
```
