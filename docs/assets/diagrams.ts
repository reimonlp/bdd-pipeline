// Draws the README's "How it works" illustrations as SVG: the chain of roles and
// the loop every role runs, in English and Spanish, for GitHub's light and dark
// themes. The READMEs pick the theme with <picture>.
// Regenerate after changing a role or a label: node docs/assets/diagrams.ts
import { writeFileSync } from 'node:fs';

type Tema = 'light' | 'dark';
type Idioma = 'en' | 'es';

interface Paleta {
	panel: string;
	panelBorde: string;
	tarjeta: string;
	tarjetaBorde: string;
	texto: string;
	tenue: string;
	cano: string;
	icono: string;
	placa: string;
	placaTexto: string;
	verde: string;
	exito: string;
	rojo: string;
	humano: string;
}

// GitHub's own light and dark surfaces and text colors, plus the logo's slate plate and green light (`verde`).
const PALETAS: Record<Tema, Paleta> = {
	light: {
		panel: '#f6f8fa',
		panelBorde: '#d0d7de',
		tarjeta: '#ffffff',
		tarjetaBorde: '#d0d7de',
		texto: '#1f2328',
		tenue: '#59636e',
		cano: '#8c959f',
		icono: '#0f172a',
		placa: '#0f172a',
		placaTexto: '#ffffff',
		verde: '#10b981',
		exito: '#1a7f37',
		rojo: '#d1242f',
		humano: '#bf8700'
	},
	dark: {
		panel: '#151b23',
		panelBorde: '#3d444d',
		tarjeta: '#0d1117',
		tarjetaBorde: '#3d444d',
		texto: '#f0f6fc',
		tenue: '#9198a1',
		cano: '#656c76',
		icono: '#d1d9e0',
		placa: '#f1f5f9',
		placaTexto: '#0f172a',
		verde: '#059669',
		exito: '#3fb950',
		rojo: '#f85149',
		humano: '#d29922'
	}
};

const TEXTOS = {
	en: {
		especificar: '1 · Specify',
		especificarDonde: 'main checkout',
		implementar: '2 · Implement',
		implementarDonde: 'shared worktree',
		aprobar: ['you approve', 'the scenarios'],
		integracion: ['integration', 'branch'],
		leyendaGate: 'gate: plain code runs the role’s steps. Green goes on, red sends the role back.',
		lanzar: 'launch prompt',
		agente: 'role agent',
		agenteHace: 'commits its work',
		detiene: 'stops',
		rojo: 'red: back with the first failing step',
		verde: 'green: the next role'
	},
	es: {
		especificar: '1 · Especificar',
		especificarDonde: 'checkout principal',
		implementar: '2 · Implementar',
		implementarDonde: 'worktree compartido',
		aprobar: ['aprobación de', 'los escenarios'],
		integracion: ['rama de', 'integración'],
		leyendaGate: 'gate: código que ejecuta los pasos del rol. En verde sigue, en rojo el rol vuelve.',
		lanzar: 'prompt del rol',
		agente: 'agente del rol',
		agenteHace: 'hace commit de su trabajo',
		detiene: 'se detiene',
		rojo: 'rojo: vuelve con el primer paso que falló',
		verde: 'verde: el rol siguiente'
	}
} satisfies Record<Idioma, Record<string, string | string[]>>;

