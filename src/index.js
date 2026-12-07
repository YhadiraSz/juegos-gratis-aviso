// Avisa por Telegram cuando Epic Games o Steam regalan juegos.

const URL_EPIC = "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=es-ES&country=PE";
const URL_EPIC_GRATIS = "https://store.epicgames.com/es-ES/free-games";
// Juegos (category1=998) gratis (maxprice=free) que normalmente cuestan dinero (specials=1)
const URL_STEAM = "https://store.steampowered.com/search/results/?maxprice=free&specials=1&category1=998&json=1&cc=PE&l=spanish";
// Claves comunes a todos: regalos ya anunciados y lista de personas suscritas
const CLAVE_AVISADOS = "juegos_avisados";
const CLAVE_SUSCRIPTORES = "suscriptores";
// Juegos que cada persona ya tiene (marcados con «Ya lo tengo»); se guardan para siempre
const PREFIJO_OBTENIDOS = "obtenidos:";
const PREFIJO_ULTIMO_AVISO = "ultimo_aviso:";
const PREFIJO_YA_LO_TENGO = "tengo:";
// Tope para no pasar el límite de Telegram (4096 caracteres por mensaje)
const MAXIMO_JUEGOS_POR_AVISO = 40;
// Cloudflare gratis permite 50 llamadas por ejecución: un mensaje por persona más las tiendas
const MAXIMO_SUSCRIPTORES = 45;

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

async function enviarTelegram(env, idChat, texto, botones) {
	const parametrosTelegram = { chat_id: idChat, parse_mode: "HTML", text: texto };
	if (botones) {
		parametrosTelegram.reply_markup = { inline_keyboard: botones };
	}
	return llamarTelegram(env, "sendMessage", parametrosTelegram);
}

