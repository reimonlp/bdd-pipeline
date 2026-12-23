// `doctor --smoke` with gates that cost nothing: what it puts in the copy and what it says. tests/smoke runs the real ones.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { escribirConfig, git } from '../apoyo.ts';
import { MUTAR, proyectoConGates, type ProyectoConGates } from '../proyecto-con-gates.ts';

type Datos = Record<string, Record<string, unknown>>;
const NADA = { unit: { command: 'true' }, acceptance: { command: 'true' }, mutate: { command: 'true' } };

let p: ProyectoConGates;
let copia: string;

beforeEach(() => {
	p = proyectoConGates();
	copia = join(p.proyecto, '../copia');
});

/** Edits the config on disk: `--smoke` reads that one, committed or not. */
function editar(cambio: (config: Datos) => void): void {
	const ruta = join(p.proyecto, 'bdd-pipeline.config.json');
	const config = JSON.parse(readFileSync(ruta, 'utf8')) as Datos;
	cambio(config);
	escribirConfig(ruta, config);
}

const humo = (salida: string) => salida.split('\n').filter((l) => l.includes('Humo:'));
/** A step that leaves a copy of the worktree, as the gate of the hardener sees it, and what git says of it. */
const guardar = () => ({ command: `cp -r . ${copia} && git log --format='%an <%ae> %cn <%ce>%n%B' > ${copia}/registro && git branch --show-current > ${copia}/rama && git ls-files > ${copia}/rastreados` });
const deLaCopia = (ruta: string) => readFileSync(join(copia, ruta), 'utf8');

describe('doctor --smoke: lo que dice', () => {
	it('con gates que no miran nada: cada resultado en orden, el escenario roto que no ven y el final de la mutación que falla', () => {
		p.configurar(NADA, { generateCommand: ['bash', '-c', 'seq 1 20; exit 3'] });
		const r = p.doctor('--smoke');
		expect(r.codigo).toBe(1);
		const desde = r.salida.indexOf('✓ Humo:');
		expect(r.salida.slice(desde)).toContain(
			[
				'✓ Humo: el gate de core pasa con la feature de prueba',
				'✓ Humo: el gate de acceptance pasa con la feature de prueba',
				'✗ Humo: falla la mutación del Gherkin',
				...Array.from({ length: 15 }, (_, i) => `    ${i + 6}`),
				'✓ Humo: el gate de hardener pasa con la feature de prueba',
				'✗ Humo: el gate de acceptance da OK con un escenario roto',
				'    Su paso de aceptación no corre los escenarios del paquete: usá {{packageTests}} o {{implementedTests}}.',
				''
			].join('\n')
		);
		expect(readdirSync(p.temporal).filter((d) => d.startsWith('bdd-pipeline-smoke-'))).toEqual([]);
	});

	it('avisa una vez de cada paso que la feature no ejercita, y no rompe el gate que no pasó ni el que no probó', () => {
		p.configurar(
			{ ...NADA, unit: { command: 'true', when: { paths: ['otra/'] } }, acceptance: { command: 'exit 1' }, servidor: { command: 'true', startsServer: true }, condicional: { command: 'true', startsServer: true, when: { paths: ['otra/'] } } },
			{ generateCommand: ['false'] },
			['unit', 'condicional']
		);
		editar((c) => void ((c.gate.roles as Datos).hardener.steps = [['unit', 'servidor'], 'condicional']));
		expect(humo(p.doctor('--smoke').salida)).toEqual([
			'✓ Humo: el gate de core pasa con la feature de prueba',
			'✗ Humo: el gate de acceptance falla con la feature de prueba',
			'✗ Humo: falla la mutación del Gherkin',
			'! Humo: no probé el gate de hardener, que levanta un servidor (servidor)',
			'! Humo: pasos que la feature de prueba no ejercita: unit, condicional'
		]);
	});

	it('un gate con servidor no cuenta como verde: no lo rompe después; y un paso de Playwright es de los que no ejercita', () => {
		p.configurar({ ...NADA, servidor: { command: 'true', startsServer: true }, e2e: { kind: 'playwright', match: '^nada$', projects: ['x'] } }, { generateCommand: ['false'] });
		editar((c) => {
			(c.gate.roles as Datos).acceptance.steps = ['servidor'];
			(c.gate.roles as Datos).hardener.steps = ['unit', 'e2e'];
		});
		expect(humo(p.doctor('--smoke').salida)).toEqual([
			'✓ Humo: el gate de core pasa con la feature de prueba',
			'! Humo: no probé el gate de acceptance, que levanta un servidor (servidor)',
			'✗ Humo: falla la mutación del Gherkin',
			'✓ Humo: el gate de hardener pasa con la feature de prueba',
			'! Humo: pasos que la feature de prueba no ejercita: e2e'
		]);
	});

	it.each(['core', 'acceptance', 'hardener'])('sin el rol %s en la cadena lo dice y no corre ningún gate', (rol) => {
		p.configurar(NADA);
		editar((c) => void (c.roles.implementation = (c.roles.implementation as string[]).filter((r) => r !== rol)));
		expect(humo(p.doctor('--smoke').salida)).toEqual([`✗ Humo: roles.implementation no tiene ${rol}, --smoke lo necesita`]);
	});

	it.each([
		['total=4 killed=4', 0, '✓ Humo: la mutación del Gherkin mató 4/4 mutantes'],
		['total=4 killed=4', 1, '✗ Humo: falla la mutación del Gherkin'],
		['total=4 killed=3', 0, '✗ Humo: falla la mutación del Gherkin'],
		['total=0 killed=0', 0, '✗ Humo: falla la mutación del Gherkin'],
		['sin resumen', 0, '✗ Humo: falla la mutación del Gherkin']
	])('la mutación del Gherkin es buena solo si midió mutantes y los mató a todos: %s, con salida %i', (resumen, codigo, esperado) => {
		writeFileSync(join(p.bin, 'bb'), `#!/bin/bash\necho '${resumen}'\nexit ${codigo}\n`, { mode: 0o755 });
		p.configurar(NADA, { generateCommand: ['true'] });
		expect(humo(p.doctor('--smoke').salida).filter((l) => l.includes('Gherkin'))).toEqual([esperado]);
	});

	it('un proyecto que no es un repositorio no se puede clonar: lo dice con el error de git', () => {
		p.configurar(NADA);
		renameSync(join(p.proyecto, '.git'), join(p.proyecto, '../git'));
		const { salida } = p.doctor('--smoke');
		expect(humo(salida)).toEqual(['✗ Humo: no pude armar la copia de prueba']);
		expect(salida).toContain(`    git clone -q --no-hardlinks ${p.proyecto} `);
	});
});

