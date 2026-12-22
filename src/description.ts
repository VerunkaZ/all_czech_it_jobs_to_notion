import { createHash } from 'node:crypto';
import type { JobOffer } from './types.js';

// Notion limits: 2000 characters per rich text item, 100 child blocks per request.
export const NOTION_TEXT_LIMIT = 2000;
export const NOTION_CHILD_LIMIT = 100;

export const DESCRIPTION_TOGGLE_LABEL = 'Job Description';
export const PARTIAL_DESCRIPTION_LABEL = 'Incomplete job description';
export type DescriptionState = NonNullable<JobOffer['descriptionState']>;

export function readDescription(
    item: Record<string, unknown>,
    knownComplete = false,
): Pick<JobOffer, 'descriptionText' | 'descriptionState'> {
    const raw = item[PLAIN_TEXT_FIELD];
    const text =
        typeof raw === 'string'
            ? raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
            : '';
    if (!text.trim()) return { descriptionText: null, descriptionState: 'missing' };
    const partial = TRUNCATION_FLAGS.some((flag) => item[flag] === true) || !isCompleteText(text);
    const explicitFull = TRUNCATION_FLAGS.some((flag) => item[flag] === false);
    return {
        descriptionText: text,
        descriptionState: !partial && (knownComplete || explicitFull) ? 'complete' : 'partial',
    };
}

export function descriptionState(offer: JobOffer): DescriptionState {
    if (!offer.descriptionText?.trim()) return 'missing';
    if (
        offer.descriptionState === 'partial' ||
        offer.descriptionState === 'missing' ||
        !isCompleteText(offer.descriptionText)
    )
        return 'partial';
    return 'complete';
}

/** Hash only canonical paragraph text and link URLs, not provider-generated metadata or raw storage content. */
export function descriptionFingerprint(blocks: readonly unknown[]): string {
    const normalized = blocks.map((block) => {
        const b = block as {
            type?: string;
            has_children?: boolean;
            paragraph?: {
                rich_text?: {
                    type?: string;
                    text?: { content?: string; link?: { url?: string } };
                    annotations?: Record<string, unknown>;
                }[];
            };
        };
        if (b?.type !== 'paragraph' || b.has_children || !Array.isArray(b.paragraph?.rich_text))
            return { invalid: true };
        return b.paragraph.rich_text.map((t) => [
            t.type ?? 'text',
            t.text?.content ?? null,
            t.text?.link?.url ?? null,
            ...['bold', 'italic', 'strikethrough', 'underline', 'code'].map(
                (k) => t.annotations?.[k] === true,
            ),
            t.annotations?.color ?? 'default',
        ]);
    });
    return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

// The plain-text field provided by a source. Formatted HTML is never read.
const PLAIN_TEXT_FIELD = 'description_text';
// Flags a source may set when its text is cut short.
const TRUNCATION_FLAGS = ['isTruncated', 'descriptionTruncated', 'truncated'] as const;
// A trailing ellipsis marks a preview cut by the source, not the full text.
const CUT_OFF_END = /(?:\.{3}|\u2026)\s*$/;

/**
 * Returns the source's plain text with line breaks, spaces and indentation kept, or null.
 * Null when the field is absent, flagged as truncated, empty, or ends in a cut-off marker.
 * No length rule applies: completeness is judged only by these checks.
 */
export function readFullDescription(item: Record<string, unknown>): string | null {
    for (const flag of TRUNCATION_FLAGS) {
        if (item[flag] === true) return null;
    }
    const raw = item[PLAIN_TEXT_FIELD];
    if (typeof raw !== 'string') return null;
    const text = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    return isCompleteText(text) ? text : null;
}

/** True when the text has visible content and does not end in a cut-off marker. */
export function isCompleteText(text: string): boolean {
    return text.trim().length > 0 && !CUT_OFF_END.test(text);
}

/**
 * Splits text into pieces of at most `limit` UTF-16 units without cutting a code point.
 * Joining the pieces restores the input exactly, including line breaks and spaces.
 */
export function segmentText(text: string, limit: number = NOTION_TEXT_LIMIT): string[] {
    const pieces: string[] = [];
    let current = '';
    for (const char of text) {
        if (current.length + char.length > limit) {
            pieces.push(current);
            current = '';
        }
        current += char;
    }
    if (current.length > 0) pieces.push(current);
    return pieces;
}

function plainRichText(content: string, link?: string) {
    return { type: 'text', text: link ? { content, link: { url: link } } : { content } };
}

function paragraphBlock(richText: unknown[]) {
    return { object: 'block', type: 'paragraph', paragraph: { rich_text: richText } };
}

/**
 * Builds the collapsed toggle "Job Description" for an offer page body.
 * Returns null only when no text was obtained. Partial text is explicitly labelled.
 * The writer batches this representation when it exceeds one Notion request.
 */
export function buildDescriptionToggle(offer: JobOffer): Record<string, unknown> | null {
    const text = offer.descriptionText;
    const state = descriptionState(offer);
    if (!text || state === 'missing') return null;
    const pieces = segmentText(text);

    const children: Record<string, unknown>[] = pieces.map((piece) => paragraphBlock([plainRichText(piece)]));
    children.push(
        paragraphBlock([
            plainRichText('Original URL: '),
            plainRichText(offer.url.slice(0, NOTION_TEXT_LIMIT), offer.url),
        ]),
    );

    return {
        object: 'block',
        type: 'toggle',
        toggle: {
            rich_text: [
                plainRichText(state === 'complete' ? DESCRIPTION_TOGGLE_LABEL : PARTIAL_DESCRIPTION_LABEL),
            ],
            children,
        },
    };
}
