# Intermediario de Renfe (Cloudflare Worker)

Este Worker añade cabeceras CORS a los feeds GTFS-RT oficiales de Renfe (`https://gtfsrt.renfe.com/`) y cachea las respuestas en el edge de Cloudflare durante **15 segundos** para proteger tanto la cuota gratuita como los servidores de Renfe.

## Endpoints

- `GET /?url=https://gtfsrt.renfe.com/...`: proxy compatible con versiones anteriores, restringido estrictamente al dominio `gtfsrt.renfe.com` (cualquier otra URL devuelve `403`).
- `GET /live.json`: devuelve en una sola petición cacheada los cinco feeds (`posLd`, `posCer`, `tuLd`, `tuCer`, `alerts`), reduciendo en ~75 % las peticiones desde el móvil.

## Despliegue

```bash
cd worker
npx wrangler login
npx wrangler deploy
```

Si quieres activar el endpoint único `/live.json` en la web, añade su URL en `liveBatchUrl` dentro de `config.json` (por ejemplo `"https://trenes.navamar2002.workers.dev/live.json"`).
