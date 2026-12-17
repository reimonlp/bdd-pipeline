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
	punto: string;
	puntoOp: number;
	tarjeta: string;
	tarjetaFin: string;
	tarjetaBorde: string;
	sombra: string;
	sombraOp: number;
	texto: string;
	tenue: string;
	cano: string;
	specAccent: string;
	specBg: string;
	specBorde: string;
	implAccent: string;
	implBg: string;
	implBorde: string;
	humano: string;
	humanoTexto: string;
	humanoBg: string;
	exito: string;
	exitoTexto: string;
	exitoBg: string;
	exitoBorde: string;
	rojo: string;
	rojoBg: string;
	rojoBorde: string;
	placaIni: string;
	placaMid: string;
	placaFin: string;
	placaBordeIni: string;
	placaBordeFin: string;
	placaTexto: string;
	placaTenue: string;
	placaChip: string;
	placaChipBorde: string;
	ledBrillo: string;
	ledCentro: string;
	ledBorde: string;
	ledAuraOp: number;
	termBar: string;
	termBg: string;
	pillBg: string;
	pillBorde: string;
}

// GitHub-native light and dark surfaces paired with the logo's slate plate,
// emerald gate indicator, indigo specification accent and warm amber checkpoint.
const PALETAS: Record<Tema, Paleta> = {
	light: {
		panel: '#f6f8fa',
		panelBorde: '#d8dee4',
		punto: '#94a3b8',
		puntoOp: 0.28,
		tarjeta: '#ffffff',
		tarjetaFin: '#fafbfc',
		tarjetaBorde: '#d0d7de',
		sombra: '#0f172a',
		sombraOp: 0.06,
		texto: '#1f2328',
		tenue: '#59636e',
		cano: '#8c959f',
		specAccent: '#2563eb',
		specBg: '#eff6ff',
		specBorde: '#bfdbfe',
		implAccent: '#059669',
		implBg: '#ecfdf5',
		implBorde: '#a7f3d0',
		humano: '#d97706',
		humanoTexto: '#92400e',
		humanoBg: '#fffbeb',
		exito: '#059669',
		exitoTexto: '#047857',
		exitoBg: '#ecfdf5',
		exitoBorde: '#6ee7b7',
		rojo: '#cf222e',
		rojoBg: '#fff1f2',
		rojoBorde: '#fda4af',
		placaIni: '#1e293b',
		placaMid: '#0f172a',
		placaFin: '#080e1c',
		placaBordeIni: 'rgba(255,255,255,0.22)',
		placaBordeFin: 'rgba(255,255,255,0.04)',
		placaTexto: '#f8fafc',
		placaTenue: '#94a3b8',
		placaChip: 'rgba(255,255,255,0.07)',
		placaChipBorde: 'rgba(255,255,255,0.12)',
		ledBrillo: '#6ee7b7',
		ledCentro: '#10b981',
		ledBorde: '#059669',
		ledAuraOp: 0.28,
		termBar: '#f0f3f6',
		termBg: '#ffffff',
		pillBg: '#ffffff',
		pillBorde: '#d0d7de'
	},
	dark: {
		panel: '#161b22',
		panelBorde: '#30363d',
		punto: '#484f58',
		puntoOp: 0.35,
		tarjeta: '#0d1117',
		tarjetaFin: '#11161f',
		tarjetaBorde: '#30363d',
		sombra: '#010409',
		sombraOp: 0.4,
		texto: '#f0f6fc',
		tenue: '#8b949e',
		cano: '#6e7681',
		specAccent: '#60a5fa',
		specBg: '#13233a',
		specBorde: '#1f4273',
		implAccent: '#34d399',
		implBg: '#0b2920',
		implBorde: '#165b45',
		humano: '#f59e0b',
		humanoTexto: '#fbbf24',
		humanoBg: '#271a07',
		exito: '#34d399',
		exitoTexto: '#34d399',
		exitoBg: '#0a261c',
		exitoBorde: '#196449',
		rojo: '#f85149',
		rojoBg: '#2a1215',
		rojoBorde: '#7d282c',
		placaIni: '#ffffff',
		placaMid: '#f1f5f9',
		placaFin: '#e2e8f0',
		placaBordeIni: 'rgba(255,255,255,0.9)',
		placaBordeFin: 'rgba(148,163,184,0.45)',
		placaTexto: '#0f172a',
		placaTenue: '#475569',
		placaChip: 'rgba(15,23,42,0.06)',
		placaChipBorde: 'rgba(15,23,42,0.12)',
		ledBrillo: '#34d399',
		ledCentro: '#059669',
		ledBorde: '#047857',
		ledAuraOp: 0.2,
		termBar: '#1c2128',
		termBg: '#0d1117',
		pillBg: '#0d1117',
		pillBorde: '#30363d'
	}
};

