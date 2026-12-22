import { readFileSync } from 'node:fs';
import { greenhouseBoardUrl } from './sources/greenhouse.js';
import { leverPageUrl } from './sources/lever.js';
import type { Input } from './types.js';

type Field = { type: string; default?: unknown; minimum?: number; maximum?: number };
const fields: Record<string, Field> = JSON.parse(
    readFileSync(new URL('../.actor/input_schema.json', import.meta.url), 'utf8'),
).properties;

function invalid(key: string): never {
    throw new Error('Invalid input: ' + key);
}

function checkBoards<T>(key: string, boards: T[] | undefined, validate: (board: T) => string) {
    if (boards === undefined) return;
    if (!Array.isArray(boards) || boards.length > 20) invalid(key);
    try {
        for (const board of boards) validate(board);
    } catch {
        invalid(key);
    }
}

type Options = Input &
    Required<
        Pick<
            Input,
            | 'sources'
            | 'searchQueries'
            | 'cities'
            | 'customKeywords'
            | 'excludeKeywords'
            | 'maxItemsPerSource'
            | 'maxItemsPerRun'
        >
    >;

/** Apply the same defaults in local runs and Console runs. Preserve explicit false and empty arrays. */
export function resolveInput(raw: unknown): Options {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('object expected');
    const result: Record<string, unknown> = { ...raw };
    for (const [key, field] of Object.entries(fields)) {
        if (result[key] === undefined && field.default !== undefined)
            result[key] = structuredClone(field.default);
        const value = result[key];
        if (value === undefined) continue;
        if (field.type === 'array') {
            if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim()))
                invalid(key);
        } else if (field.type === 'integer') {
            if (
                typeof value !== 'number' ||
                !Number.isSafeInteger(value) ||
                value < field.minimum! ||
                value > field.maximum!
            )
                invalid(key);
        } else if (typeof value !== field.type) invalid(key);
    }
    const input: Input = result;
    if (input.indeedExport !== undefined && !Array.isArray(input.indeedExport)) invalid('indeedExport');
    if (input.indeedExportWriteToNotion !== undefined && typeof input.indeedExportWriteToNotion !== 'boolean')
        invalid('indeedExportWriteToNotion');
    checkBoards('leverBoards', input.leverBoards, (board) => leverPageUrl(board, 0));
    checkBoards('greenhouseBoards', input.greenhouseBoards, greenhouseBoardUrl);
    return input as Options;
}

/** Preserve the prior default-input behavior on SDK v4, without hiding invalid input or API failures. */
export async function readActorInput(getInput: () => Promise<unknown>): Promise<unknown> {
    try {
        return (await getInput()) ?? {};
    } catch (error) {
        if (
            error instanceof Error &&
            error.name === 'ActorInputError' &&
            'code' in error &&
            error.code === 'NOT_FOUND'
        )
            return {};
        throw error;
    }
}