const FUENTE = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace`;

/** Line icons on a 20×20 grid, drawn with the current stroke. */
const ICONOS: Record<string, string> = {
	analyst: '<circle cx="8.5" cy="8.5" r="5.5"/><path d="M12.6 12.6 17.5 17.5"/>',
	'spec-writer': '<path d="M5 2h7l4 4v12H5z"/><path d="M12 2v4h4M8 10h5M8 13h5"/>',
	'gherkin-writer': '<circle cx="4" cy="5" r="1.2"/><circle cx="4" cy="10" r="1.2"/><circle cx="4" cy="15" r="1.2"/><path d="M8 5h9M8 10h9M8 15h6"/>',
	core: '<path d="M10 2 17 6v8l-7 4-7-4V6z"/><path d="M3 6l7 4 7-4M10 10v8"/>',
	acceptance: '<rect x="3" y="3" width="14" height="14" rx="3"/><path d="M6.5 10.2 9 12.7l4.5-5"/>',
	ui: '<rect x="2" y="4" width="16" height="12" rx="2"/><path d="M2 8h16"/><circle cx="5" cy="6" r=".4"/><circle cx="7" cy="6" r=".4"/>',
	cleaner: '<path d="M9 2.5 10.6 7.4 15.5 9 10.6 10.6 9 15.5 7.4 10.6 2.5 9 7.4 7.4z"/><path d="M15.5 13.5v4M13.5 15.5h4"/>',
	architect: '<path d="M10 3l8 4-8 4-8-4z"/><path d="M2 11l8 4 8-4"/>',
	hardener: '<path d="M10 2l7 3v5c0 4-3 7-7 8-4-1-7-4-7-8V5z"/><path d="M7 10l2 2 4-4"/>',
	qa: '<path d="M2 10c3-5 13-5 16 0-3 5-13 5-16 0z"/><circle cx="10" cy="10" r="2.5"/>',
	integration: '<circle cx="5" cy="4" r="2"/><circle cx="5" cy="16" r="2"/><circle cx="15" cy="8" r="2"/><path d="M5 6v8M15 10c0 3-4 3-8.3 5"/>',
	aprobar: '<circle cx="10" cy="10" r="7.5"/><path d="M6.5 10.2 9 12.7l4.5-5"/>',
	agente: '<rect x="4" y="6" width="12" height="10" rx="3"/><path d="M10 3v3M7.5 11h.01M12.5 11h.01M2 11h2M16 11h2"/>'
};

function icono(nombre: string, x: number, y: number, color: string): string {
	return `<g transform="translate(${x} ${y})" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONOS[nombre]}</g>`;
}

function estilo(p: Paleta): string {
	return `<style>text{font-family:${FUENTE};fill:${p.texto}}.mono{font-family:${MONO}}.tenue{fill:${p.tenue}}</style>`;
}

function flecha(id: string, color: string): string {
	return `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="${color}"/></marker>`;
}

/** The gate as a small plate with the logo's green light. */
function gate(cx: number, cy: number, p: Paleta): string {
	return `<rect x="${cx - 11}" y="${cy - 11}" width="22" height="22" rx="6" fill="${p.placa}"/><circle cx="${cx}" cy="${cy}" r="4.2" fill="${p.verde}"/>`;
}

const ANCHO = 820;
const COLUMNA = 150;
const HUECO = 56;
const ALTO_TARJETA = 50;
const X = [0, 1, 2, 3].map((i) => 26 + i * (COLUMNA + HUECO));

interface Nodo {
	col: number;
	y: number;
	icono: string;
	lineas: string[];
	humano?: boolean;
}

function tarjeta(n: Nodo, p: Paleta): string {
	const x = X[n.col];
	const borde = n.humano ? `stroke="${p.humano}" stroke-dasharray="5 4"` : `stroke="${p.tarjetaBorde}"`;
	const color = n.humano ? p.humano : p.icono;
	const cy = n.y + ALTO_TARJETA / 2;
	const textos =
		n.lineas.length === 1
			? `<text x="${x + 42}" y="${cy + 5}" font-size="14" font-weight="600">${n.lineas[0]}</text>`
			: `<text x="${x + 42}" y="${cy - 3}" font-size="13" font-weight="600">${n.lineas[0]}</text><text x="${x + 42}" y="${cy + 13}" font-size="13" font-weight="600">${n.lineas[1]}</text>`;
	return `<rect x="${x}" y="${n.y}" width="${COLUMNA}" height="${ALTO_TARJETA}" rx="10" fill="${p.tarjeta}" ${borde} stroke-width="1.5"/>${icono(n.icono, x + 13, cy - 10, color)}${textos}`;
}

/** A pipe between two side-by-side cards of a row, with the gate between them when the step is gated. */
function caño(desde: number, hasta: number, y: number, p: Paleta, conGate: boolean): string {
	const cy = y + ALTO_TARJETA / 2;
	const derecha = hasta > desde;
	const x1 = derecha ? X[desde] + COLUMNA : X[desde];
	const x2 = derecha ? X[hasta] - 2 : X[hasta] + COLUMNA + 2;
	const medio = (x1 + x2) / 2;
	const linea = `<path d="M${x1} ${cy}H${x2}" stroke="${p.cano}" stroke-width="2.5" fill="none" marker-end="url(#punta)"/>`;
	return linea + (conGate ? gate(medio, cy, p) : '');
}

/** A pipe straight down from one row to the next, in the same column. */
function bajada(col: number, desdeY: number, hastaY: number, p: Paleta, conGate: boolean): string {
	const x = X[col] + COLUMNA / 2;
	const y1 = desdeY + ALTO_TARJETA;
	const y2 = hastaY - 2;
	const linea = `<path d="M${x} ${y1}V${y2}" stroke="${p.cano}" stroke-width="2.5" fill="none" marker-end="url(#punta)"/>`;
	return linea + (conGate ? gate(x, (y1 + y2) / 2, p) : '');
}

function cadena(t: (typeof TEXTOS)[Idioma], p: Paleta): string {
	const filaA = 58;
	const filaB = 192;
	const filaC = 300;
	const nodos: Nodo[] = [
		{ col: 0, y: filaA, icono: 'analyst', lineas: ['analyst'] },
		{ col: 1, y: filaA, icono: 'spec-writer', lineas: ['spec-writer'] },
		{ col: 2, y: filaA, icono: 'gherkin-writer', lineas: ['gherkin-writer'] },
		{ col: 3, y: filaA, icono: 'aprobar', lineas: t.aprobar, humano: true },
		{ col: 3, y: filaB, icono: 'core', lineas: ['core'] },
		{ col: 2, y: filaB, icono: 'acceptance', lineas: ['acceptance'] },
		{ col: 1, y: filaB, icono: 'ui', lineas: ['ui'] },
		{ col: 0, y: filaB, icono: 'cleaner', lineas: ['cleaner'] },
		{ col: 0, y: filaC, icono: 'architect', lineas: ['architect'] },
		{ col: 1, y: filaC, icono: 'hardener', lineas: ['hardener'] },
		{ col: 2, y: filaC, icono: 'qa', lineas: ['qa'] },
		{ col: 3, y: filaC, icono: 'integration', lineas: t.integracion }
	];
	const alto = 430;
	const panel = (y: number, h: number, titulo: string, donde: string) =>
		`<rect x="8" y="${y}" width="${ANCHO - 16}" height="${h}" rx="14" fill="${p.panel}" stroke="${p.panelBorde}"/>` +
		`<text x="26" y="${y + 26}" font-size="13"><tspan font-weight="700">${titulo}</tspan><tspan dx="8" class="tenue">${donde}</tspan></text>`;
	const caños = [
		caño(0, 1, filaA, p, true),
		caño(1, 2, filaA, p, true),
		caño(2, 3, filaA, p, true),
		bajada(3, filaA, filaB, p, false),
		caño(3, 2, filaB, p, true),
		caño(2, 1, filaB, p, true),
		caño(1, 0, filaB, p, true),
		bajada(0, filaB, filaC, p, true),
		caño(0, 1, filaC, p, true),
		caño(1, 2, filaC, p, true),
		caño(2, 3, filaC, p, true)
	];
	const leyendaY = 404;
	const leyenda =
		gate(37, leyendaY - 4, p) +
		`<text x="56" y="${leyendaY + 1}" font-size="12.5" class="tenue">${t.leyendaGate}</text>`;
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ANCHO} ${alto}" width="${ANCHO}" height="${alto}" role="img" aria-label="${t.especificar} → ${t.implementar}">` +
		`<defs>${flecha('punta', p.cano)}</defs>${estilo(p)}` +
		panel(8, 122, t.especificar, t.especificarDonde) +
		panel(142, 230, t.implementar, t.implementarDonde) +
		caños.join('') +
		nodos.map((n) => tarjeta(n, p)).join('') +
		leyenda +
		`</svg>\n`
	);
}