interface Textos {
	especificar: string;
	especificarDonde: string;
	implementar: string;
	implementarDonde: string;
	aprobado: string;
	aprobar: [string, string];
	integracion: [string, string];
	subtitulos: Record<string, string>;
	leyendaGate: string;
	leyendaHumano: string;
	lanzar: string;
	agente: string;
	agenteHace: string;
	agenteChip: string;
	detiene: string;
	hook: string;
	gateSub: string;
	gateChecks: [string, string, string, string, string, string];
	rojo: string;
	rojoAncho: number;
	verde: string;
	verdeAncho: number;
}

const TEXTOS: Record<Idioma, Textos> = {
	en: {
		especificar: 'Specify',
		especificarDonde: 'main checkout',
		implementar: 'Implement',
		implementarDonde: 'shared worktree',
		aprobado: 'approved',
		aprobar: ['you approve', 'the scenarios'],
		integracion: ['integration', 'branch'],
		subtitulos: {
			analyst: 'scope & L1',
			'spec-writer': 'domain rules',
			'gherkin-writer': 'BDD scenarios',
			core: 'domain logic',
			acceptance: 'APS steps',
			ui: 'views & flows',
			cleaner: 'clarity & DRY',
			architect: 'boundaries',
			hardener: 'edge cases',
			qa: 'manual checks'
		},
		leyendaGate: 'plain code runs each role’s checks — green advances, red returns',
		leyendaHumano: 'human checkpoint',
		lanzar: 'launch prompt',
		agente: 'role agent',
		agenteHace: 'commits its work',
		agenteChip: 'git commit + trailer',
		detiene: 'stops',
		hook: 'hook',
		gateSub: 'deterministic code',
		gateChecks: ['tests', 'acceptance', 'mutate', 'CRAP', 'files', 'trailer'],
		rojo: 'red · back with first failing step',
		rojoAncho: 218,
		verde: 'green · GATE OK → next role',
		verdeAncho: 208
	},
	es: {
		especificar: 'Especificar',
		especificarDonde: 'checkout principal',
		implementar: 'Implementar',
		implementarDonde: 'worktree compartido',
		aprobado: 'aprobado',
		aprobar: ['aprobación de', 'los escenarios'],
		integracion: ['rama de', 'integración'],
		subtitulos: {
			analyst: 'alcance L1',
			'spec-writer': 'reglas S1..',
			'gherkin-writer': 'escenarios BDD',
			core: 'lógica core',
			acceptance: 'pasos APS',
			ui: 'vistas',
			cleaner: 'limpieza',
			architect: 'estructura',
			hardener: 'casos límite',
			qa: 'revisión QA'
		},
		leyendaGate: 'código puro corre los pasos del rol — en verde sigue, en rojo vuelve',
		leyendaHumano: 'punto humano',
		lanzar: 'prompt del rol',
		agente: 'agente del rol',
		agenteHace: 'hace commit de su trabajo',
		agenteChip: 'git commit + trailer',
		detiene: 'se detiene',
		hook: 'hook',
		gateSub: 'código determinista',
		gateChecks: ['tests', 'aceptación', 'mutación', 'CRAP', 'archivos', 'trailer'],
		rojo: 'rojo · vuelve con el primer paso que falló',
		rojoAncho: 274,
		verde: 'verde · GATE OK → rol siguiente',
		verdeAncho: 228
	}
};

