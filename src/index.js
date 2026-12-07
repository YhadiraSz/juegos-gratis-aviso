// Avisa por Telegram cuando Epic Games o Steam regalan juegos.

const URL_EPIC = "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=es-ES&country=PE";
const URL_EPIC_GRATIS = "https://store.epicgames.com/es-ES/free-games";
// Juegos (category1=998) gratis (maxprice=free) que normalmente cuestan dinero (specials=1)
const URL_STEAM = "https://store.steampowered.com/search/results/?maxprice=free&specials=1&category1=998&json=1&cc=PE&l=spanish";
const CLAVE_AVISADOS = "juegos_avisados";
// Juegos que ya tienes (marcados con «Ya lo tengo»); se guardan para siempre
const CLAVE_OBTENIDOS = "juegos_obtenidos";
const CLAVE_ULTIMO_AVISO = "ultimo_aviso";
const PREFIJO_YA_LO_TENGO = "tengo:";
// Tope para no pasar el límite de Telegram (4096 caracteres por mensaje)
const MAXIMO_JUEGOS_POR_AVISO = 40;

async function descargarJson(url) {
	const respuesta = await fetch(url, { headers: { "User-Agent": "juegos-gratis-aviso" } });
	if (!respuesta.ok) {
		throw new Error(`HTTP ${respuesta.status} en ${new URL(url).hostname}`);
	}
	return respuesta.json();
}

async function buscarGratisEpic() {
	const datosEpic = await descargarJson(URL_EPIC);
	const juegos = [];
	for (const elemento of datosEpic.data.Catalog.searchStore.elements) {
		const promociones = elemento.promotions?.promotionalOffers ?? [];
		const ofertas = promociones.flatMap((grupo) => grupo.promotionalOffers);
		const ofertaGratis = ofertas.find((oferta) => oferta.discountSetting.discountPercentage === 0);
		if (!ofertaGratis) {
			continue;
		}
		const paginas = [...(elemento.offerMappings ?? []), ...(elemento.catalogNs?.mappings ?? [])];
		let slug = elemento.productSlug;
		if (paginas.length > 0) {
			slug = paginas[0].pageSlug;
		}
		// Los "juegos misterio" no tienen página propia: se enlaza a la sección de gratis
		let url = URL_EPIC_GRATIS;
		if (slug) {
			url = `https://store.epicgames.com/es-ES/p/${slug}`;
		}
		juegos.push({
			clave: `epic:${elemento.id}`,
			tienda: "Epic",
			titulo: elemento.title,
			url,
			hasta: ofertaGratis.endDate.slice(0, 10),
		});
	}
	return juegos;
}

async function buscarGratisSteam() {
	const datosSteam = await descargarJson(URL_STEAM);
	const juegos = [];
	for (const elemento of datosSteam.items ?? []) {
		// Steam no da el id del juego en esta búsqueda, pero viene dentro de la URL del logo
		const coincidencia = /\/apps\/(\d+)\//.exec(elemento.logo ?? "");
		if (!coincidencia) {
			continue;
		}
		const idJuego = coincidencia[1];
		juegos.push({
			clave: `steam:${idJuego}`,
			tienda: "Steam",
			titulo: elemento.name,
			url: `https://store.steampowered.com/app/${idJuego}/`,
			hasta: null,
		});
	}
	return juegos;
}

function escaparHtml(texto) {
	return texto.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

async function llamarTelegram(env, metodo, parametrosTelegram) {
	const respuesta = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${metodo}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(parametrosTelegram),
	});
	if (!respuesta.ok) {
		// Telegram explica el motivo del rechazo en el cuerpo de la respuesta
		throw new Error(`Telegram respondió ${respuesta.status}: ${await respuesta.text()}`);
	}
	return (await respuesta.json()).result;
}

async function enviarTelegram(env, texto, botones) {
	const parametrosTelegram = { chat_id: env.TELEGRAM_CHAT_ID, parse_mode: "HTML", text: texto };
	if (botones) {
		parametrosTelegram.reply_markup = { inline_keyboard: botones };
	}
	return llamarTelegram(env, "sendMessage", parametrosTelegram);
}

