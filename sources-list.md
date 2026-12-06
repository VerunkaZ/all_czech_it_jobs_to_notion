# Job board sources (user list)

Store Actor covers these:
- https://www.jobs.cz/ -> shahidirfan/Jobs-cz-Scraper
- https://www.profesia.cz/ -> unfenced-group/profesia-cz-scraper
- https://www.startupjobs.cz/ -> tsutseisoftware/startupjobs-scraper (startupjobs.cz, default source since build 0.1.45)

Custom parser built:
- https://data.mpsv.cz/web/data/prirustky-volnych-mist-za-celou-cr -> src/sources/mpsv.ts (opt-in official daily ICT/data changes; separate from Kurzy.cz)
- https://www.hitprace.cz/ -> src/sources/hitprace.ts (opt-in; nationwide profession listings from configured search phrases)
- https://www.dobraprace.cz/informacni-technologie/ -> src/sources/dobraprace.ts (opt-in; first public IT listing)
- https://www.jenprace.cz/nabidky/informatika -> src/sources/jenprace.ts (opt-in; first public IT listing)
- https://asociace.ai/prace/ -> src/sources/asociace-ai.ts (opt-in; title and original URL)
- https://www.datatalk.cz/datajobs/ -> src/sources/datatalk.ts
- https://junior.guru/jobs/ -> src/sources/junior-guru.ts
- https://www.titans.cz/ -> src/sources/titans.ts
- https://www.inwork.cz/ -> src/sources/inwork.ts (not in defaults; last recorded live test returned HTTP 403)
- https://www.jobstack.it/ -> src/sources/jobstack.ts (IT category pages chosen by query term, up to 2 pages each; company, location and salary not shown; build 0.1.52, test run PdKRFo319oD1fNMue, 4 items)
- https://www.cocuma.cz/jobs/ -> src/sources/cocuma.ts (page 1 only)
- https://www.cooljobs.eu/cz -> src/sources/cooljobs.ts (front page only, about 7 positions; company, location and salary not in feed)
- https://www.jobsik.cz/volna-pracovni-mista/it/ -> src/sources/jobsik.ts (IT category, all pages followed via ?paginator-page=N; title, company, city and salary parsed; default source since build 0.1.47, pending build)

Remaining portals (need custom parser or browser):
- https://www.miton.cz/
- https://www.atmoskop.cz/
- https://cz.jooble.org/
- https://www.volnamista.cz/
- https://www.pracezarohem.cz/
- https://www.prace-brigady.cz/ (listed twice in the original)
- https://www.gigaprace.cz/
- https://prace.centrum.cz/
- https://tip-prace.cz/
- https://prace.kurzy.cz/
- https://prace.katalog.cz/
- https://www.jenfirmy.cz/
