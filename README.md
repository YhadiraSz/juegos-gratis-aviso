# Aviso de juegos gratis

Avisa por Telegram (bot `@juegosgratis_yhadira_bot`) cuando Epic Games o Steam regalan juegos: un solo mensaje con todos los juegos gratis del momento (🆕 los nuevos) y un botón «Obtener» por juego. Si algo falla, también avisa por Telegram. Corre solo en GitHub Actions dos veces al día, aunque el PC esté apagado.

- `avisar_juegos_gratis.py`: revisa las tiendas y manda el aviso.
- `juegos_avisados.json`: regalos vigentes ya avisados, para no repetirlos (lo actualiza el propio workflow).
- `.github/workflows/avisar.yml`: horario (04:20 y 16:20 UTC) y ejecución manual desde la pestaña Actions.

## Secretos del repositorio

- `TELEGRAM_TOKEN`: clave que dio BotFather.
- `TELEGRAM_CHAT_ID`: tu id de chat con el bot.

## Probar a mano

```
TELEGRAM_TOKEN=... TELEGRAM_CHAT_ID=... python3 avisar_juegos_gratis.py
```

Fuentes: consulta pública de la tienda de Epic (`freeGamesPromotions`, sin documentación oficial) y el buscador de Steam (juegos gratis con descuento).