async function buscarObtenidosSteam(env) {
	// Lista oficial de juegos de la cuenta (solo lectura); vacía si el perfil oculta los juegos
	const url = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${env.STEAM_API_KEY}&steamid=${env.STEAM_ID}&include_played_free_games=1`;
	const respuesta = await fetch(url);
	if (!respuesta.ok) {
		throw new Error(`Steam respondió ${respuesta.status}`);
	}
	const datosSteam = await respuesta.json();
	if (!datosSteam.response?.games) {
		throw new Error("Steam no devolvió tus juegos (¿perfil con detalles de juegos privados?)");
	}
	return new Set(datosSteam.response.games.map((juego) => `steam:${juego.appid}`));
}

async function leerLista(env, clave) {
	return new Set((await env.ALMACEN.get(clave, { type: "json" })) ?? []);
}

function armarAviso(juegos, avisados, obtenidos) {
	const lineas = ["🎁 <b>Juegos gratis ahora</b>"];
	const botones = [];
	for (const juego of juegos.slice(0, MAXIMO_JUEGOS_POR_AVISO)) {
		const yaLoTienes = obtenidos.has(juego.clave);
		let marca = "";
		if (yaLoTienes) {
			marca = "✅ ";
		} else if (!avisados.has(juego.clave)) {
			marca = "🆕 ";
		}
		let textoHasta = "";
		if (juego.hasta) {
			textoHasta = ` (hasta el ${juego.hasta})`;
		}
		lineas.push(`• ${marca}${escaparHtml(juego.titulo)} — ${juego.tienda}${textoHasta}`);
		// Los juegos que ya tienes no necesitan botones
		if (!yaLoTienes) {
			botones.push([
				{ text: `Obtener ${juego.titulo}`, url: juego.url },
				{ text: "✅ Ya lo tengo", callback_data: `${PREFIJO_YA_LO_TENGO}${juego.clave}` },
			]);
		}
	}
	if (juegos.some((juego) => juego.tienda === "Epic" && !obtenidos.has(juego.clave))) {
		botones.push([{ text: "Ver todos en Epic", url: URL_EPIC_GRATIS }]);
	}
	return { texto: lineas.join("\n"), botones };
}

async function revisarJuegosGratis(env) {
	const avisados = await leerLista(env, CLAVE_AVISADOS);
	const obtenidos = await leerLista(env, CLAVE_OBTENIDOS);
	const juegosGratis = [];
	const clavesDeTiendasCaidas = new Set();
	const errores = [];
	for (const [tienda, buscar] of [["Epic", buscarGratisEpic], ["Steam", buscarGratisSteam]]) {
		try {
			juegosGratis.push(...(await buscar()));
		} catch (error) {
			// Si una tienda falla, se conservan sus avisos anteriores para no repetirlos luego
			errores.push(`No se pudo revisar ${tienda}: ${error.message}`);
			const prefijo = `${tienda.toLowerCase()}:`;
			for (const clave of avisados) {
				if (clave.startsWith(prefijo)) {
					clavesDeTiendasCaidas.add(clave);
				}
			}
		}
	}
	// Solo se consulta tu biblioteca de Steam si hay algún regalo de Steam
	if (juegosGratis.some((juego) => juego.tienda === "Steam")) {
		try {
			for (const clave of await buscarObtenidosSteam(env)) {
				obtenidos.add(clave);
			}
		} catch (error) {
			errores.push(`No se pudo revisar tu biblioteca de Steam: ${error.message}`);
		}
	}
	let clavesVigentes = new Set(juegosGratis.map((juego) => juego.clave));

	// Solo se avisa si hay algún juego nuevo que todavía no tienes
	const hayNuevos = juegosGratis.some((juego) => !avisados.has(juego.clave) && !obtenidos.has(juego.clave));
	if (hayNuevos) {
		try {
			const { texto, botones } = armarAviso(juegosGratis, avisados, obtenidos);
			const mensaje = await enviarTelegram(env, texto, botones);
			// Se guarda el aviso para poder redibujarlo cuando pulses «Ya lo tengo»
			const ultimoAviso = { idMensaje: mensaje.message_id, juegos: juegosGratis, avisados: [...avisados], obtenidos: [...obtenidos] };
			try {
				await env.ALMACEN.put(CLAVE_ULTIMO_AVISO, JSON.stringify(ultimoAviso));
			} catch (error) {
				errores.push(`No se pudo guardar el último aviso: ${error.message}`);
			}
		} catch (error) {
			// Sin guardar las claves nuevas, se reintenta en la próxima ejecución
			errores.push(`No se pudo enviar el aviso: ${error.message}`);
			clavesVigentes = new Set([...clavesVigentes].filter((clave) => avisados.has(clave)));
		}
	}

	// Solo se guardan los regalos vigentes, así la lista no crece para siempre
	const clavesAGuardar = [...new Set([...clavesVigentes, ...clavesDeTiendasCaidas])].sort();
	// Solo se escribe si cambió, para gastar lo mínimo del límite gratuito de KV
	if (JSON.stringify(clavesAGuardar) !== JSON.stringify([...avisados].sort())) {
		try {
			await env.ALMACEN.put(CLAVE_AVISADOS, JSON.stringify(clavesAGuardar));
		} catch (error) {
			errores.push(`No se pudo guardar la lista de avisados: ${error.message}`);
		}
	}

	if (errores.length > 0) {
		console.error(errores.join("\n"));
		await enviarTelegram(env, `⚠️ <b>Problema al revisar juegos gratis</b>\n${escaparHtml(errores.join("\n"))}`);
	}
}

async function marcarYaLoTengo(env, consulta) {
	const clave = consulta.data.slice(PREFIJO_YA_LO_TENGO.length);
	const obtenidos = await leerLista(env, CLAVE_OBTENIDOS);
	obtenidos.add(clave);
	await env.ALMACEN.put(CLAVE_OBTENIDOS, JSON.stringify([...obtenidos]));
	await llamarTelegram(env, "answerCallbackQuery", { callback_query_id: consulta.id, text: "Marcado como obtenido ✅" });
	const ultimoAviso = await env.ALMACEN.get(CLAVE_ULTIMO_AVISO, { type: "json" });
	// Solo se redibuja el último aviso; los mensajes antiguos se quedan como están
	if (ultimoAviso?.idMensaje === consulta.message.message_id) {
		// Se suman los de Steam detectados al enviar el aviso, que no se guardan en la lista
		for (const claveObtenida of ultimoAviso.obtenidos) {
			obtenidos.add(claveObtenida);
		}
		const { texto, botones } = armarAviso(ultimoAviso.juegos, new Set(ultimoAviso.avisados), obtenidos);
		await llamarTelegram(env, "editMessageText", {
			chat_id: consulta.message.chat.id,
			message_id: consulta.message.message_id,
			parse_mode: "HTML",
			text: texto,
			reply_markup: { inline_keyboard: botones },
		});
	}
}

async function atenderTelegram(peticion, env) {
	// Solo Telegram conoce esta clave, así nadie más puede usar la dirección del Worker
	if (peticion.method !== "POST" || peticion.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
		return new Response("No autorizado", { status: 403 });
	}
	const actualizacion = await peticion.json();
	const consulta = actualizacion.callback_query;
	// Solo se aceptan botones pulsados por ti
	if (consulta?.data?.startsWith(PREFIJO_YA_LO_TENGO) && String(consulta.from.id) === String(env.TELEGRAM_CHAT_ID)) {
		try {
			await marcarYaLoTengo(env, consulta);
		} catch (error) {
			// Se responde OK igual para que Telegram no reenvíe el mismo toque una y otra vez
			console.error(`No se pudo marcar el juego: ${error.message}`);
		}
	}
	return new Response("OK");
}

export default {
	async scheduled(evento, env, contexto) {
		contexto.waitUntil(revisarJuegosGratis(env));
	},
	async fetch(peticion, env) {
		return atenderTelegram(peticion, env);
	},
};
