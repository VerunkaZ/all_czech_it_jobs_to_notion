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
