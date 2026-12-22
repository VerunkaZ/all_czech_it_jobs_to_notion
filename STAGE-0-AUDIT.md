# Locked dependency review

At base 9e9f29eb67b3e579bea430fa2d080803a17a324f, npm 11.21.3 reported the same 19 affected package names with both `npm audit` and `npm audit --omit=dev`. There are 15 high and 4 moderate package findings, including 3 direct dependencies and 16 transitive ones. Nine distinct advisories (2 high, 7 moderate) originate in four transitive packages. The other 15 package names inherit findings. No extra development-only findings appeared. Advisory data can change independently of the lock.

## Exposure and compatibility

- **HTML parsing** — src/page-description.ts calls Cheerio load on fetched HTML. The normal parser uses parse5. Treat malformed external input as relevant to availability. Cheerio 1.2.0 requires parse5 ^7.3.0 and nested copies require ^7.0.0. The first fixed release is 8.1.1.
- **Selectors** — Cheerio uses cheerio-select and css-select, both requiring css-what ^6.1.0. The first fixed release is 8.1.0. Actor selectors are generally authored in code. Untrusted HTML alone does not establish control of selector syntax.
- **Glob matching** — Apify and Crawlee bring in @crawlee/core, which requires minimatch ^9.0.0. Version 11.0.8 clears both listed ranges. No direct Actor minimatch calls or proven untrusted glob path were identified.
- **Proxy support** — Apify SDK → apify-client → proxy-agent → pac-proxy-agent → get-uri → basic-ftp. The last edge requires ^5.0.2, and 6.2.4 clears all three ranges. The Actor uses Apify storage and lifecycle APIs. Its explicit proxy helper uses undici ProxyAgent. No direct FTP listing or proven FTP-backed PAC path was found. Deployment proxy configuration was not inspected.

The Actor directly imports apify, cheerio and undici. No direct @crawlee/cheerio import was found. Removing it would not eliminate the independent Cheerio and SDK paths. Undici was not flagged. Static inspection does not prove absence of indirect exposure.

The audit recommends Apify 4.0.0 for the FTP chain and offers no automatic fix for the other paths. npm outdated showed no newer allowed direct production release. Registry version lists and installed dependency ranges rule out a compatible leaf update for these findings. No forced overrides or dependency changes were made. Reassess parent upgrades in an isolated migration with parser fixtures and SDK compatibility checks before deployment.

## Production findings

| Package                         | Locked versions    | Relationship | Severity | Via                                                                           |
| ------------------------------- | ------------------ | ------------ | -------- | ----------------------------------------------------------------------------- |
| @crawlee/basic                  | 3.18.4             | transitive   | high     | @crawlee/core, @crawlee/utils                                                 |
| @crawlee/cheerio                | 3.18.4             | direct       | high     | @crawlee/http, @crawlee/utils, cheerio                                        |
| @crawlee/core                   | 3.18.4             | transitive   | high     | @crawlee/utils, minimatch                                                     |
| @crawlee/http                   | 3.18.4             | transitive   | high     | @crawlee/basic, @crawlee/core, @crawlee/utils, cheerio                        |
| @crawlee/utils                  | 3.18.4             | transitive   | high     | cheerio                                                                       |
| apify                           | 3.8.0              | direct       | high     | @crawlee/core, @crawlee/utils, apify-client                                   |
| apify-client                    | 2.26.2             | transitive   | high     | proxy-agent                                                                   |
| basic-ftp                       | 5.3.1              | transitive   | high     | own advisories                                                                |
| cheerio                         | 1.0.0-rc.12, 1.2.0 | direct       | high     | cheerio-select, parse5, parse5-htmlparser2-tree-adapter, parse5-parser-stream |
| cheerio-select                  | 2.1.0              | transitive   | moderate | css-select, css-what                                                          |
| css-select                      | 5.2.2              | transitive   | moderate | css-what                                                                      |
| css-what                        | 6.2.2              | transitive   | moderate | own advisories                                                                |
| get-uri                         | 6.0.5              | transitive   | high     | basic-ftp                                                                     |
| minimatch                       | 9.0.9              | transitive   | moderate | own advisories                                                                |
| pac-proxy-agent                 | 7.2.0              | transitive   | high     | get-uri                                                                       |
| parse5                          | 7.3.0              | transitive   | high     | own advisories                                                                |
| parse5-htmlparser2-tree-adapter | 7.1.0              | transitive   | high     | parse5                                                                        |
| parse5-parser-stream            | 7.1.2              | transitive   | high     | parse5                                                                        |
| proxy-agent                     | 6.5.0              | transitive   | high     | pac-proxy-agent                                                               |

## Advisory records

- [GHSA-c475-qrg2-pj4r](https://github.com/advisories/GHSA-c475-qrg2-pj4r) — basic-ftp `<=6.2.0` (high). basic-ftp: Quadratic-time CPU denial of service in Client.list() Unix directory-listing parser (RE_LINE backtracking)
- [GHSA-5pm8-86m8-9m6r](https://github.com/advisories/GHSA-5pm8-86m8-9m6r) — basic-ftp `<=6.2.3` (moderate). basic-ftp: Uncaught TypeError in MLSD directory-listing parser via **proto** fact name causes DoS in Client.list()
- [GHSA-r4jh-29pc-gfqr](https://github.com/advisories/GHSA-r4jh-29pc-gfqr) — basic-ftp `<=6.2.2` (moderate). basic-ftp: Uncaught exception crashes the Node.js process when a password (or resumed-download path) contains CR/LF
- [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4) — css-what `>=3.0.0 <8.1.0` (moderate). css-what accepts and re-emits raw CSS structural delimiters in selectors (scope-escape / CSS injection in consumers)
- [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942) — css-what `>=2.0.0 <8.1.0` (moderate). css-what: Deeply nested selectors overflow the parser call stack
- [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff) — css-what `>=3.0.0 <8.1.0` (moderate). css-what: Serializing deeply nested selector ASTs exhausts the call stack
- [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) — minimatch `>=7.0.0 <11.0.1` (moderate). minimatch has potential denial of service via globparts amplification
- [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) — minimatch `>=7.4.0 <=11.0.7` (moderate). minimatch: minimatch.escape() output matches more or less than the literal input
- [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84) — parse5 `>=7.0.0 <8.1.1` (high). parse5: denial of service through incorrect low-surrogate pairing