const FUENTE = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace`;

/** Line icons on a 20×20 grid, drawn with the current stroke. */
const ICONOS: Record<string, string> = {
	analyst: '<circle cx="8.5" cy="8.5" r="5.2"/><path d="M12.4 12.4 17 17"/>',
	'spec-writer': '<path d="M5 2.5h7l3.5 3.5v11.5H5z"/><path d="M12 2.5V6h3.5M7.8 10h4.8M7.8 13.2h4.8"/>',
	'gherkin-writer': '<circle cx="4.5" cy="5.5" r="1.2"/><circle cx="4.5" cy="10" r="1.2"/><circle cx="4.5" cy="14.5" r="1.2"/><path d="M8.2 5.5h8.3M8.2 10h8.3M8.2 14.5h5.5"/>',
	core: '<path d="M10 2.5 16.8 6.2v7.6L10 17.5l-6.8-3.7V6.2z"/><path d="M3.2 6.2 10 10l6.8-3.8M10 10v7.5"/>',
	acceptance: '<rect x="3.2" y="3.2" width="13.6" height="13.6" rx="3"/><path d="M6.8 10.2 9.1 12.5l4.4-4.8"/>',
	ui: '<rect x="2.5" y="4" width="15" height="12" rx="2.2"/><path d="M2.5 8h15"/><circle cx="5.2" cy="6" r=".5" fill="currentColor" stroke="none"/><circle cx="7.4" cy="6" r=".5" fill="currentColor" stroke="none"/>',
	cleaner: '<path d="M9 2.8 10.5 7.5 15.2 9 10.5 10.5 9 15.2 7.5 10.5 2.8 9 7.5 7.5z"/><path d="M15.2 13.5v3.6M13.4 15.3h3.6"/>',
	architect: '<path d="M10 3.2 17.2 6.8 10 10.4 2.8 6.8z"/><path d="M2.8 10.4 10 14l7.2-3.6M2.8 13.6 10 17.2l7.2-3.6"/>',
	hardener: '<path d="M10 2.5 16.5 5.2v4.8c0 3.8-2.8 6.6-6.5 7.6-3.7-1-6.5-3.8-6.5-7.6V5.2z"/><path d="M7.2 10.1 9.2 12.1 13.2 8"/>',
	qa: '<path d="M2.4 10c2.8-4.6 12.4-4.6 15.2 0-2.8 4.6-12.4 4.6-15.2 0z"/><circle cx="10" cy="10" r="2.4"/>',
	integration: '<circle cx="5.5" cy="4.5" r="2"/><circle cx="5.5" cy="15.5" r="2"/><circle cx="14.5" cy="8" r="2"/><path d="M5.5 6.5v7M14.5 10c0 2.8-3.6 2.8-7.4 4.6"/>',
	aprobar: '<circle cx="10" cy="10" r="7.2"/><path d="M6.8 10.2 9.1 12.5l4.4-4.8"/>',
	agente: '<rect x="4" y="6" width="12" height="10" rx="3"/><path d="M10 3v3M7.5 11h.01M12.5 11h.01M2 11h2M16 11h2"/>',
	rama: '<circle cx="4.5" cy="4" r="1.6"/><circle cx="4.5" cy="12" r="1.6"/><circle cx="11.5" cy="6.5" r="1.6"/><path d="M4.5 5.6v4.8M11.5 8.1c0 2-2.6 2.2-5.4 3.4"/>'
};

function esc(s: string): string {
	return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function icono(nombre: string, x: number, y: number, color: string, escala = 1): string {
	const t = escala === 1 ? `translate(${x} ${y})` : `translate(${x} ${y}) scale(${escala})`;
	return `<g transform="${t}" fill="none" stroke="${color}" color="${color}" stroke-width="${(1.7 / escala).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round">${ICONOS[nombre]}</g>`;
}

function defsComunes(p: Paleta): string {
	return (
		`<pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="9" cy="9" r="0.9" fill="${p.punto}" fill-opacity="${p.puntoOp}"/></pattern>` +
		`<filter id="card-shadow" x="-8%" y="-12%" width="116%" height="132%"><feGaussianBlur in="SourceAlpha" stdDeviation="2.5"/><feOffset dy="2" result="o"/><feFlood flood-color="${p.sombra}" flood-opacity="${p.sombraOp}"/><feComposite in2="o" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>` +
		`<linearGradient id="card-bg" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${p.tarjeta}"/><stop offset="100%" stop-color="${p.tarjetaFin}"/></linearGradient>` +
		`<linearGradient id="plate-bg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${p.placaIni}"/><stop offset="55%" stop-color="${p.placaMid}"/><stop offset="100%" stop-color="${p.placaFin}"/></linearGradient>` +
		`<linearGradient id="plate-rim" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="${p.placaBordeIni}"/><stop offset="100%" stop-color="${p.placaBordeFin}"/></linearGradient>` +
		`<radialGradient id="led-core" cx="35%" cy="30%" r="70%"><stop offset="0%" stop-color="${p.ledBrillo}"/><stop offset="50%" stop-color="${p.ledCentro}"/><stop offset="100%" stop-color="${p.ledBorde}"/></radialGradient>`
	);
}

function estilo(p: Paleta): string {
	return `<style>text{font-family:${FUENTE};fill:${p.texto}}.mono{font-family:${MONO}}.tenue{fill:${p.tenue}}</style>`;
}

function flecha(id: string, color: string): string {
	return `<marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="8.5" markerHeight="8.5" orient="auto-start-reverse"><path d="M0.5 1.2 9 5 0.5 8.8 2.4 5z" fill="${color}"/></marker>`;
}

