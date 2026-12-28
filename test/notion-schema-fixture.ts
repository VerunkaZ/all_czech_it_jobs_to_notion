import { readFileSync } from "node:fs";

export function databaseProperties(ids?: string[]) {
  const sources: string[] = JSON.parse(
    readFileSync(".actor/input_schema.json", "utf8"),
  ).properties.sources.default;
  return {
    Name: { type: "title" },
    Company: { type: "rich_text" },
    Location: { type: "rich_text" },
    Salary: { type: "rich_text" },
    Source: {
      type: "select",
      select: {
        options: (ids ?? [...sources, "indeed.com"]).map((name) => ({ name })),
      },
    },
    URL: { type: "url" },
    Query: { type: "rich_text" },
    Scraped: { type: "date" },
  };
}

// Serve only the database schema request. Existing endpoint fixtures still handle every query and write.
export function withDatabaseSchema(
  next: (url: string, init: RequestInit) => Promise<Response>,
) {
  return (url: string, init: RequestInit) =>
    init?.method === "GET" &&
    /^https:\/\/api\.notion\.com\/v1\/databases\/[^/?]+$/.test(url)
      ? Promise.resolve(Response.json({ properties: databaseProperties() }))
      : next(url, init);
}
