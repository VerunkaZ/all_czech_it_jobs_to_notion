import { afterEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({
  createProxyConfiguration: vi.fn(),
}));

vi.mock("apify", () => ({
  Actor: { createProxyConfiguration: io.createProxyConfiguration },
  log: { info: vi.fn(), warning: vi.fn() },
}));

import {
  resolveProxySettings,
  SharedProxy,
  currentProxyDispatcher,
} from "../src/proxy.js";
import { fetchText } from "../src/sources/fetch.js";

afterEach(() => {
  vi.restoreAllMocks();
  io.createProxyConfiguration.mockReset();
});

describe("resolveProxySettings", () => {
  it("keeps legacy input without proxyConfiguration direct", () => {
    const settings = resolveProxySettings(undefined, ["junior.guru"]);
    expect(settings.enabled).toBe(false);
    expect(settings.childProxyConfiguration).toBeUndefined();
  });

  it("enables only the datacenter group for selected sources", () => {
    const settings = resolveProxySettings(
      { useApifyProxy: true, apifyProxyGroups: ["DATACENTER"] },
      ["junior.guru", "startupjobs.cz"],
    );
    expect(settings.enabled).toBe(true);
    expect(settings.childProxyConfiguration).toEqual({
      useApifyProxy: true,
      apifyProxyGroups: [],
    });
  });

  it("rejects custom proxy URLs so credentials cannot leak to child Actors", () => {
    expect(() =>
      resolveProxySettings(
        { useApifyProxy: true, proxyUrls: ["http://user:pass@example.com"] },
        [],
      ),
    ).toThrow(/Custom proxy URLs/);
  });

  it("rejects other groups, countries and ineligible sources", () => {
    expect(() =>
      resolveProxySettings(
        { useApifyProxy: true, apifyProxyGroups: ["RESIDENTIAL"] },
        [],
      ),
    ).toThrow(/DATACENTER/);
    expect(() =>
      resolveProxySettings(
        { useApifyProxy: true, apifyProxyCountry: "CZ" },
        [],
      ),
    ).toThrow(/country/);
    for (const source of ["glassdoor.com", "cz.jooble.org", "linkedin.com"]) {
      expect(() =>
        resolveProxySettings({ useApifyProxy: true }, [source]),
      ).toThrow(/proxySources/);
    }
  });
});

describe("SharedProxy", () => {
  it("creates one lazy dispatcher shared by selected sources only", async () => {
    io.createProxyConfiguration.mockResolvedValue({
      newUrl: async () => "http://proxy.example:8000",
    });
    const settings = resolveProxySettings({ useApifyProxy: true }, [
      "junior.guru",
    ]);
    const proxy = new SharedProxy(settings);

    expect(io.createProxyConfiguration).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([
      proxy.run("junior.guru", () => currentProxyDispatcher()),
      proxy.run("junior.guru", () => currentProxyDispatcher()),
    ]);
    expect(first).toBeDefined();
    expect(second).toBe(first);
    expect(io.createProxyConfiguration).toHaveBeenCalledTimes(1);
    expect(io.createProxyConfiguration).toHaveBeenCalledWith({});

    const direct = await proxy.run("datatalk.cz", () =>
      currentProxyDispatcher(),
    );
    expect(direct).toBeUndefined();
    await proxy.close();
  });

  it("routes inwork and tip-prace through residential CZ proxy", async () => {
    io.createProxyConfiguration.mockResolvedValue({
      newUrl: async () => "http://proxy.example:8000",
    });
    const proxy = new SharedProxy(
      resolveProxySettings({ useApifyProxy: true }, ["inwork.cz", "tip-prace.cz", "junior.guru"]),
    );
    await proxy.run("inwork.cz", () => currentProxyDispatcher());
    await proxy.run("tip-prace.cz", () => currentProxyDispatcher());
    await proxy.run("junior.guru", () => currentProxyDispatcher());
    expect(io.createProxyConfiguration).toHaveBeenCalledWith({ groups: ["RESIDENTIAL"], countryCode: "CZ" });
    expect(io.createProxyConfiguration).toHaveBeenCalledWith({});
    expect(io.createProxyConfiguration).toHaveBeenCalledTimes(2);
    await proxy.close();
  });

  it("fails without a silent direct fallback when the proxy is unavailable", async () => {
    io.createProxyConfiguration.mockResolvedValue(undefined);
    const proxy = new SharedProxy(
      resolveProxySettings({ useApifyProxy: true }, ["junior.guru"]),
    );
    await expect(
      proxy.run("junior.guru", () => currentProxyDispatcher()),
    ).rejects.toThrow(/not available/);
  });

  it("routes fetchText through the dispatcher and surfaces HTTP refusal", async () => {
    io.createProxyConfiguration.mockResolvedValue({
      newUrl: async () => "http://proxy.example:8000",
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("ok", { status: 200 }))
      .mockResolvedValueOnce(new Response("no", { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    const proxy = new SharedProxy(
      resolveProxySettings({ useApifyProxy: true }, ["junior.guru"]),
    );

    await expect(
      proxy.run("junior.guru", () => fetchText("https://example.com/a")),
    ).resolves.toBe("ok");
    expect(fetchMock.mock.calls[0][1]).toHaveProperty("dispatcher");

    await expect(
      proxy.run("junior.guru", () => fetchText("https://example.com/b")),
    ).rejects.toThrow(/HTTP 403/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await proxy.close();
  });
});
