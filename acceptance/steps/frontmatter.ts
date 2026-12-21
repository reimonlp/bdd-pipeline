// The frontmatter of a role agent read as data: the subset of YAML these files need. Anything outside it is an error,
// because an agent file its tool cannot read disappears without a message.
import { isDeepStrictEqual } from 'node:util';

export type Dato = string | number | boolean | null | Dato[] | { [clave: string]: Dato };
type Mapa = { [clave: string]: Dato };

interface Linea {
	sangria: number;
	texto: string;
}

const CLAVE = /^([A-Za-z_][\w-]*):(?: +(.*))?$/;

/** A scalar without quotes, with YAML's own types. */
function escalar(texto: string): Dato {
	if (texto === '' || /^[-?:,[\]{}#&*!|>'"%@`]/.test(texto) || /: |:$| #/.test(texto)) throw new Error(`YAML inválido sin comillas: ${JSON.stringify(texto)}`);
	if (/^(true|false)$/i.test(texto)) return texto.toLowerCase() === 'true';
	if (/^(null|~)$/i.test(texto)) return null;
	return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(texto) ? Number(texto) : texto;
}

/** The value of a line after its key or dash: a scalar, or a flow list or map. */
function enLinea(texto: string): Dato {
	let i = 0;
	const saltar = () => {
		while (texto[i] === ' ') i++;
	};
	const exigir = (caracter: string) => {
		saltar();
		if (texto[i++] !== caracter) throw new Error(`YAML inválido, falta "${caracter}" en ${JSON.stringify(texto)}`);
	};
	const valor = (dentro: boolean): Dato => {
		saltar();
		const comillas = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')/.exec(texto.slice(i))?.[0];
		if (comillas) {
			i += comillas.length;
			return comillas.startsWith('"') ? (JSON.parse(comillas) as string) : comillas.slice(1, -1).replaceAll("''", "'");
		}
		if (texto[i] === '[') return coleccion(']', [] as Dato[], (lista) => lista.push(valor(true)));
		if (texto[i] === '{') {
			return coleccion('}', {} as Mapa, (mapa) => {
				saltar();
				const clave = /^[A-Za-z_][\w-]*(?=: )/.exec(texto.slice(i))?.[0];
				if (!clave) throw new Error(`YAML inválido, falta una clave en ${JSON.stringify(texto)}`);
				i += clave.length + 1;
				poner(mapa, clave, valor(true));
			});
		}
		const plano = (dentro ? /^[^,[\]{}]*/ : /^.*/).exec(texto.slice(i))?.[0] ?? '';
		i += plano.length;
		return escalar(plano.trim());
	};
	const coleccion = <T extends Dato>(cierre: string, destino: T, leerUno: (destino: T) => void): T => {
		i++;
		saltar();
		while (texto[i] !== cierre) {
			leerUno(destino);
			saltar();
			if (texto[i] !== cierre) exigir(',');
			saltar();
		}
		i++;
		return destino;
	};
	const leido = valor(false);
	saltar();
	if (i < texto.length) throw new Error(`YAML inválido, sobra texto en ${JSON.stringify(texto)}`);
	return leido;
}

function poner(mapa: Mapa, clave: string, valor: Dato): void {
	if (Object.hasOwn(mapa, clave)) throw new Error(`la clave "${clave}" está repetida`);
	mapa[clave] = valor;
}

const esItem = (linea: Linea) => linea.texto.startsWith('- ');

/** The block that starts at the first of `lineas`, taking its lines out of them. */
function bloque(lineas: Linea[]): Dato {
	const { sangria } = lineas[0];
	if (esItem(lineas[0])) {
		const lista: Dato[] = [];
		while (lineas[0]?.sangria === sangria && esItem(lineas[0])) {
			const contenido = lineas[0].texto.slice(2).trimStart();
			if (CLAVE.test(contenido)) {
				// A map whose first key is on the dash's line: its keys line up with that one.
				lineas[0] = { sangria: sangria + lineas[0].texto.length - contenido.length, texto: contenido };
				lista.push(bloque(lineas));
			} else {
				lineas.shift();
				lista.push(enLinea(contenido));
			}
		}
		return lista;
	}
	const mapa: Mapa = {};
	while (lineas[0]?.sangria === sangria && !esItem(lineas[0])) {
		const { texto } = lineas.shift() as Linea;
		const partes = CLAVE.exec(texto);
		if (!partes) throw new Error(`YAML inválido, no es «clave: valor»: ${JSON.stringify(texto)}`);
		const siguiente = lineas[0] as Linea | undefined;
		const anidado = siguiente !== undefined && (siguiente.sangria > sangria || (siguiente.sangria === sangria && esItem(siguiente)));
		poner(mapa, partes[1], partes[2] ? enLinea(partes[2]) : anidado ? bloque(lineas) : null);
	}
	return mapa;
}

/** The two parts of an agent file: the block between the first two `---` lines, as data, and the text after it. */
export function partirAgente(texto: string): { campos: Mapa; cuerpo: string } {
	const partes = /^---\n([\s\S]*?\n)---\n([\s\S]*)$/.exec(texto);
	if (!partes) throw new Error(`no empieza con un frontmatter entre dos líneas "---":\n${texto.slice(0, 200)}`);
	const lineas = partes[1]
		.split('\n')
		.filter((l) => l.trim() !== '')
		.map((l) => {
			if (/^ *\t/.test(l)) throw new Error(`YAML inválido, sangría con tabulador: ${JSON.stringify(l)}`);
			return { sangria: l.length - l.trimStart().length, texto: l.trim() };
		});
	const campos = bloque(lineas);
	if (lineas.length > 0) throw new Error(`YAML inválido, sangría inesperada: ${JSON.stringify(lineas[0].texto)}`);
	if (!esMapa(campos)) throw new Error('el frontmatter no es un mapa');
	return { campos, cuerpo: partes[2] };
}

export function esMapa(dato: unknown): dato is Mapa {
	return typeof dato === 'object' && dato !== null && !Array.isArray(dato);
}

/** Fails with both values when they are not the same data. */
export function exigirIgual(que: string, real: unknown, esperado: unknown): void {
	if (!isDeepStrictEqual(real, esperado)) throw new Error(`${que} es ${JSON.stringify(real)}, esperaba ${JSON.stringify(esperado)}`);
}