async function buscarObtenidosSteam(env) {
	// Lista oficial de juegos de la cuenta (solo lectura); vacía si el perfil oculta los juegos
	const url = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${env.STEAM_API_KEY}&steamid=${env.STEAM_ID}&include_played_free_games=1`;
	const datosSteam = await descargarJson(url);
	if (!datosSteam.response?.games) {
		throw new Error("Steam no devolvió tus juegos (¿perfil con detalles de juegos privados?)");
	}
	return new Set(datosSteam.response.games.map((juego) => `steam:${juego.appid}`));
}

async function leerLista(env, clave) {
	return new Set((await env.ALMACEN.get(clave, { type: "json" })) ?? []);
}

async function guardarLista(env, clave, lista) {
	await env.ALMACEN.put(clave, JSON.stringify([...lista]));
}

function esDuena(env, idChat) {
	return String(idChat) === String(env.TELEGRAM_CHAT_ID);
}

async function leerSuscriptores(env) {
	// La dueña del bot va primero y siempre recibe los avisos
	return new Set([String(env.TELEGRAM_CHAT_ID), ...(await leerLista(env, CLAVE_SUSCRIPTORES))]);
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

async function buscarJuegosGratis(avisados, errores) {
	const juegosGratis = [];
	const clavesDeTiendasCaidas = new Set();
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
	return { juegosGratis, clavesDeTiendasCaidas };
}

async function leerObtenidos(env, idChat, juegos, errores) {
	const obtenidos = await leerLista(env, PREFIJO_OBTENIDOS + idChat);
	// Solo la dueña tiene conectada su biblioteca de Steam, y solo se consulta si hay regalos de Steam
	if (esDuena(env, idChat) && env.STEAM_API_KEY && juegos.some((juego) => juego.tienda === "Steam")) {
		try {
			for (const clave of await buscarObtenidosSteam(env)) {
				obtenidos.add(clave);
			}
		} catch (error) {
			errores.push(`No se pudo revisar tu biblioteca de Steam: ${error.message}`);
		}
	}
	return obtenidos;
}

// Manda a una persona su lista; con soloSiHayNuevos no molesta si ya tiene todo lo nuevo
async function avisarAPersona(env, idChat, juegos, avisados, errores, soloSiHayNuevos) {
	const obtenidos = await leerObtenidos(env, idChat, juegos, errores);
	const hayNuevos = juegos.some((juego) => !avisados.has(juego.clave) && !obtenidos.has(juego.clave));
	if (soloSiHayNuevos && !hayNuevos) {
		return;
	}
	if (juegos.length === 0) {
		let texto = "Ahora mismo no hay juegos gratis. Te aviso cuando salga alguno 🎮";
		if (errores.some((error) => error.startsWith("No se pudo revisar"))) {
			texto = "No pude revisar las tiendas ahora mismo, prueba más tarde 🙏";
		}
		await enviarTelegram(env, idChat, texto);
		return;
	}
	const { texto, botones } = armarAviso(juegos, avisados, obtenidos);
	const mensaje = await enviarTelegram(env, idChat, texto, botones);
	// Se guarda el aviso para poder redibujarlo cuando pulse «Ya lo tengo»
	const ultimoAviso = { idMensaje: mensaje.message_id, juegos, avisados: [...avisados], obtenidos: [...obtenidos] };
	try {
		await env.ALMACEN.put(PREFIJO_ULTIMO_AVISO + idChat, JSON.stringify(ultimoAviso));
	} catch (error) {
		errores.push(`No se pudo guardar el último aviso de ${idChat}: ${error.message}`);
	}
}

async function avisarErrores(env, errores) {
	if (errores.length === 0) {
		return;
	}
	console.error(errores.join("\n"));
	// Los problemas solo se le cuentan a la dueña del bot; se recorta para no pasar el límite de Telegram
	const detalle = escaparHtml(errores.join("\n").slice(0, 3500));
	await enviarTelegram(env, env.TELEGRAM_CHAT_ID, `⚠️ <b>Problema al revisar juegos gratis</b>\n${detalle}`);
}

async function revisarJuegosGratis(env) {
	const errores = [];
	const avisados = await leerLista(env, CLAVE_AVISADOS);
	const { juegosGratis, clavesDeTiendasCaidas } = await buscarJuegosGratis(avisados, errores);
	let clavesVigentes = new Set(juegosGratis.map((juego) => juego.clave));

	if (juegosGratis.some((juego) => !avisados.has(juego.clave))) {
		const suscriptores = await leerSuscriptores(env);
		// Personas revisadas sin error (con o sin mensaje, si ya tenían todo lo nuevo)
		let personasAtendidas = 0;
		let hayBloqueados = false;
		for (const idChat of [...suscriptores].slice(0, MAXIMO_SUSCRIPTORES)) {
			try {
				await avisarAPersona(env, idChat, juegosGratis, avisados, errores, true);
				personasAtendidas += 1;
			} catch (error) {
				// Quien bloqueó el bot deja de recibir avisos
				if (error.message.startsWith("Telegram respondió 403")) {
					suscriptores.delete(idChat);
					hayBloqueados = true;
				} else {
					errores.push(`No se pudo avisar a ${idChat}: ${error.message}`);
				}
			}
		}
		if (suscriptores.size > MAXIMO_SUSCRIPTORES) {
			errores.push(`Hay ${suscriptores.size} personas suscritas; solo se avisó a las primeras ${MAXIMO_SUSCRIPTORES}.`);
		}
		if (hayBloqueados) {
			// La dueña no se guarda en la lista: se añade sola al leerla
			suscriptores.delete(String(env.TELEGRAM_CHAT_ID));
			try {
				await guardarLista(env, CLAVE_SUSCRIPTORES, suscriptores);
			} catch (error) {
				errores.push(`No se pudo actualizar la lista de suscriptores: ${error.message}`);
			}
		}
		// Si no le llegó a nadie, no se marcan como avisados para reintentar en la próxima ejecución
		if (personasAtendidas === 0) {
			clavesVigentes = new Set([...clavesVigentes].filter((clave) => avisados.has(clave)));
		}
	}

	// Solo se guardan los regalos vigentes, así la lista no crece para siempre
	const clavesAGuardar = [...new Set([...clavesVigentes, ...clavesDeTiendasCaidas])].sort();
	// Solo se escribe si cambió, para gastar lo mínimo del límite gratuito de KV
	if (JSON.stringify(clavesAGuardar) !== JSON.stringify([...avisados].sort())) {
		try {
			await guardarLista(env, CLAVE_AVISADOS, clavesAGuardar);
		} catch (error) {
			errores.push(`No se pudo guardar la lista de avisados: ${error.message}`);
		}
	}
	await avisarErrores(env, errores);
}

// Manda al momento la lista de juegos gratis actuales, con ✅ los que ya tiene
async function mostrarJuegosActuales(env, idChat) {
	const errores = [];
	const avisados = await leerLista(env, CLAVE_AVISADOS);
	const { juegosGratis } = await buscarJuegosGratis(avisados, errores);
	await avisarAPersona(env, idChat, juegosGratis, avisados, errores, false);
	// A la dueña se le cuentan los problemas; de otras personas solo quedan en el registro
	if (esDuena(env, idChat)) {
		await avisarErrores(env, errores);
	} else if (errores.length > 0) {
		console.error(errores.join("\n"));
	}
}

async function suscribir(env, idChat) {
	const suscriptores = await leerLista(env, CLAVE_SUSCRIPTORES);
	// Solo se escribe si es nueva, para gastar lo mínimo del límite gratuito de KV
	if (!esDuena(env, idChat) && !suscriptores.has(String(idChat))) {
		suscriptores.add(String(idChat));
		await guardarLista(env, CLAVE_SUSCRIPTORES, suscriptores);
	}
	await enviarTelegram(env, idChat, "¡Hola! 👋 Te avisaré cuando Epic Games o Steam regalen juegos.\n/juegos: ver los juegos gratis de ahora\n/salir: dejar de recibir avisos");
	await mostrarJuegosActuales(env, idChat);
}

async function desuscribir(env, idChat) {
	if (esDuena(env, idChat)) {
		await enviarTelegram(env, idChat, "Eres la dueña del bot: siempre recibes los avisos.");
		return;
	}
	const suscriptores = await leerLista(env, CLAVE_SUSCRIPTORES);
	if (suscriptores.delete(String(idChat))) {
		await guardarLista(env, CLAVE_SUSCRIPTORES, suscriptores);
	}
	await enviarTelegram(env, idChat, "Listo, ya no te enviaré avisos. Si cambias de idea escribe /start.");
}

async function marcarYaLoTengo(env, consulta) {
	const idChat = consulta.message.chat.id;
	const clave = consulta.data.slice(PREFIJO_YA_LO_TENGO.length);
	const obtenidos = await leerLista(env, PREFIJO_OBTENIDOS + idChat);
	let seGuardo = true;
	let respuesta = "Marcado como obtenido ✅";
	// Si pulsa dos veces, no se vuelve a escribir
	if (!obtenidos.has(clave)) {
		obtenidos.add(clave);
		try {
			await guardarLista(env, PREFIJO_OBTENIDOS + idChat, obtenidos);
		} catch (error) {
			console.error(`No se pudo guardar lo obtenido de ${idChat}: ${error.message}`);
			seGuardo = false;
			respuesta = "No pude guardarlo, prueba otra vez 🙏";
		}
	}
	// Se responde siempre para que el botón no se quede cargando
	await llamarTelegram(env, "answerCallbackQuery", { callback_query_id: consulta.id, text: respuesta });
	const ultimoAviso = await env.ALMACEN.get(PREFIJO_ULTIMO_AVISO + idChat, { type: "json" });
	// Solo se redibuja el último aviso; los mensajes antiguos se quedan como están
	if (seGuardo && ultimoAviso?.idMensaje === consulta.message.message_id) {
		// Se suman los de Steam detectados al enviar el aviso, que no se guardan en la lista
		for (const claveObtenida of ultimoAviso.obtenidos) {
			obtenidos.add(claveObtenida);
		}
		const { texto, botones } = armarAviso(ultimoAviso.juegos, new Set(ultimoAviso.avisados), obtenidos);
		await llamarTelegram(env, "editMessageText", {
			chat_id: idChat,
			message_id: consulta.message.message_id,
			parse_mode: "HTML",
			text: texto,
			reply_markup: { inline_keyboard: botones },
		});
	}
}

async function atenderActualizacion(env, actualizacion) {
	const consulta = actualizacion.callback_query;
	if (consulta?.data?.startsWith(PREFIJO_YA_LO_TENGO)) {
		await marcarYaLoTengo(env, consulta);
		return;
	}
	const mensaje = actualizacion.message;
	// Solo se atienden chats privados, no grupos
	if (mensaje?.chat?.type !== "private") {
		return;
	}
	// Se toma solo la primera palabra, así «/start algo» también sirve pero «/startx» no
	const comando = (mensaje.text ?? "").split(" ")[0];
	if (comando === "/start") {
		await suscribir(env, mensaje.chat.id);
	} else if (comando === "/juegos") {
		await mostrarJuegosActuales(env, mensaje.chat.id);
	} else if (comando === "/salir") {
		await desuscribir(env, mensaje.chat.id);
	}
}

async function atenderTelegram(peticion, env) {
	// Solo Telegram conoce esta clave, así nadie más puede usar la dirección del Worker
	if (peticion.method !== "POST" || peticion.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
		return new Response("No autorizado", { status: 403 });
	}
	try {
		await atenderActualizacion(env, await peticion.json());
	} catch (error) {
		// Se responde OK igual para que Telegram no reenvíe lo mismo una y otra vez
		console.error(`No se pudo atender a Telegram: ${error.message}`);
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