describe('doctor --smoke: lo que pone en la copia', () => {
	/** Runs with a hardener's gate that keeps the copy; its files by the role that ran last. */
	const probar = () => {
		p.configurar({ ...NADA, mutate: guardar() }, { generateCommand: ['false'] });
		return p.doctor('--smoke');
	};

	it('la feature de prueba en lugar de las del proyecto, el trabajo de cada rol en su commit y la config ajustada', () => {
		writeFileSync(join(p.proyecto, 'features/propia.feature'), 'Feature: propia\n');
		const equivalencias = join(p.proyecto, 'acceptance/equivalence.ts');
		writeFileSync(equivalencias, readFileSync(equivalencias, 'utf8').replace("'./oraculo.ts'", "'./oraculo'"));
		probar();
		expect(readdirSync(join(copia, 'features')).filter((f) => f.endsWith('.feature')).sort()).toEqual(['humo-pendiente.feature', 'humo.feature']);
		expect(deLaCopia('docs/pipeline/pendientes.txt')).toBe('humo-pendiente\n');
		expect(deLaCopia('tmp/paquete-actual')).toBe('docs/pipeline/paquetes/humo.md\n');
		expect(deLaCopia('docs/pipeline/paquetes/humo.md')).toContain('## core\n\n**Allowed edits**: `src/humo.ts`, `src/humo.test.ts`\n\n## acceptance\n\n**Allowed edits**: `acceptance/steps/humo.ts`, `features/humo.feature`\n');
		expect(deLaCopia('src/humo.test.ts')).toContain("import { nombreValido } from './humo';\n");
		expect(deLaCopia('src/humo.test.ts')).toContain("'a'.repeat(41)");
		expect(deLaCopia('acceptance/steps/humo.ts')).toContain("import { nombreValido } from '../../src/humo';\n");
		expect(existsSync(join(copia, 'src/humo.ts'))).toBe(true);
		expect(deLaCopia('rama')).toBe('wt/pipeline\n');
		const commits = deLaCopia('registro').split('humo <humo@example.invalid> humo <humo@example.invalid>\n');
		expect(commits.slice(1, 5).map((c) => c.trim())).toEqual(['humo\n\nBy hardener.', 'humo\n\nBy acceptance.', 'humo\n\nBy core.', expect.stringMatching(/^humo\n/)]);
		const config = JSON.parse(deLaCopia('bdd-pipeline.config.json')) as Datos;
		expect(config.paths).toMatchObject({ mainCheckout: '.', worktree: '../worktree' });
		expect(config.acceptance.stepsModule).toBe('acceptance/steps/humo.ts');
		expect(config.gate.trailer).toBe('');
		expect(config).not.toHaveProperty('archivo');
		expect(config).not.toHaveProperty('texto');
	});

	it('el test va en tests/ cuando el proyecto los guarda ahí, y los imports llevan .ts cuando los suyos lo llevan', () => {
		mkdirSync(join(p.proyecto, 'tests'));
		renameSync(join(p.proyecto, 'src/uno.test.ts'), join(p.proyecto, 'tests/uno.test.ts'));
		probar();
		expect(existsSync(join(copia, 'src/humo.test.ts'))).toBe(false);
		expect(deLaCopia('tests/humo.test.ts')).toContain("import { nombreValido } from '../src/humo.ts';\n");
		expect(deLaCopia('acceptance/steps/humo.ts')).toContain("import { nombreValido } from '../../src/humo.ts';\n");
	});

	it('con tests en los dos lados va junto al código, y sin coreDir en src/', () => {
		mkdirSync(join(p.proyecto, 'tests'));
		writeFileSync(join(p.proyecto, 'tests/dos.test.ts'), '');
		p.configurar({ ...NADA, mutate: guardar() }, { generateCommand: ['false'] });
		editar((c) => void delete (c as Partial<Datos>).agents);
		p.doctor('--smoke');
		expect(existsSync(join(copia, 'src/humo.test.ts'))).toBe(true);
		expect(existsSync(join(copia, 'tests/humo.test.ts'))).toBe(false);
	});

	it('sin los tests generados del proyecto ni sus hooks, con las herramientas en su ruta y sin versionar node_modules ni tmp', () => {
		const hooks = join(p.proyecto, '../hooks');
		const indice = join(p.proyecto, '../indice');
		mkdirSync(hooks);
		writeFileSync(join(hooks, 'pre-commit'), '#!/bin/bash\nexit 1\n', { mode: 0o755 });
		mkdirSync(join(p.proyecto, 'acceptance/generated'), { recursive: true });
		writeFileSync(join(p.proyecto, 'acceptance/generated/viejo.acceptance.test.ts'), '');
		p.configurar({ ...NADA, mutate: guardar() }, { generateCommand: ['false'] });
		// The project ignores nothing: what is left out of the commits is the smoke's doing.
		git(p.proyecto, 'rm', '-q', '.gitignore');
		git(p.proyecto, 'commit', '-q', '-m', 'sin ignorar');
		editar((c) => void (c.tools.propia = 'herramientas/x'));
		const entorno = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: hooks, GIT_INDEX_FILE: indice };
		Object.assign(process.env, entorno);
		try {
			expect(humo(p.doctor('--smoke').salida)).toContain('✓ Humo: el gate de hardener pasa con la feature de prueba');
		} finally {
			for (const clave of Object.keys(entorno)) delete process.env[clave];
		}
		expect(existsSync(indice)).toBe(false);
		const rastreados = deLaCopia('rastreados').split('\n');
		expect(rastreados).toContain('src/humo.ts');
		expect(rastreados).not.toContain('acceptance/generated/viejo.acceptance.test.ts');
		expect(rastreados.filter((f) => /^(node_modules|tmp)(\/|$)/.test(f))).toEqual([]);
		expect((JSON.parse(deLaCopia('bdd-pipeline.config.json')) as Datos).tools.propia).toBe(join(p.proyecto, 'herramientas/x'));
	});

	it('lo que se rompe se deshace antes de lo siguiente, y las variables que apuntan al proyecto no llegan', () => {
		const marca = join(p.proyecto, '../marca');
		// Scenarios broken and limits tested in each run of the hardener's step.
		const mirar = { ...MUTAR, inputs: ['src/*.test.ts'], command: `echo "$(grep -c '| Ofi  ' features/humo.feature) $(grep -c repeat src/humo.test.ts) $BDD_PIPELINE_DEADLINE" >> ${marca}` };
		p.configurar({ ...NADA, acceptance: { command: "! grep -q '| Ofi  ' features/humo.feature" }, mutate: mirar }, { generateCommand: ['false'] });
		process.env.BDD_PIPELINE_DEADLINE = String(Date.now() + 600_000);
		try {
			expect(humo(p.doctor('--smoke').salida).slice(-2)).toEqual([
				'✓ Humo: el gate de acceptance falla con un escenario roto, como debe',
				'✗ Humo: el gate de hardener da OK con un test debilitado'
			]);
		} finally {
			delete process.env.BDD_PIPELINE_DEADLINE;
		}
		expect(readFileSync(marca, 'utf8')).toBe('0 2 \n0 0 \n');
		expect(git(p.proyecto, 'status', '--porcelain')).toBe('');
	});
});