/** The deterministic gate rendered as a miniature brand plate with a glowing green LED. */
function gateMini(cx: number, cy: number, p: Paleta): string {
	return (
		`<g filter="url(#card-shadow)">` +
		`<rect x="${cx - 11.5}" y="${cy - 11.5}" width="23" height="23" rx="6.5" fill="url(#plate-bg)" stroke="url(#plate-rim)" stroke-width="1"/>` +
		`<circle cx="${cx}" cy="${cy}" r="6.8" fill="${p.ledCentro}" fill-opacity="0.22"/>` +
		`<circle cx="${cx}" cy="${cy}" r="4.1" fill="url(#led-core)"/>` +
		`</g>`
	);
}

const ANCHO = 900;
const COLUMNA = 168;
const HUECO = 56;
const ALTO_TARJETA = 58;
const X = [0, 1, 2, 3].map((i) => 30 + i * (COLUMNA + HUECO));

type TipoNodo = 'spec' | 'impl' | 'humano' | 'exito';

interface Nodo {
	col: number;
	y: number;
	icono: string;
	titulo: string;
	subtitulo: string;
	tipo: TipoNodo;
}

function tarjeta(n: Nodo, p: Paleta): string {
	const x = X[n.col];
	const cy = n.y + ALTO_TARJETA / 2;
	let fondo = 'url(#card-bg)';
	let borde = `stroke="${p.tarjetaBorde}"`;
	let badgeBg = p.specBg;
	let badgeBorde = p.specBorde;
	let iconColor = p.specAccent;
	let titleColor = p.texto;
	let subColor = p.tenue;

	if (n.tipo === 'impl') {
		badgeBg = p.implBg;
		badgeBorde = p.implBorde;
		iconColor = p.implAccent;
	} else if (n.tipo === 'humano') {
		fondo = p.humanoBg;
		borde = `stroke="${p.humano}" stroke-dasharray="5 3.5"`;
		badgeBg = p.tarjeta;
		badgeBorde = p.humano;
		iconColor = p.humano;
		titleColor = p.humanoTexto;
		subColor = p.humanoTexto;
	} else if (n.tipo === 'exito') {
		fondo = p.exitoBg;
		borde = `stroke="${p.exitoBorde}"`;
		badgeBg = p.tarjeta;
		badgeBorde = p.exitoBorde;
		iconColor = p.exito;
		titleColor = p.exitoTexto;
		subColor = p.exitoTexto;
	}

	const dosLineas = n.tipo === 'humano' || n.tipo === 'exito';
	const textos = dosLineas
		? `<text x="${x + 51}" y="${cy - 3}" font-size="12.5" font-weight="600" style="fill:${titleColor}">${esc(n.titulo)}</text>` +
			`<text x="${x + 51}" y="${cy + 13}" font-size="12.5" font-weight="600" style="fill:${subColor}">${esc(n.subtitulo)}</text>`
		: `<text x="${x + 51}" y="${cy - 3}" font-size="12.8" font-weight="600" style="fill:${titleColor}">${esc(n.titulo)}</text>` +
			`<text x="${x + 51}" y="${cy + 13}" font-size="10.8" style="fill:${subColor}">${esc(n.subtitulo)}</text>`;

	return (
		`<g filter="url(#card-shadow)">` +
		`<rect x="${x}" y="${n.y}" width="${COLUMNA}" height="${ALTO_TARJETA}" rx="11" fill="${fondo}" ${borde} stroke-width="1.35"/>` +
		`<rect x="${x + 11}" y="${n.y + 13}" width="32" height="32" rx="8" fill="${badgeBg}" stroke="${badgeBorde}" stroke-width="1"/>` +
		icono(n.icono, x + 17, n.y + 19, iconColor) +
		textos +
		`</g>`
	);
}

/** A pipe between two side-by-side cards in a row, with a gate between them when gated. */
function caño(desde: number, hasta: number, y: number, p: Paleta, conGate: boolean): string {
	const cy = y + ALTO_TARJETA / 2;
	const derecha = hasta > desde;
	const x1 = derecha ? X[desde] + COLUMNA : X[desde];
	const x2 = derecha ? X[hasta] - 2 : X[hasta] + COLUMNA + 2;
	const medio = (x1 + x2) / 2;
	const linea = `<path d="M${x1} ${cy}H${x2}" stroke="${p.cano}" stroke-width="2" fill="none" marker-end="url(#punta)"/>`;
	return linea + (conGate ? gateMini(medio, cy, p) : '');
}

