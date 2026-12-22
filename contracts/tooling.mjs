import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const read = (path) => readFileSync(path, 'utf8');
test('lock matches direct requirements', () => {
    const root = JSON.parse(read('package-lock.json')).packages[''];
    const pkg = JSON.parse(read('package.json'));
    for (const key of ['dependencies', 'devDependencies']) assert.deepEqual(root[key], pkg[key]);
});
test('both image stages use the lock and local Node major', () => {
    const docker = read('Dockerfile');
    assert.equal(docker.match(/^RUN npm ci /gm)?.length, 2);
    assert.equal(docker.match(/^FROM apify\/actor-node:24\b/gm)?.length, 2);
    assert.equal(read('.nvmrc').trim(), '24');
});
test('quality gates run in CI', () => {
    for (const path of ['eslint.config.mjs', '.prettierrc.json']) assert.ok(read(path));
    const workflow = read('.github/workflows/ci.yml');
    for (const command of ['npm ci', 'npm run build', 'npm test', 'npm run lint', 'npm run format:check'])
        assert.ok(workflow.includes(command), command);
});

test('test failures stay blocking while subsequent checks report', () => {
    const workflow = read('.github/workflows/ci.yml');
    const steps = workflow.split(/^ +(?=- )/m);
    const suite = steps.find((step) => step.includes('run: npm test'));
    assert.ok(suite);
    assert.doesNotMatch(suite, /continue-on-error|\|\|/);
    for (const command of [
        'npm run lint',
        'npm run format:stage',
        'npm run format:check',
        'npm audit --omit=dev',
        'npm audit',
    ]) {
        const step = steps.find((item) =>
            item.split('\n').some((line) => line.trim().replace(/^- /, '') === 'run: ' + command),
        );
        assert.ok(step?.includes("if: always() && steps.install.outcome == 'success'"), command);
    }
    assert.match(workflow, /- id: install\s+run: npm ci/);
});

test('runtime dependency set contains only actively imported packages', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['apify', 'cheerio', 'undici']);
    assert.equal(pkg.devDependencies['@apify/eslint-config'], undefined);
});

test('production image preserves SDK native optional dependencies', () => {
    const docker = read('Dockerfile');
    assert.doesNotMatch(docker, /--omit=optional/);
});

test('real SDK reads a local input and retains named metadata across isolated processes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'actor-storage-contract-'));
    const defaultStore = join(dir, 'key_value_stores', 'default');
    mkdirSync(defaultStore, { recursive: true });
    writeFileSync(join(defaultStore, 'INPUT.json'), JSON.stringify({ sources: [] }));
    try {
        const run = (script) => {
            const result = spawnSync(
                process.execPath,
                ['--import', './contracts/offline.mjs', '--input-type=module', '-e', script],
                {
                    env: {
                        PATH: process.env.PATH ?? '',
                        HOME: dir,
                        CRAWLEE_STORAGE_DIR: dir,
                        APIFY_IS_AT_HOME: '0',
                    },
                    encoding: 'utf8',
                    timeout: 15000,
                },
            );
            assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error));
        };
        run(`
            import assert from 'node:assert/strict';
            import {Actor} from 'apify';
            await Actor.init();
            assert.deepEqual(await Actor.getInput(),{sources:[]});
            const store=await Actor.openKeyValueStore('fixture-pending');
            await store.setValue('ENTRIES',[{id:'synthetic-fixture'}]);
            await Actor.exit();
        `);
        run(`
            import assert from 'node:assert/strict';
            import {Actor} from 'apify';
            await Actor.init();
            const store=await Actor.openKeyValueStore('fixture-pending');
            assert.deepEqual(await store.getValue('ENTRIES'),[{id:'synthetic-fixture'}]);
            await Actor.exit();
        `);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
