import { AsyncLocalStorage } from "node:async_hooks";
import { Actor } from "apify";
import { ProxyAgent } from "undici";
import type { JobOffer } from "./types.js";

export interface ProxyInput {
  useApifyProxy?: boolean;
  apifyProxyGroups?: string[];
  apifyProxyCountry?: string;
  proxyUrls?: string[];
}

/** Direct public sources that may opt in to the shared datacenter proxy. */
export const PROXY_ELIGIBLE_SOURCES: ReadonlySet<JobOffer["source"]> = new Set([
  "junior.guru",
  "datatalk.cz",
  "titans.cz",
  "join.titans.eu",
  "startupjobs.cz",
  "cocuma.cz",
  "cooljobs.eu",
  "jobsik.cz",
  "jobstack.it",
  "prace-brigady.cz",
  "jenfirmy.cz",
  "prace.katalog.cz",
  "asociace.ai",
  "jenprace.cz",
  "dobraprace.cz",
  "hitprace.cz",
  "inwork.cz",
  "tip-prace.cz",
]);

/** Sources routed through RESIDENTIAL instead of datacenter (403 via datacenter, 2 Jan 2027). */
export const RESIDENTIAL_SOURCES: ReadonlySet<JobOffer["source"]> = new Set([
  "inwork.cz",
  "tip-prace.cz",
]);

export interface ProxySettings {
  enabled: boolean;
  sources: ReadonlySet<JobOffer["source"]>;
  /** Value safe to pass to a child Actor that declares a proxy input. */
  childProxyConfiguration?: {
    useApifyProxy: true;
    apifyProxyGroups: [];
  };
}

export function resolveProxySettings(
  proxyConfiguration: ProxyInput | undefined,
  proxySources: readonly string[] | undefined,
): ProxySettings {
  if (proxySources !== undefined && !Array.isArray(proxySources)) {
    throw new Error("proxySources must be an array of source IDs");
  }
  const sources = new Set<JobOffer["source"]>();
  for (const source of proxySources ?? []) {
    if (
      typeof source !== "string" ||
      !PROXY_ELIGIBLE_SOURCES.has(source as JobOffer["source"])
    ) {
      throw new Error(
        `proxySources may only contain direct public sources or startupjobs.cz; not eligible: ${String(source)}`,
      );
    }
    sources.add(source as JobOffer["source"]);
  }

  if (proxyConfiguration === undefined) {
    // Legacy input without the field keeps direct connections.
    return { enabled: false, sources };
  }
  if (
    !proxyConfiguration ||
    typeof proxyConfiguration !== "object" ||
    Array.isArray(proxyConfiguration)
  ) {
    throw new Error("proxyConfiguration must be an object");
  }
  if (proxyConfiguration.proxyUrls?.length) {
    throw new Error(
      "Custom proxy URLs are not supported; use the automatic Apify datacenter proxy",
    );
  }
  const groups = proxyConfiguration.apifyProxyGroups ?? [];
  if (
    !Array.isArray(groups) ||
    groups.some((group) => group !== "DATACENTER")
  ) {
    throw new Error("Only the DATACENTER Apify proxy group is supported");
  }
  if (proxyConfiguration.apifyProxyCountry) {
    throw new Error("Proxy country selection is not supported");
  }
  const enabled = proxyConfiguration.useApifyProxy === true;
  return {
    enabled,
    sources,
    ...(enabled
      ? {
          childProxyConfiguration: {
            useApifyProxy: true as const,
            apifyProxyGroups: [] as [],
          },
        }
      : {}),
  };
}

type Dispatcher = InstanceType<typeof ProxyAgent>;

const proxyContext = new AsyncLocalStorage<() => Promise<Dispatcher>>();

/** Shared, lazily created proxy dispatchers for one Actor run. */
export class SharedProxy {
  private dispatcherPromise: Promise<Dispatcher> | undefined;
  private dispatcher: Dispatcher | undefined;
  private residentialPromise: Promise<Dispatcher> | undefined;
  private residential: Dispatcher | undefined;

  constructor(private readonly settings: ProxySettings) {}

  get enabled(): boolean {
    return this.settings.enabled;
  }

  uses(source: JobOffer["source"]): boolean {
    return this.settings.enabled && this.settings.sources.has(source);
  }

  /** Dispatcher for description fetches of the given source, when the datacenter proxy is enabled for it. */
  async dispatcherFor(
    source: JobOffer["source"],
  ): Promise<Dispatcher | undefined> {
    if (this.uses(source)) return this.dispatcherForSource(source);
    // Description retries for other sources use the datacenter pool when
    // the proxy is enabled at all; only missing descriptions reach this.
    return this.settings.enabled ? this.dispatcherOrCreate() : undefined;
  }

  run<T>(source: JobOffer["source"], work: () => Promise<T>): Promise<T> {
    if (!this.uses(source)) return work();
    return proxyContext.run(() => this.dispatcherForSource(source), work);
  }

  async close(): Promise<void> {
    const dispatcher = this.dispatcher;
    const residential = this.residential;
    this.dispatcher = undefined;
    this.dispatcherPromise = undefined;
    this.residential = undefined;
    this.residentialPromise = undefined;
    await Promise.all([dispatcher?.close(), residential?.close()]);
  }

  private dispatcherForSource(
    source: JobOffer["source"],
  ): Promise<Dispatcher> {
    return RESIDENTIAL_SOURCES.has(source)
      ? this.residentialOrCreate()
      : this.dispatcherOrCreate();
  }

  private residentialOrCreate(): Promise<Dispatcher> {
    this.residentialPromise ??= (async () => {
      const configuration = await Actor.createProxyConfiguration({
        groups: ["RESIDENTIAL"],
        countryCode: "CZ",
      });
      const proxyUrl = configuration ? await configuration.newUrl() : undefined;
      if (!proxyUrl) {
        throw new Error("Apify residential proxy is not available for this run");
      }
      this.residential = new ProxyAgent(proxyUrl);
      return this.residential;
    })();
    return this.residentialPromise;
  }

  private dispatcherOrCreate(): Promise<Dispatcher> {
    this.dispatcherPromise ??= (async () => {
      // Automatic mode: Apify's shared datacenter pool. There is no
      // literal "DATACENTER" group on the account; naming it fails with
      // "proxy group was not found or is not accessible" (live run 2 Jan 2027).
      const configuration = await Actor.createProxyConfiguration({});
      const proxyUrl = configuration ? await configuration.newUrl() : undefined;
      if (!proxyUrl) {
        throw new Error("Apify datacenter proxy is not available for this run");
      }
      this.dispatcher = new ProxyAgent(proxyUrl);
      return this.dispatcher;
    })();
    return this.dispatcherPromise;
  }
}

/** Dispatcher for the current source scope, or undefined for a direct request. */
export async function currentProxyDispatcher(): Promise<
  Dispatcher | undefined
> {
  const create = proxyContext.getStore();
  return create ? create() : undefined;
}