/** A vertical pipe between rows in the same column, optionally carrying a gate or a pill label. */
function bajada(
	col: number,
	desdeY: number,
	hastaY: number,
	p: Paleta,
	opcion: { gate: true } | { pill: string; ancho: number; y: number }
): string {
	const x = X[col] + COLUMNA / 2;
	const y1 = desdeY + ALTO_TARJETA;
	const y2 = hastaY - 2;
	const linea = `<path d="M${x} ${y1}V${y2}" stroke="${p.cano}" stroke-width="2" fill="none" marker-end="url(#punta)"/>`;
	if ('gate' in opcion) {
		return linea + gateMini(x, (y1 + y2) / 2, p);
	}
	const py = opcion.y;
	const pw = opcion.ancho;
	const pill =
		`<rect x="${x - pw / 2}" y="${py - 11}" width="${pw}" height="22" rx="11" fill="${p.humanoBg}" stroke="${p.humano}" stroke-width="1.15"/>` +
		`<text x="${x}" y="${py + 4}" text-anchor="middle" font-size="10.8" font-weight="600" style="fill:${p.humanoTexto}">${esc(opcion.pill)}</text>`;
	return linea + pill;
}

function panelFase(
	y: number,
	h: number,
	numero: string,
	titulo: string,
	donde: string,
	acento: string,
	acentoBg: string,
	acentoBorde: string,
	p: Paleta
): string {
	const pillW = Math.max(122, Math.round(donde.length * 6.9 + 34));
	const pillX = 870 - pillW;
	return (
		`<rect x="12" y="${y}" width="${ANCHO - 24}" height="${h}" rx="15" fill="${p.panel}" stroke="${p.panelBorde}" stroke-width="1.2"/>` +
		`<rect x="13" y="${y + 1}" width="${ANCHO - 26}" height="${h - 2}" rx="14" fill="url(#dots)"/>` +
		`<rect x="30" y="${y + 15}" width="21" height="21" rx="6.5" fill="${acentoBg}" stroke="${acentoBorde}" stroke-width="1.1"/>` +
		`<text x="40.5" y="${y + 30}" text-anchor="middle" font-size="11.5" font-weight="700" style="fill:${acento}">${esc(numero)}</text>` +
		`<text x="60" y="${y + 30}" font-size="14" font-weight="700">${esc(titulo)}</text>` +
		`<rect x="${pillX}" y="${y + 14}" width="${pillW}" height="23" rx="11.5" fill="${p.pillBg}" stroke="${p.pillBorde}" stroke-width="1"/>` +
		icono('rama', pillX + 10, y + 19, p.tenue, 0.8) +
		`<text x="${pillX + 27}" y="${y + 29.5}" font-size="11.2" class="mono tenue">${esc(donde)}</text>`
	);
}

