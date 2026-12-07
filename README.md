# Aviso de juegos gratis

Avisa por Telegram (bot `@juegosgratis_yhadira_bot`) cuando Epic Games o Steam regalan juegos: un solo mensaje con todos los juegos gratis del momento (🆕 los nuevos) y un botón «Obtener» por juego. Si algo falla, también avisa por Telegram.

Corre en **Cloudflare Workers** (plan gratuito) dos veces al día, aunque el PC esté apagado.

**Para usarlo:** abre el bot en Telegram y pulsa **Iniciar** (`/start`); al momento te llega la lista de juegos gratis. Comandos:
- `/juegos`: ver ahora mismo los juegos gratis, con ✅ los que ya tienes.
- `/salir`: dejar de recibir avisos.

Si tienes la misma cuenta de Telegram en varios celulares, el aviso llega una sola vez. Hasta 45 personas por el límite gratuito de Cloudflare.

Solo avisa cuando hay algún juego nuevo que todavía no tienes. Los que ya tienes salen con ✅:
- **Steam:** para la dueña del bot se detectan solos con su clave de la Steam Web API (solo lectura); el resto usa el botón.
- **Epic:** pulsando «✅ Ya lo tengo» en el mensaje; el bot recibe ese toque por una dirección web protegida con clave secreta.

- `src/index.js`: revisa las tiendas y manda el aviso.
- `wrangler.jsonc`: horario (04:20 y 16:20 UTC) y almacén KV `ALMACEN`, donde se guardan los juegos avisados, los que ya tienes y el último aviso.

## Comandos

- `pnpm install`: instalar dependencias.
- `pnpm exec wrangler login`: iniciar sesión en Cloudflare (una vez).
- `pnpm exec wrangler kv namespace create ALMACEN`: crear el almacén (una vez) y poner su id en `wrangler.jsonc`.
- `pnpm exec wrangler secret put <NOMBRE>`: guardar secretos: `TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `STEAM_API_KEY` y `STEAM_ID`.
- `pnpm subir`: subir los cambios a Cloudflare.
- Registrar la dirección del Worker en Telegram (una vez) con `setWebhook`: `url` = dirección del Worker, `secret_token` = el mismo valor que `TELEGRAM_WEBHOOK_SECRET` (solo letras, números, `_` y `-`), `allowed_updates` = `["message", "callback_query"]`, `max_connections` = `1`. Con `setMyCommands` se añade el menú de comandos (`/juegos`, `/salir`).
- `pnpm desarrollo`: probar en local (con `TELEGRAM_TOKEN` y `TELEGRAM_CHAT_ID` en un archivo `.dev.vars`, que no se sube); luego abrir `http://localhost:8787/__scheduled`.

Fuentes: consulta pública de la tienda de Epic (`freeGamesPromotions`, sin documentación oficial) y el buscador de Steam (juegos gratis con descuento).
