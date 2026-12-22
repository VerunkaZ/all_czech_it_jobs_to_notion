import assert from 'node:assert/strict';
export const log = { info() {}, warning() {}, debug() {} };
export const Actor = {
    init() {},
    getInput() {
        return { sources: [] };
    },
    getValue() {
        return [];
    },
    setValue(_key, ids) {
        assert.deepEqual(ids, []);
    },
    exit() {
        globalThis.actorExited = true;
    },
};