function cadena(t: Textos, p: Paleta): string {
	const filaA = 64;
	const filaB = 228;
	const filaC = 346;
	const alto = 492;

	const nodos: Nodo[] = [
		{ col: 0, y: filaA, icono: 'analyst', titulo: 'analyst', subtitulo: t.subtitulos.analyst, tipo: 'spec' },
		{ col: 1, y: filaA, icono: 'spec-writer', titulo: 'spec-writer', subtitulo: t.subtitulos['spec-writer'], tipo: 'spec' },
		{ col: 2, y: filaA, icono: 'gherkin-writer', titulo: 'gherkin-writer', subtitulo: t.subtitulos['gherkin-writer'], tipo: 'spec' },
		{ col: 3, y: filaA, icono: 'aprobar', titulo: t.aprobar[0], subtitulo: t.aprobar[1], tipo: 'humano' },
		{ col: 3, y: filaB, icono: 'core', titulo: 'core', subtitulo: t.subtitulos.core, tipo: 'impl' },
		{ col: 2, y: filaB, icono: 'acceptance', titulo: 'acceptance', subtitulo: t.subtitulos.acceptance, tipo: 'impl' },
		{ col: 1, y: filaB, icono: 'ui', titulo: 'ui', subtitulo: t.subtitulos.ui, tipo: 'impl' },
		{ col: 0, y: filaB, icono: 'cleaner', titulo: 'cleaner', subtitulo: t.subtitulos.cleaner, tipo: 'impl' },
		{ col: 0, y: filaC, icono: 'architect', titulo: 'architect', subtitulo: t.subtitulos.architect, tipo: 'impl' },
		{ col: 1, y: filaC, icono: 'hardener', titulo: 'hardener', subtitulo: t.subtitulos.hardener, tipo: 'impl' },
		{ col: 2, y: filaC, icono: 'qa', titulo: 'qa', subtitulo: t.subtitulos.qa, tipo: 'impl' },
		{ col: 3, y: filaC, icono: 'integration', titulo: t.integracion[0], subtitulo: t.integracion[1], tipo: 'exito' }
	];

	const caños = [
		caño(0, 1, filaA, p, true),
		caño(1, 2, filaA, p, true),
		caño(2, 3, filaA, p, true),
		bajada(3, filaA, filaB, p, { pill: t.aprobado, ancho: 78, y: 160 }),
		caño(3, 2, filaB, p, true),
		caño(2, 1, filaB, p, true),
		caño(1, 0, filaB, p, true),
		bajada(0, filaB, filaC, p, { gate: true }),
		caño(0, 1, filaC, p, true),
		caño(1, 2, filaC, p, true),
		caño(2, 3, filaC, p, true)
	];

	const leyendaY = 440;
	const leyendaMid = leyendaY + 20;
	const humanoLabelW = Math.round(t.leyendaHumano.length * 6.5);
	const humanoX = 870 - humanoLabelW - 22;
	const leyenda =
		`<rect x="12" y="${leyendaY}" width="${ANCHO - 24}" height="40" rx="11" fill="${p.panel}" stroke="${p.panelBorde}" stroke-width="1.2"/>` +
		gateMini(36, leyendaMid, p) +
		`<text x="58" y="${leyendaMid + 4}" font-size="12">` +
		`<tspan font-weight="700">gate:</tspan>` +
		`<tspan dx="5" class="tenue">${esc(t.leyendaGate)}</tspan>` +
		`</text>` +
		`<rect x="${humanoX}" y="${leyendaMid - 6}" width="15" height="12" rx="3.5" fill="${p.humanoBg}" stroke="${p.humano}" stroke-dasharray="3 2" stroke-width="1.2"/>` +
		`<text x="${humanoX + 22}" y="${leyendaMid + 4}" font-size="11.5" class="tenue">${esc(t.leyendaHumano)}</text>`;

	return (
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ANCHO} ${alto}" width="${ANCHO}" height="${alto}" role="img" aria-label="${esc(`1 · ${t.especificar} → 2 · ${t.implementar}`)}">` +
		`<defs>${defsComunes(p)}${flecha('punta', p.cano)}</defs>${estilo(p)}` +
		panelFase(12, 132, '1', t.especificar, t.especificarDonde, p.specAccent, p.specBg, p.specBorde, p) +
		panelFase(176, 250, '2', t.implementar, t.implementarDonde, p.implAccent, p.implBg, p.implBorde, p) +
		caños.join('') +
		nodos.map((n) => tarjeta(n, p)).join('') +
		leyenda +
		`</svg>\n`
	);
}

