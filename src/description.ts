import type { JobOffer } from './types.js';

// Notion limits: 2000 characters per rich text item, 100 child blocks per request.
export const NOTION_TEXT_LIMIT = 2000;
export const NOTION_CHILD_LIMIT = 100;

export const DESCRIPTION_TOGGLE_LABEL = 'Job Description';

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
    return descriptionFields(item).descriptionText;
}

export function descriptionFields(item: Record<string, unknown>): {
    descriptionText: string | null;
    descriptionIssue?: 'truncated';
} {
    for (const flag of TRUNCATION_FLAGS) {
        if (item[flag] === true) return { descriptionText: null, descriptionIssue: 'truncated' };
    }
    const raw = item[PLAIN_TEXT_FIELD];
    if (typeof raw !== 'string') return { descriptionText: null };
    const text = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    if (CUT_OFF_END.test(text)) return { descriptionText: null, descriptionIssue: 'truncated' };
    return { descriptionText: text.trim() ? text : null };
}

export function missingReasons(offers: JobOffer[]) {
    const reasons: Record<string, number> = {};
    for (const offer of offers) {
        if (offer.descriptionText && isCompleteText(offer.descriptionText)) continue;
        const reason = offer.descriptionIssue ?? 'missing';
        reasons[reason] = (reasons[reason] ?? 0) + 1;
    }
    return reasons;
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

function paragraphBlock(richText: ReturnType<typeof plainRichText>[]) {
    return { object: 'block', type: 'paragraph', paragraph: { rich_text: richText } };
}

/** Build the full page body. The writer handles transport limits. */
export function buildDescriptionToggle(offer: JobOffer) {
    const text = offer.descriptionText;
    if (!text || !isCompleteText(text)) return null;
    const pieces = segmentText(text);

    const children = pieces.map((piece) => paragraphBlock([plainRichText(piece)]));
    children.push(paragraphBlock([plainRichText('Original URL: '), plainRichText(offer.url.slice(0, NOTION_TEXT_LIMIT), offer.url)]));

    return {
        object: 'block',
        type: 'toggle',
        toggle: {
            rich_text: [plainRichText(DESCRIPTION_TOGGLE_LABEL)],
            children,
        },
    };
}