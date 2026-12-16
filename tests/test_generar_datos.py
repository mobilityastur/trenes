import datetime as dt
import io
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import generar_datos as gd


def build_zip(files: dict[str, str]) -> zipfile.ZipFile:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, content in files.items():
            z.writestr(name, content)
    buf.seek(0)
    return zipfile.ZipFile(buf, "r")


class TestGenerarDatos(unittest.TestCase):
    def test_limpiar_ruta_y_minutos_precision(self):
        self.assertEqual(
            gd.limpiar_ruta("Gijon (Sanz Crespo)                     -Puente L.Fierros"),
            "Gijon (Sanz Crespo) - Puente L.Fierros",
        )
        self.assertEqual(gd.minutos("08:15:00", exact=True), 495)
        self.assertEqual(gd.minutos("08:15:30", exact=True), 495.5)
        self.assertEqual(gd.minutos("08:15:30", exact=False), 495)

    def test_construir_4_dias_enlaces_pie_y_shapes(self):
        ahora = dt.datetime(2026, 12, 16, 10, 0, tzinfo=ZoneInfo("Europe/Madrid"))
        ld_zip = build_zip({
            "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\n17000,MADRID CHAMARTIN,40.472,-3.682\n15211,OVIEDO,43.36636,-5.85484\n",
            "routes.txt": "route_id,route_short_name,route_long_name,route_color\nAVE,AVE,MADRID   -   OVIEDO,D8890A\n",
            "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nS1,1,1,1,1,1,1,1,20261201,20261231\n",
            "trips.txt": "route_id,service_id,trip_id,trip_headsign,trip_short_name\nAVE,S1,0514312026-12-16,OVIEDO,05143\n",
            "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n0514312026-12-16,09:00:00,09:00:00,17000,1\n0514312026-12-16,12:30:00,12:30:00,15211,2\n",
        })
        cer_zip = build_zip({
            "stops.txt": (
                "stop_id,stop_name,stop_lat,stop_lon\n"
                "15211,Oviedo,43.36636,-5.85484\n"
                "16008,La Felguera,43.30483,-5.69285\n"
                "05426,La Felguera N. Langreo,43.30546,-5.68890\n"
                "05509,El Berron,43.38274,-5.70268\n"
            ),
            "routes.txt": (
                "route_id,route_short_name,route_long_name,route_color\n"
                "20T0001C2,C2,OVIEDO        -EL ENTREGO,009746\n"
                "20T0002C5,C5,GIJON   -LAVIANA,C4D600\n"
            ),
            "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nD1,1,1,1,1,1,1,1,20261201,20261231\n",
            "trips.txt": (
                "route_id,service_id,trip_id,trip_headsign,trip_short_name,shape_id\n"
                "20T0001C2,D1,2049X22200C2,El Entrego,22200,SH_C2\n"
                "20T0002C5,D1,2049X70500C5,Gijon,70500,\n"
            ),
            "shapes.txt": (
                "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n"
                "SH_C2,43.36636,-5.85484,1\n"
                "SH_C2,43.33500,-5.77000,2\n"
                "SH_C2,43.30483,-5.69285,3\n"
            ),
            "stop_times.txt": (
                "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
                "2049X22200C2,10:00:00,10:00:00,15211,1\n"
                "2049X22200C2,10:25:30,10:26:00,16008,2\n"
                "2049X70500C5,10:35:00,10:35:00,05426,1\n"
                "2049X70500C5,10:50:00,10:50:00,05509,2\n"
            ),
        })

        cfg = gd.cargar_config(Path(__file__).resolve().parent.parent / "config.json")
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            res = gd.construir_desde_zips({"ld": ld_zip, "cer": cer_zip}, cfg, out, ahora=ahora, skip_validation=True)
            self.assertEqual(res["dias"], 4)
            self.assertGreaterEqual(res["enlacesPie"], 1)

            ra = json.loads((out / "rutas-asturias.json").read_text(encoding="utf-8"))
            self.assertEqual(ra["dias"], 4)
            self.assertEqual(len(ra["viajes"]), 8)  # 2 viajes * 4 días
            self.assertTrue(ra["enlacesPie"])
            self.assertIn("SH_C2", ra.get("shapes", {}))

            vj = json.loads((out / "viajes.json").read_text(encoding="utf-8"))
            self.assertEqual(vj["rutas"][1][1], "Oviedo - El Entrego" if vj["rutas"][1][1].islower() else "OVIEDO - EL ENTREGO")

    def test_validacion_falla_con_datos_vacios(self):
        with self.assertRaises(ValueError):
            gd.validar_salida({}, {"cer": {}}, [], [])


if __name__ == "__main__":
    unittest.main()
