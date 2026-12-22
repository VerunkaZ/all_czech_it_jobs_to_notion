import './offline.mjs';
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
delete process.env.NOTION_TOKEN;
delete process.env.notion_database_id;
registerHooks({
    resolve(name, context, next) {
        if (name === 'apify')
            return { shortCircuit: true, url: new URL('./actor-fixture.mjs', import.meta.url).href };
        return next(name, context);
    },
});
process.on('beforeExit', () => assert.equal(globalThis.actorExited, true));
