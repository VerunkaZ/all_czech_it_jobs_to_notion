import type { buildDescriptionToggle } from "../src/description.js";
import type { JobOffer } from "../src/types.js";

export type DatasetRow = Omit<JobOffer, "descriptionText" | "descriptionIssue">;
export type Toggle = NonNullable<ReturnType<typeof buildDescriptionToggle>>;

// The properties inspected by the simulated Notion endpoints.
type RichText = { rich_text: { text: { content: string } }[] };
export type PageBody = {
  properties: {
    Source: { select: { name: string } };
    URL: { url: string };
    Company: RichText;
    Location: RichText;
    "Job Description"?: never;
  };
  children?: Toggle[];
};

// A captured request can also be the initial URL lookup.
export type CapturedRequest = {
  u: string;
  body: Partial<PageBody>;
};
