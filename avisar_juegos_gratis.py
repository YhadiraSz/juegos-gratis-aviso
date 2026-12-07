"""Avisa por Telegram cuando Epic Games o Steam regalan juegos."""

import html
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

URL_EPIC = "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=es-ES&country=PE"
URL_EPIC_GRATIS = "https://store.epicgames.com/es-ES/free-games"
# Juegos (category1=998) gratis (maxprice=free) que normalmente cuestan dinero (specials=1)
URL_STEAM = "https://store.steampowered.com/search/results/?maxprice=free&specials=1&category1=998&json=1&cc=PE&l=spanish"
ARCHIVO_AVISADOS = Path(__file__).with_name("juegos_avisados.json")
# Tope para no pasar el límite de Telegram (4096 caracteres por mensaje)
MAXIMO_JUEGOS_POR_AVISO = 40


def descargar_json(url):
    peticion = urllib.request.Request(url, headers={"User-Agent": "juegos-gratis-aviso"})
    with urllib.request.urlopen(peticion, timeout=30) as respuesta:
        return json.load(respuesta)


def buscar_gratis_epic():
    juegos = []
    for elemento in descargar_json(URL_EPIC)["data"]["Catalog"]["searchStore"]["elements"]:
        promociones = (elemento.get("promotions") or {}).get("promotionalOffers") or []
        ofertas = [oferta for grupo in promociones for oferta in grupo["promotionalOffers"]]
        oferta_gratis = next((oferta for oferta in ofertas if oferta["discountSetting"]["discountPercentage"] == 0), None)
        if oferta_gratis is None:
            continue
        paginas = (elemento.get("offerMappings") or []) + ((elemento.get("catalogNs") or {}).get("mappings") or [])
        slug = paginas[0]["pageSlug"] if paginas else elemento.get("productSlug")
        juegos.append({
            "clave": f"epic:{elemento['id']}",
            "tienda": "Epic",
            "titulo": elemento["title"],
            # Los "juegos misterio" no tienen página propia: se enlaza a la sección de gratis
            "url": f"https://store.epicgames.com/es-ES/p/{slug}" if slug else URL_EPIC_GRATIS,
            "hasta": oferta_gratis["endDate"][:10],
        })
    return juegos


def buscar_gratis_steam():
    juegos = []
    for elemento in descargar_json(URL_STEAM).get("items", []):
        # Steam no da el id del juego en esta búsqueda, pero viene dentro de la URL del logo
        coincidencia = re.search(r"/apps/(\d+)/", elemento.get("logo", ""))
        if coincidencia is None:
            continue
        id_juego = coincidencia.group(1)
        juegos.append({
            "clave": f"steam:{id_juego}",
            "tienda": "Steam",
            "titulo": elemento["name"],
            "url": f"https://store.steampowered.com/app/{id_juego}/",
            "hasta": None,
        })
    return juegos


def enviar_telegram(texto, botones=None):
    parametros_telegram = {"chat_id": os.environ["TELEGRAM_CHAT_ID"], "parse_mode": "HTML", "text": texto}
    if botones:
        parametros_telegram["reply_markup"] = json.dumps({"inline_keyboard": botones})
    url = f"https://api.telegram.org/bot{os.environ['TELEGRAM_TOKEN']}/sendMessage"
    with urllib.request.urlopen(url, data=urllib.parse.urlencode(parametros_telegram).encode(), timeout=30):
        pass


def avisar_juegos(juegos, avisados):
    lineas = ["🎁 <b>Juegos gratis ahora</b>"]
    botones = []
    for juego in juegos[:MAXIMO_JUEGOS_POR_AVISO]:
        marca_nuevo = "🆕 " if juego["clave"] not in avisados else ""
        hasta = f" (hasta el {juego['hasta']})" if juego["hasta"] else ""
        lineas.append(f"• {marca_nuevo}{html.escape(juego['titulo'])} — {juego['tienda']}{hasta}")
        botones.append([{"text": f"Obtener {juego['titulo']} ({juego['tienda']})", "url": juego["url"]}])
    if any(juego["tienda"] == "Epic" for juego in juegos):
        botones.append([{"text": "Ver todos en Epic", "url": URL_EPIC_GRATIS}])
    enviar_telegram("\n".join(lineas), botones)


def main():
    avisados = set(json.loads(ARCHIVO_AVISADOS.read_text())) if ARCHIVO_AVISADOS.exists() else set()
    juegos_gratis = []
    claves_de_tiendas_caidas = set()
    errores = []
    for tienda, buscar in (("Epic", buscar_gratis_epic), ("Steam", buscar_gratis_steam)):
        prefijo = f"{tienda.lower()}:"
        try:
            juegos_gratis += buscar()
        except Exception as error:
            # Si una tienda falla, se conservan sus avisos anteriores para no repetirlos luego
            errores.append(f"No se pudo revisar {tienda}: {error}")
            claves_de_tiendas_caidas |= {clave for clave in avisados if clave.startswith(prefijo)}
    claves_vigentes = {juego["clave"] for juego in juegos_gratis}

    if claves_vigentes - avisados:
        try:
            avisar_juegos(juegos_gratis, avisados)
            print(f"Avisados {len(juegos_gratis)} juegos")
        except Exception as error:
            # Sin guardar las claves nuevas, se reintenta en la próxima ejecución
            # Telegram explica el motivo del rechazo en el cuerpo de la respuesta
            detalle = error.read().decode() if isinstance(error, urllib.error.HTTPError) else ""
            errores.append(f"No se pudo enviar el aviso: {error} {detalle}")
            claves_vigentes &= avisados

    # Solo se guardan los regalos vigentes, así la lista no crece para siempre
    ARCHIVO_AVISADOS.write_text(json.dumps(sorted(claves_vigentes | claves_de_tiendas_caidas), indent=2) + "\n")

    if errores:
        print("\n".join(errores))
        try:
            enviar_telegram("⚠️ <b>Problema al revisar juegos gratis</b>\n" + html.escape("\n".join(errores)))
        except Exception as error:
            # Si ni Telegram funciona, GitHub marca la ejecución en rojo y avisa por correo
            print(f"Tampoco se pudo avisar del problema: {error}")
            sys.exit(1)


if __name__ == "__main__":
    main()
