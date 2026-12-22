import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
