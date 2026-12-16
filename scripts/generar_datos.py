#!/usr/bin/env python3
"""
Generador de datos estáticos para Trenes en Vivo.
Descarga los GTFS oficiales de Renfe (Larga/Media Distancia y Cercanías),
limpia nombres, genera horarios por estación y construye el grafo de rutas
para Asturias (con enlaces a pie y soporte opcional de geometrías shapes.txt).
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import io
import json
import math
import os
import re
import ssl
import time
import urllib.error
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Europe/Madrid")

FUENTES = {
    "ld": "https://ssl.renfe.com/gtransit/Fichero_AV_LD/google_transit.zip",
    "cer": "https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip",
}

MENORES = {"De", "Del", "La", "Las", "Los", "El", "Y", "I", "A", "En"}


def descargar(url: str, intentos: int = 3, timeout: int = 180) -> bytes:
    """Descarga un recurso con reintentos y respaldo SSL explícito para ssl.renfe.com."""
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 trenes-en-vivo/2.0"})
    ultimo_error: Exception | None = None
    for i in range(intentos):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except (ssl.SSLError, urllib.error.URLError) as e:
            is_ssl = isinstance(e, ssl.SSLError) or isinstance(getattr(e, "reason", None), ssl.SSLError)
            if is_ssl:
                print(f"[AVISO] Fallo de verificación SSL en {url}; reintentando sin verificación de cadena.", flush=True)
                try:
                    ctx = ssl._create_unverified_context()
                    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                        return resp.read()
                except Exception as e2:
                    ultimo_error = e2
            else:
                ultimo_error = e
        except Exception as e:
            ultimo_error = e
        if i + 1 < intentos:
            espera = 2 * (i + 1) + i
            print(f"[REINTENTO {i + 1}/{intentos}] Error descargando {url}: {ultimo_error}. Esperando {espera}s...", flush=True)
            time.sleep(espera)
    raise RuntimeError(f"No se pudo descargar {url} tras {intentos} intentos: {ultimo_error}")


def filas(z: zipfile.ZipFile, nombre: str):
    with z.open(nombre) as f:
        texto = io.TextIOWrapper(f, encoding="utf-8-sig", errors="replace", newline="")
        for fila in csv.DictReader(texto):
            yield {(k or "").strip(): (v or "").strip() for k, v in fila.items()}


def bonito(n: str) -> str:
    if not n or not n.isupper():
        return n
    partes = n.title().split(" ")
    return " ".join(p.lower() if i and p in MENORES else p for i, p in enumerate(partes))


def limpiar_ruta(texto: str) -> str:
    """Colapsa espacios múltiples de Renfe (ej. 'Oviedo        -Gijon') manteniendo legibilidad."""
    limpio = re.sub(r"\s+", " ", (texto or "").strip())
    limpio = re.sub(r"\s*-\s*", " - ", limpio)
    return limpio.strip()


def minutos(t: str, exact: bool = False) -> int | float | None:
    """Convierte HH:MM[:SS] a minutos. Si exact=True conserva décimas de minuto cuando hay segundos."""
    try:
        partes = (t or "").strip().split(":")
        h = int(partes[0])
        m = int(partes[1])
        s = int(partes[2]) if len(partes) > 2 and partes[2] else 0
        total = h * 60 + m
        if exact and s:
            return round(total + s / 60.0, 1)
        return total
    except (ValueError, IndexError):
        return None


def medianoche(d: dt.date) -> int:
    return int(dt.datetime(d.year, d.month, d.day, tzinfo=TZ).timestamp() // 60)


def servicios_por_dia(z: zipfile.ZipFile, dias: list[dt.date]) -> dict[dt.date, set[str]]:
    nombres = set(z.namelist())
    act = {d: set() for d in dias}
    if "calendar.txt" in nombres:
        claves = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
        for r in filas(z, "calendar.txt"):
            try:
                ini = dt.datetime.strptime(r["start_date"], "%Y%m%d").date()
                fin = dt.datetime.strptime(r["end_date"], "%Y%m%d").date()
            except (KeyError, ValueError):
                continue
            for d in dias:
                if ini <= d <= fin and r.get(claves[d.weekday()]) == "1":
                    act[d].add(r["service_id"])
    if "calendar_dates.txt" in nombres:
        por_fecha = {d.strftime("%Y%m%d"): d for d in dias}
        for r in filas(z, "calendar_dates.txt"):
            d = por_fecha.get(r.get("date", ""))
            if d:
                (act[d].add if r.get("exception_type") == "1" else act[d].discard)(r["service_id"])
    return act


def dist_m(lat1: float | None, lon1: float | None, lat2: float | None, lon2: float | None) -> float:
    if lat1 is None or lon1 is None or lat2 is None or lon2 is None:
        return 1e9
    dy = (lat1 - lat2) * 111320.0
    dx = (lon1 - lon2) * 111320.0 * math.cos(math.radians(lat1))
    return math.hypot(dx, dy)


def _punto_linea_dist(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    if a == b:
        return math.hypot(p[0] - a[0], p[1] - a[1])
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    return math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))


def simplificar_dp(pts: list[tuple[float, float]], tol: float = 0.00035) -> list[list[float]]:
    """Simplificación Douglas-Peucker para polilíneas de shapes.txt."""
    if len(pts) <= 2:
        return [[round(p[0], 5), round(p[1], 5)] for p in pts]
    a, b = pts[0], pts[-1]
    max_d, idx = -1.0, 0
    for i in range(1, len(pts) - 1):
        d = _punto_linea_dist(pts[i], a, b)
        if d > max_d:
            max_d, idx = d, i
    if max_d > tol:
        izq = simplificar_dp(pts[: idx + 1], tol)
        der = simplificar_dp(pts[idx:], tol)
        return izq[:-1] + der
    return [[round(a[0], 5), round(a[1], 5)], [round(b[0], 5), round(b[1], 5)]]


def cargar_config(path: Path | None) -> dict:
    if path and path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {
        "dataWindowDays": 4,
        "zones": {
            "asturias": {
                "nucleo": "20",
                "bbox": {"minLat": 42.85, "maxLat": 43.70, "minLon": -7.20, "maxLon": -4.50},
                "mergeRadiusM": 250,
                "footpathMaxM": 650,
                "walkSpeedMpm": 70,
            }
        },
    }


def validar_salida(estaciones: dict, viajes_out: dict, paradas_ast: list, viajes_ast: list) -> None:
    if len(estaciones) < 500:
        raise ValueError(f"Validación fallida: pocas estaciones ({len(estaciones)})")
    if len(viajes_out.get("cer", {})) < 500:
        raise ValueError(f"Validación fallida: pocos viajes de Cercanías ({len(viajes_out.get('cer', {}))})")
    if len(paradas_ast) < 50:
        raise ValueError(f"Validación fallida: pocas paradas en Asturias ({len(paradas_ast)})")
    if len(viajes_ast) < 50:
        raise ValueError(f"Validación fallida: pocos viajes en Asturias ({len(viajes_ast)})")


def construir_desde_zips(
    zips_por_clave: dict[str, zipfile.ZipFile],
    cfg: dict,
    out_dir: Path,
    ahora: dt.datetime | None = None,
    skip_validation: bool = False,
) -> dict:
    ahora = ahora or dt.datetime.now(TZ)
    hoy = ahora.date()
    window_days = max(2, int(cfg.get("dataWindowDays", 4)))
    dias = [hoy - dt.timedelta(days=1)] + [hoy + dt.timedelta(days=i) for i in range(window_days)]
    desde = medianoche(hoy)
    hasta = medianoche(hoy + dt.timedelta(days=window_days))

    ast_cfg = cfg.get("zones", {}).get("asturias", {})
    nucleo_ast = str(ast_cfg.get("nucleo", "20"))
    bbox = ast_cfg.get("bbox", {"minLat": 42.85, "maxLat": 43.70, "minLon": -7.20, "maxLon": -4.50})
    merge_radius_m = float(ast_cfg.get("mergeRadiusM", 250))
    footpath_max_m = float(ast_cfg.get("footpathMaxM", 650))
    walk_speed_mpm = float(ast_cfg.get("walkSpeedMpm", 70))

    estaciones: dict[str, list] = {}
    rutas: list[list[str]] = []
    ruta_idx: dict[str, int] = {}
    ruta_id: dict[str, int] = {}
    patrones: list[list[str]] = []
    pat_idx: dict[tuple[str, ...], int] = {}
    salidas: dict[str, list] = defaultdict(list)
    viajes_out: dict[str, dict] = {"ld": {}, "cer": {}, "cerNum": {}}
    ast_viajes = []
    ast_trip_shapes: dict[str, str] = {}
    cer_shapes_raw: dict[str, list[tuple[int, float, float]]] = defaultdict(list)

    def en_asturias(sid: str) -> bool:
        e = estaciones.get(sid)
        return (
            bool(e)
            and e[1] is not None
            and bbox["minLat"] <= e[1] <= bbox["maxLat"]
            and bbox["minLon"] <= e[2] <= bbox["maxLon"]
        )

    for clave in ("ld", "cer"):
        z = zips_por_clave[clave]
        tipo = 0 if clave == "ld" else 1

        for r in filas(z, "stops.txt"):
            try:
                lat, lon = round(float(r["stop_lat"]), 5), round(float(r["stop_lon"]), 5)
            except (KeyError, ValueError):
                lat = lon = None
            if r.get("stop_name"):
                estaciones[r["stop_id"]] = [bonito(r["stop_name"]), lat, lon]

        for r in filas(z, "routes.txt"):
            k = f"{clave}:{r['route_id']}"
            ruta_idx[k] = len(rutas)
            rutas.append([
                r.get("route_short_name", ""),
                limpiar_ruta(r.get("route_long_name", "")),
                r.get("route_color", ""),
            ])
            if clave == "cer":
                ruta_id[r["route_id"]] = ruta_idx[k]

        act = servicios_por_dia(z, dias)
        sin_calendario = not any(act.values())
        viajes = {}
        for r in filas(z, "trips.txt"):
            fechas = [hoy] if sin_calendario else [d for d in dias if r.get("service_id") in act[d]]
            if fechas:
                tid = r["trip_id"]
                viajes[tid] = (
                    ruta_idx.get(f"{clave}:{r.get('route_id', '')}", -1),
                    r.get("trip_headsign", ""),
                    r.get("trip_short_name", ""),
                    fechas,
                )
                if clave == "cer" and tid.startswith(nucleo_ast) and r.get("shape_id"):
                    ast_trip_shapes[tid] = r["shape_id"]

        if clave == "cer" and ast_trip_shapes and "shapes.txt" in set(z.namelist()):
            wanted_shapes = set(ast_trip_shapes.values())
            for r in filas(z, "shapes.txt"):
                sh = r.get("shape_id", "")
                if sh in wanted_shapes:
                    try:
                        seq = int(r["shape_pt_sequence"])
                        lat = float(r["shape_pt_lat"])
                        lon = float(r["shape_pt_lon"])
                        cer_shapes_raw[sh].append((seq, lat, lon))
                    except (KeyError, ValueError):
                        continue

        paradas = defaultdict(list)
        for r in filas(z, "stop_times.txt"):
            tid = r.get("trip_id", "")
            if tid in viajes:
                try:
                    seq = int(r["stop_sequence"])
                except (KeyError, ValueError):
                    continue
                salida_h = r.get("departure_time") or r.get("arrival_time", "")
                llegada_h = r.get("arrival_time") or salida_h
                paradas[tid].append((seq, r["stop_id"], salida_h, llegada_h))

        for tid, (ri, cartel, num, fechas) in viajes.items():
            ps = sorted(paradas.get(tid, []))
            if len(ps) < 2:
                continue
            ids = tuple(p[1] for p in ps)
            if ids not in pat_idx:
                pat_idx[ids] = len(patrones)
                patrones.append(list(ids))
            fila = [ri, ids[0], ids[-1], cartel, pat_idx[ids]]
            if clave == "ld":
                clave_tren = (num or tid[:5]).lstrip("0")
                viajes_out["ld"].setdefault(clave_tren, fila)
            else:
                clave_tren = tid
                viajes_out["cer"][tid] = fila
                if num:
                    viajes_out["cerNum"].setdefault(f"{tid[:2]}|{num.lstrip('0')}", fila)
            numero = (num or (tid[:5] if clave == "ld" else "")).lstrip("0")
            for fecha in fechas:
                base = medianoche(fecha)
                for _, parada, hora, _ in ps[:-1]:
                    m = minutos(hora, exact=False)
                    if m is None:
                        continue
                    t = base + m
                    if desde <= t < hasta:
                        salidas[parada].append([t, tipo, clave_tren, ri, ids[-1], cartel, numero])

            if tid.startswith(nucleo_ast) if clave == "cer" else any(en_asturias(s) for s in ids):
                for fecha in fechas:
                    base = medianoche(fecha)
                    evs = []
                    for _, parada, hs, hl in ps:
                        if clave == "ld" and not en_asturias(parada):
                            continue
                        ms, ml = minutos(hs, exact=True), minutos(hl, exact=True)
                        if ms is None and ml is None:
                            continue
                        ms = ms if ms is not None else ml
                        ml = ml if ml is not None else ms
                        evs.append((parada, base + ml, base + ms))
                    if len(evs) >= 2 and evs[-1][1] >= desde and evs[0][2] < hasta:
                        ast_viajes.append([tipo, clave_tren, ri, numero, cartel, ids[-1], evs])

        print(f"{clave} viajes: {len(viajes)}, patrones acumulados: {len(patrones)}", flush=True)

    # Fusión de códigos cercanos (< mergeRadiusM) priorizando nombres de Cercanías
    usadas: list[str] = []
    for v in sorted(ast_viajes, key=lambda v: -v[0]):
        for p_, _, _ in v[6]:
            if p_ not in usadas:
                usadas.append(p_)

    canon: dict[str, str] = {}
    grupos: list[list[str]] = []
    for sid in usadas:
        es = estaciones.get(sid)
        for g in grupos:
            eg = estaciones.get(g[0])
            if es and eg and dist_m(es[1], es[2], eg[1], eg[2]) < merge_radius_m:
                g.append(sid)
                canon[sid] = g[0]
                break
        else:
            grupos.append([sid])
            canon[sid] = sid

    indice = {g[0]: i for i, g in enumerate(grupos)}
    paradas_ast = [
        [
            g[0],
            estaciones.get(g[0], [f"Estación {g[0]}"])[0],
            estaciones.get(g[0], [None, None])[1],
            estaciones.get(g[0], [None, None, None])[2],
            g[1:],
        ]
        for g in grupos
    ]

    # Qué líneas sirven a cada parada canónica (para detectar enlaces a pie útiles entre líneas distintas)
    stop_lines: list[set[str]] = [set() for _ in paradas_ast]
    base_ast = desde - 24 * 60
    viajes_ast = []
    for tipo_, clave_, ri_, num_, cartel_, dest_, evs in ast_viajes:
        plano = []
        rinfo = rutas[ri_] if 0 <= ri_ < len(rutas) else ["", "", ""]
        line_key = (rinfo[0] or rinfo[1] or f"tipo{tipo_}").strip()
        for p_, ll, sa in evs:
            idx = indice[canon[p_]]
            stop_lines[idx].add(line_key)
            ll_rel = round(ll - base_ast, 1) if isinstance(ll, float) else ll - base_ast
            sa_rel = round(sa - base_ast, 1) if isinstance(sa, float) else sa - base_ast
            if isinstance(ll_rel, float) and ll_rel.is_integer():
                ll_rel = int(ll_rel)
            if isinstance(sa_rel, float) and sa_rel.is_integer():
                sa_rel = int(sa_rel)
            plano += [idx, ll_rel, sa_rel]
        viajes_ast.append([tipo_, clave_, ri_, num_, cartel_, dest_, plano])

    enlaces_pie = []
    for i in range(len(paradas_ast)):
        pi = paradas_ast[i]
        if pi[2] is None:
            continue
        for j in range(i + 1, len(paradas_ast)):
            pj = paradas_ast[j]
            if pj[2] is None:
                continue
            d = dist_m(pi[2], pi[3], pj[2], pj[3])
            if merge_radius_m <= d <= footpath_max_m:
                if stop_lines[i] and stop_lines[j] and stop_lines[i] != stop_lines[j]:
                    walk_min = max(3, math.ceil(d / walk_speed_mpm))
                    enlaces_pie.append([i, j, walk_min, round(d)])

    ra_payload: dict = {
        "base": base_ast,
        "dias": window_days,
        "paradas": paradas_ast,
        "enlacesPie": enlaces_pie,
        "viajes": viajes_ast,
        "generado": ahora.isoformat(timespec="minutes"),
    }

    if cer_shapes_raw and ast_trip_shapes:
        shapes_simpl = {}
        for sh, pts_raw in cer_shapes_raw.items():
            pts_raw.sort(key=lambda x: x[0])
            shapes_simpl[sh] = simplificar_dp([(x[1], x[2]) for x in pts_raw])
        shape_block = json.dumps({"shapes": shapes_simpl, "tripShape": ast_trip_shapes}, ensure_ascii=False, separators=(",", ":"))
        if len(shape_block.encode("utf-8")) < 160 * 1024:
            ra_payload["shapes"] = shapes_simpl
            ra_payload["tripShape"] = ast_trip_shapes
        else:
            print(f"[AVISO] Bloque shapes ({len(shape_block)//1024} KB) supera 160 KB; omitido.", flush=True)

    if not skip_validation:
        validar_salida(estaciones, viajes_out, paradas_ast, viajes_ast)

    out_dir.mkdir(parents=True, exist_ok=True)
    salidas_dir = out_dir / "salidas"
    salidas_dir.mkdir(parents=True, exist_ok=True)

    with open(out_dir / "rutas-asturias.json", "w", encoding="utf-8") as f:
        json.dump(ra_payload, f, ensure_ascii=False, separators=(",", ":"))

    for parada, lista in salidas.items():
        lista.sort(key=lambda x: x[0])
        nombre = "".join(c for c in parada if c.isalnum() or c in "-_")
        if nombre:
            with open(salidas_dir / f"{nombre}.json", "w", encoding="utf-8") as f:
                json.dump(lista, f, ensure_ascii=False, separators=(",", ":"))

    viajes_out.update(
        rutas=rutas,
        rutaId=ruta_id,
        patrones=patrones,
        conSalidas=sorted(salidas.keys()),
        generado=ahora.isoformat(timespec="minutes"),
    )
    with open(out_dir / "viajes.json", "w", encoding="utf-8") as f:
        json.dump(viajes_out, f, ensure_ascii=False, separators=(",", ":"))
    with open(out_dir / "estaciones.json", "w", encoding="utf-8") as f:
        json.dump(estaciones, f, ensure_ascii=False, separators=(",", ":"))

    resumen = {
        "estaciones": len(estaciones),
        "conSalidas": len(salidas),
        "astParadas": len(paradas_ast),
        "astViajes": len(viajes_ast),
        "enlacesPie": len(enlaces_pie),
        "dias": window_days,
    }
    print(
        f"Rutas de Asturias: {resumen['astViajes']} viajes ({resumen['dias']} días), "
        f"{resumen['astParadas']} estaciones, {resumen['enlacesPie']} enlaces a pie",
        flush=True,
    )
    print(f"Estaciones totales: {resumen['estaciones']}, con salidas: {resumen['conSalidas']}", flush=True)
    return resumen


def main() -> None:
    parser = argparse.ArgumentParser(description="Genera datos estáticos GTFS de Renfe para Trenes en Vivo")
    parser.add_argument("--config", type=Path, default=Path("config.json"), help="Ruta a config.json")
    parser.add_argument("--out", type=Path, default=Path("_site/datos"), help="Directorio de salida")
    parser.add_argument("--skip-validation", action="store_true", help="Omitir umbrales mínimos de validación")
    args = parser.parse_args()

    cfg = cargar_config(args.config)
    zips = {}
    for clave, url in FUENTES.items():
        print("Descargando", url, flush=True)
        zips[clave] = zipfile.ZipFile(io.BytesIO(descargar(url)))

    construir_desde_zips(zips, cfg, args.out, skip_validation=args.skip_validation)


if __name__ == "__main__":
    main()
