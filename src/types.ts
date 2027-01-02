export interface JobOffer {
  /** Stable key used for deduplication across runs, e.g. "jobs.cz:https://...". */
  id: string;
  source:
    | "jobs.cz"
    | "profesia.cz"
    | "junior.guru"
    | "datatalk.cz"
    | "titans.cz"
    | "join.titans.eu"
    | "cocuma.cz"
    | "startupjobs.cz"
    | "cooljobs.eu"
    | "jobsik.cz"
    | "jobstack.it"
    | "inwork.cz"
    | "prace-brigady.cz"
    | "jenfirmy.cz"
    | "prace.katalog.cz"
    | "tip-prace.cz"
    | "cz.jooble.org"
    | "asociace.ai"
    | "jenprace.cz"
    | "dobraprace.cz"
    | "mpsv.cz"
    | "hitprace.cz"
    | "indeed.com"
    | "getjob.cz"
    | "linkedin.com"
    | "glassdoor.com"
    | "atmoskop.cz"
    | "contractors.cz"
    | "lever.co"
    | "greenhouse.io"
    | "itjobs.cz"
    | "manpowerit.cz";
  title: string;
  company: string | null;
  location: string | null;
  salary: string | null;
  url: string;
  query: string;
  scrapedAt: string;
  /** Full plain text of the posting, only when verified complete. Null otherwise. */
  descriptionText?: string | null;
  /** Diagnostic only. Omitted from dataset and Notion payloads. */
  descriptionIssue?: "truncated" | "too_large" | "fetch_failed";
  /** Verified matching vacancy detail URL, for cross-source identity only. */
  resolvedUrl?: string;
}

export interface LeverBoard {
  site: string;
  company: string;
  region: "global" | "eu";
}

export interface GreenhouseBoard {
  token: string;
  company: string;
}

export interface ProxyConfigurationInput {
  useApifyProxy?: boolean;
  apifyProxyGroups?: string[];
  apifyProxyCountry?: string;
  proxyUrls?: string[];
}

export interface Input {
  /** Opt-in automatic Apify datacenter proxy for proxySources only. */
  proxyConfiguration?: ProxyConfigurationInput;
  /** Direct public sources (or startupjobs.cz) routed through the proxy. */
  proxySources?: JobOffer["source"][];
  /** Opt-in append of a complete description to an existing empty exact-match Notion card. */
  descriptionBackfill?: boolean;
  /** Public employer boards read through the official Greenhouse Job Board API. */
  greenhouseBoards?: GreenhouseBoard[];
  /** Public employer boards read through the official Lever postings API. */
  leverBoards?: LeverBoard[];
  /** Authorized Indeed export; method does not fetch from Indeed. */
  indeedExport?: unknown[];
  indeedExportWriteToNotion?: boolean;
  /** Search terms, one search per term on each board. */
  searchQueries?: string[];
  /** Which job boards to query. */
  sources?: JobOffer["source"][];
  /** Upper limit of offers collected from each source. */
  maxItemsPerSource?: number;
  maxItemsPerQuery?: number;
  maxCollectionSeconds?: number;
  maxCollectionRequests?: number;
  /** Keyword groups switched on by the user (see filters.ts KEYWORD_GROUPS). */
  groupDataBi?: boolean;
  groupBackendFrontend?: boolean;
  groupQaTesting?: boolean;
  groupDevopsCloud?: boolean;
  groupSecurity?: boolean;
  groupItSupport?: boolean;
  groupProjectProduct?: boolean;
  groupSapErp?: boolean;
  /** Extra words matched against the job title. */
  customKeywords?: string[];
  /** Offers whose title contains any of these words are dropped. */
  excludeKeywords?: string[];
  /** Keep only offers located in these cities. Offers with no known location always pass. Empty = no filter. */
  cities?: string[];
  /** ID of the Notion database to write offers into. */
  notionDatabaseId?: string;
}