function ciclo(t: (typeof TEXTOS)[Idioma], p: Paleta): string {
	const alto = 280;
	const cy = 130;
	// The terminal that prints the launch prompt.
	const tx = 20;
	const ty = cy - 36;
	const terminal =
		`<rect x="${tx}" y="${ty}" width="200" height="72" rx="10" fill="${p.tarjeta}" stroke="${p.tarjetaBorde}" stroke-width="1.5"/>` +
		`<path d="M${tx} ${ty + 22}h200" stroke="${p.tarjetaBorde}" stroke-width="1.5"/>` +
		[0, 1, 2].map((i) => `<circle cx="${tx + 14 + i * 12}" cy="${ty + 11}" r="3.5" fill="${p.cano}"/>`).join('') +
		`<text x="${tx + 16}" y="${ty + 52}" font-size="14" class="mono"><tspan fill="${p.exito}">$</tspan> bdd-pipeline next</text>`;
	// The role's agent.
	const ax = 340;
	const ay = cy - 36;
	const agente =
		`<rect x="${ax}" y="${ay}" width="220" height="72" rx="10" fill="${p.tarjeta}" stroke="${p.tarjetaBorde}" stroke-width="1.5"/>` +
		icono('agente', ax + 16, ay + 26, p.icono) +
		`<text x="${ax + 48}" y="${ay + 32}" font-size="14" font-weight="600">${t.agente}</text>` +
		`<text x="${ax + 48}" y="${ay + 52}" font-size="12.5" class="tenue">${t.agenteHace}</text>`;
	// The gate, drawn as the logo's plate.
	const lado = 108;
	const gx = 680;
	const gy = cy - lado / 2;
	const placa =
		`<rect x="${gx}" y="${gy}" width="${lado}" height="${lado}" rx="26" fill="${p.placa}"/>` +
		`<circle cx="${gx + lado - 24}" cy="${gy + 24}" r="7" fill="${p.verde}"/>` +
		`<text x="${gx + lado / 2}" y="${gy + lado / 2 + 12}" text-anchor="middle" font-size="30" font-weight="700" style="fill:${p.placaTexto}">gate</text>`;
	const recta = (x1: number, x2: number, etiqueta: string) =>
		`<path d="M${x1} ${cy}H${x2}" stroke="${p.cano}" stroke-width="2.5" fill="none" marker-end="url(#punta)"/>` +
		`<text x="${(x1 + x2) / 2}" y="${cy - 12}" text-anchor="middle" font-size="12.5" class="tenue">${etiqueta}</text>`;
	// Red goes back over the top to the agent; green goes under everything to the next launch.
	const rojoFin = ax + 170;
	const rojo =
		`<path d="M${gx + 16} ${gy + 8} C ${gx - 40} ${gy - 64}, ${rojoFin + 30} ${ay - 64}, ${rojoFin} ${ay - 2}" stroke="${p.rojo}" stroke-width="2.5" fill="none" marker-end="url(#rojo)"/>` +
		`<text x="${(gx + rojoFin) / 2 + 8}" y="${gy - 46}" text-anchor="middle" font-size="12.5" style="fill:${p.rojo}">${t.rojo}</text>`;
	const verdeFin = tx + 100;
	const verde =
		`<path d="M${gx + lado / 2} ${gy + lado + 2} C ${gx + lado / 2} ${alto - 4}, ${verdeFin} ${alto - 4}, ${verdeFin} ${ty + 74}" stroke="${p.exito}" stroke-width="2.5" fill="none" marker-end="url(#verde)"/>` +
		`<text x="${(gx + lado / 2 + verdeFin) / 2}" y="${alto - 8}" text-anchor="middle" font-size="12.5" style="fill:${p.exito}">${t.verde}</text>`;
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ANCHO} ${alto}" width="${ANCHO}" height="${alto}" role="img" aria-label="bdd-pipeline next → ${t.agente} → gate">` +
		`<defs>${flecha('punta', p.cano)}${flecha('rojo', p.rojo)}${flecha('verde', p.exito)}</defs>${estilo(p)}` +
		recta(tx + 200, ax - 2, t.lanzar) +
		recta(ax + 220, gx - 2, t.detiene) +
		rojo +
		verde +
		terminal +
		agente +
		placa +
		`</svg>\n`
	);
}

const dir = new URL('.', import.meta.url);
for (const idioma of ['en', 'es'] as const) {
	for (const tema of ['light', 'dark'] as const) {
		const sufijo = `${idioma === 'en' ? '' : '-es'}-${tema}.svg`;
		writeFileSync(new URL(`how-chain${sufijo}`, dir), cadena(TEXTOS[idioma], PALETAS[tema]));
		writeFileSync(new URL(`how-loop${sufijo}`, dir), ciclo(TEXTOS[idioma], PALETAS[tema]));
	}
}
