import type { JobOffer } from './types.js';

/**
 * Every offer leaves the source loop with descriptionText set.
 * Sources without verified full text get null, so the field is never undefined.
 */
export function withDescriptionField(offer: JobOffer): JobOffer {
    return { ...offer, descriptionText: offer.descriptionText ?? null };
}