function ciclo(t: Textos, p: Paleta): string {
	const alto = 348;
	const cy = 172;

	// Stage 1: Terminal printing the next role's launch prompt.
	const tx = 34;
	const tw = 218;
	const ty = cy - 54;
	const th = 108;
	const terminal =
		`<g filter="url(#card-shadow)">` +
		`<rect x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="12" fill="${p.termBg}" stroke="${p.tarjetaBorde}" stroke-width="1.35"/>` +
		`<path d="M${tx + 12} ${ty}H${tx + tw - 12}A12 12 0 0 1 ${tx + tw} ${ty + 12}V${ty + 26}H${tx}V${ty + 12}A12 12 0 0 1 ${tx + 12} ${ty}Z" fill="${p.termBar}"/>` +
		`<path d="M${tx} ${ty + 26}H${tx + tw}" stroke="${p.tarjetaBorde}" stroke-width="1"/>` +
		`<circle cx="${tx + 15}" cy="${ty + 13}" r="3.4" fill="#ef4444" fill-opacity="0.65"/>` +
		`<circle cx="${tx + 27}" cy="${ty + 13}" r="3.4" fill="#f59e0b" fill-opacity="0.65"/>` +
		`<circle cx="${tx + 39}" cy="${ty + 13}" r="3.4" fill="#10b981" fill-opacity="0.65"/>` +
		`<text x="${tx + tw - 12}" y="${ty + 17}" text-anchor="end" font-size="10" class="mono tenue">CLI</text>` +
		`<text x="${tx + 14}" y="${ty + 52}" font-size="12.5" font-weight="600" class="mono"><tspan style="fill:${p.exito}">$</tspan> bdd-pipeline next</text>` +
		`<text x="${tx + 14}" y="${ty + 73}" font-size="10.8" class="mono tenue">SIGUIENTE: core</text>` +
		`<text x="${tx + 14}" y="${ty + 91}" font-size="10.5" class="mono tenue" opacity="0.72">ESTIMADO: ~4m</text>` +
		`</g>`;

	// Stage 2: The role agent card.
	const ax = 346;
	const aw = 212;
	const ay = cy - 54;
	const ah = 108;
	const agente =
		`<g filter="url(#card-shadow)">` +
		`<rect x="${ax}" y="${ay}" width="${aw}" height="${ah}" rx="12" fill="url(#card-bg)" stroke="${p.tarjetaBorde}" stroke-width="1.35"/>` +
		`<rect x="${ax + 15}" y="${ay + 15}" width="34" height="34" rx="9" fill="${p.specBg}" stroke="${p.specBorde}" stroke-width="1"/>` +
		icono('agente', ax + 22, ay + 22, p.specAccent) +
		`<text x="${ax + 59}" y="${ay + 37}" font-size="14" font-weight="700">${esc(t.agente)}</text>` +
		`<text x="${ax + 16}" y="${ay + 68}" font-size="11.8" class="tenue">${esc(t.agenteHace)}</text>` +
		`<rect x="${ax + 15}" y="${ay + 77}" width="${aw - 30}" height="21" rx="6" fill="${p.panel}" stroke="${p.panelBorde}" stroke-width="1"/>` +
		`<circle cx="${ax + 27}" cy="${ay + 87.5}" r="3" fill="${p.specAccent}"/>` +
		`<text x="${ax + 37}" y="${ay + 91}" font-size="10.6" class="mono tenue">${esc(t.agenteChip)}</text>` +
		`</g>`;

	// Stage 3: The deterministic gate plate, echoing the brand mark and listing concrete checks.
	const gx = 648;
	const gw = 218;
	const gh = 148;
	const gy = cy - gh / 2;
	const ledX = gx + gw - 24;
	const ledY = gy + 24;
	const chips = t.gateChecks
		.map((check, i) => {
			const col = i % 2;
			const row = Math.floor(i / 2);
			const cx = gx + 16 + col * 95;
			const ry = gy + 72 + row * 22;
			return (
				`<rect x="${cx}" y="${ry}" width="89" height="18" rx="5.5" fill="${p.placaChip}" stroke="${p.placaChipBorde}" stroke-width="0.9"/>` +
				`<circle cx="${cx + 10}" cy="${ry + 9}" r="2.4" fill="${p.ledCentro}"/>` +
				`<text x="${cx + 18}" y="${ry + 12.5}" font-size="10.5" font-weight="500" style="fill:${p.placaTexto}">${esc(check)}</text>`
			);
		})
		.join('');

	const placa =
		`<g filter="url(#card-shadow)">` +
		`<g clip-path="url(#gate-clip)">` +
		`<rect x="${gx}" y="${gy}" width="${gw}" height="${gh}" rx="20" fill="url(#plate-bg)"/>` +
		`<rect x="${gx}" y="${gy}" width="${gw}" height="${gh}" rx="20" fill="url(#gate-aura)"/>` +
		`<rect x="${gx + 1}" y="${gy + 1}" width="${gw - 2}" height="${gh - 2}" rx="19" fill="none" stroke="url(#plate-rim)" stroke-width="1.8"/>` +
		`</g>` +
		`<circle cx="${ledX}" cy="${ledY}" r="11" fill="${p.ledCentro}" fill-opacity="0.22"/>` +
		`<circle cx="${ledX}" cy="${ledY}" r="6.2" fill="url(#led-core)"/>` +
		`<text x="${gx + 18}" y="${gy + 32}" font-size="22" font-weight="700" style="fill:${p.placaTexto}">gate</text>` +
		`<text x="${gx + 18}" y="${gy + 49}" font-size="11" style="fill:${p.placaTenue}">${esc(t.gateSub)}</text>` +
		`<line x1="${gx + 16}" y1="${gy + 61}" x2="${gx + gw - 16}" y2="${gy + 61}" stroke="${p.placaTenue}" stroke-opacity="0.22" stroke-width="1"/>` +
		chips +
		`</g>`;

	// Straight forward arrows between stages.
	const flecha1 =
		`<path d="M${tx + tw} ${cy}H${ax - 3}" stroke="${p.cano}" stroke-width="2" fill="none" marker-end="url(#punta)"/>` +
		`<text x="${(tx + tw + ax) / 2}" y="${cy - 11}" text-anchor="middle" font-size="11.5" class="tenue">${esc(t.lanzar)}</text>`;
	const flecha2 =
		`<path d="M${ax + aw} ${cy}H${gx - 3}" stroke="${p.cano}" stroke-width="2" fill="none" marker-end="url(#punta)"/>` +
		`<text x="${(ax + aw + gx) / 2}" y="${cy - 11}" text-anchor="middle" font-size="11.5" class="tenue">${esc(t.detiene)}</text>` +
		`<text x="${(ax + aw + gx) / 2}" y="${cy + 18}" text-anchor="middle" font-size="10.5" class="mono tenue" opacity="0.8">${esc(t.hook)}</text>`;

	// Red failure rail: exits top of gate cleanly, returns to top of agent with a centered pill.
	const rojoX1 = gx + 124;
	const rojoX2 = ax + 90;
	const rojoY = 48;
	const rojoMid = (rojoX1 + rojoX2) / 2;
	const rojo =
		`<path d="M${rojoX1} ${gy}V${rojoY + 12}Q${rojoX1} ${rojoY} ${rojoX1 - 12} ${rojoY}H${rojoX2 + 12}Q${rojoX2} ${rojoY} ${rojoX2} ${rojoY + 12}V${ay - 3}" stroke="${p.rojo}" stroke-width="2.1" fill="none" marker-end="url(#rojo)"/>` +
		`<rect x="${rojoMid - t.rojoAncho / 2}" y="${rojoY - 13}" width="${t.rojoAncho}" height="26" rx="13" fill="${p.rojoBg}" stroke="${p.rojoBorde}" stroke-width="1.2"/>` +
		`<circle cx="${rojoMid - t.rojoAncho / 2 + 14}" cy="${rojoY}" r="3.5" fill="${p.rojo}"/>` +
		`<text x="${rojoMid + 7}" y="${rojoY + 4}" text-anchor="middle" font-size="11.8" font-weight="600" style="fill:${p.rojo}">${esc(t.rojo)}</text>`;

	// Green pass rail: exits bottom of gate cleanly, returns to bottom of terminal with a centered pill.
	const verdeX1 = gx + gw / 2;
	const verdeX2 = tx + tw / 2;
	const verdeY = 296;
	const verdeMid = (verdeX1 + verdeX2) / 2;
	const verde =
		`<path d="M${verdeX1} ${gy + gh}V${verdeY - 12}Q${verdeX1} ${verdeY} ${verdeX1 - 12} ${verdeY}H${verdeX2 + 12}Q${verdeX2} ${verdeY} ${verdeX2} ${verdeY - 12}V${ty + th + 3}" stroke="${p.exito}" stroke-width="2.1" fill="none" marker-end="url(#verde)"/>` +
		`<rect x="${verdeMid - t.verdeAncho / 2}" y="${verdeY - 13}" width="${t.verdeAncho}" height="26" rx="13" fill="${p.exitoBg}" stroke="${p.exitoBorde}" stroke-width="1.2"/>` +
		`<circle cx="${verdeMid - t.verdeAncho / 2 + 14}" cy="${verdeY}" r="3.5" fill="${p.exito}"/>` +
		`<text x="${verdeMid + 7}" y="${verdeY + 4}" text-anchor="middle" font-size="11.8" font-weight="600" style="fill:${p.exitoTexto}">${esc(t.verde)}</text>`;

	const gateDefs =
		`<clipPath id="gate-clip"><rect x="${gx}" y="${gy}" width="${gw}" height="${gh}" rx="20"/></clipPath>` +
		`<radialGradient id="gate-aura" cx="${ledX}" cy="${ledY}" r="66" gradientUnits="userSpaceOnUse">` +
		`<stop offset="0%" stop-color="${p.ledCentro}" stop-opacity="${p.ledAuraOp}"/>` +
		`<stop offset="55%" stop-color="${p.ledCentro}" stop-opacity="0.06"/>` +
		`<stop offset="100%" stop-color="${p.ledCentro}" stop-opacity="0"/>` +
		`</radialGradient>`;

	return (
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ANCHO} ${alto}" width="${ANCHO}" height="${alto}" role="img" aria-label="${esc(`bdd-pipeline next → ${t.agente} → gate`)}">` +
		`<defs>${defsComunes(p)}${gateDefs}${flecha('punta', p.cano)}${flecha('rojo', p.rojo)}${flecha('verde', p.exito)}</defs>${estilo(p)}` +
		`<rect x="12" y="12" width="${ANCHO - 24}" height="${alto - 24}" rx="16" fill="${p.panel}" stroke="${p.panelBorde}" stroke-width="1.2"/>` +
		`<rect x="13" y="13" width="${ANCHO - 26}" height="${alto - 26}" rx="15" fill="url(#dots)"/>` +
		flecha1 +
		flecha2 +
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
