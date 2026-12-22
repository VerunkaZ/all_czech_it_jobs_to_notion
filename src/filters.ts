import type { JobOffer } from './types.js';

/** Keyword groups. Each group is one role family a user can switch on. */
export const KEYWORD_GROUPS: Record<string, string[]> = {
    groupDataBi: [
        'data analyst',
        'data engineer',
        'data scientist',
        'data architect',
        'data platform',
        'data consultant',
        'data specialist',
        'data governance',
        'data quality',
        'analytik',
        'datový analytik',
        'datový inženýr',
        'BI',
        'business intelligence',
        'ETL',
        'dbt',
        'Power BI',
        'Tableau',
        'data warehouse',
        'DWH',
        'Databricks',
        'Snowflake',
        'BigQuery',
        'SQL',
        'machine learning',
        'ML engineer',
        'AI engineer',
        'AI developer',
        'ML developer',
        'analytics engineer',
        'agentic',
        'agentic AI',
    ],
    groupBackendFrontend: [
        'backend',
        'frontend',
        'full stack',
        'fullstack',
        'web developer',
        'mobile developer',
        'vývojář',
        'programátor',
        'Java',
        'Python',
        '.NET',
        'PHP',
        'React',
        'Angular',
        'TypeScript',
        'software engineer',
        'software developer',
        'software architect',
        'low code developer',
        'low-code developer',
    ],
    groupQaTesting: ['QA', 'tester', 'test engineer', 'test automation'],
    groupDevopsCloud: [
        'devops',
        'cloud',
        'AWS',
        'Azure',
        'Kubernetes',
        'Docker',
        'site reliability',
        'SRE',
        'sysadmin',
        'správce sítě',
        'správce systémů',
    ],
    groupSecurity: [
        'security',
        'bezpečnost',
        'kybernetická bezpečnost',
        'penetration tester',
        'SOC',
        'cybersecurity',
    ],
    groupItSupport: [
        'helpdesk',
        'service desk',
        'IT support',
        'technická podpora',
        'IT podpora',
        'uživatelská podpora',
    ],
    groupProjectProduct: [
        'project manager',
        'product owner',
        'scrum master',
        'IT manager',
        'vedoucí IT',
        'IT projektový manažer',
    ],
    groupSapErp: ['SAP', 'ABAP', 'ERP', 'Oracle', 'Salesforce'],
};

/** Build the list of keywords that are active for the chosen groups plus custom words. */
export function activeKeywords(enabledGroups: string[], customKeywords: string[]): string[] {
    const fromGroups = enabledGroups.flatMap((g) => KEYWORD_GROUPS[g] ?? []);
    return [...fromGroups, ...customKeywords].map((k) => k.trim()).filter((k) => k.length > 0);
}

/** True if the term appears as a whole word in the text (case-insensitive). */
function hasWord(text: string, term: string): boolean {
    const escaped = term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu');
    return pattern.test(text);
}

/** Lowercase and strip accents, so "Plzeň" matches "plzen". */
function normalizeCity(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

/**
 * City filter for every source. Offers with no known location always pass.
 * An offer with a location passes if the location contains one of the chosen cities.
 */
/** Alternative names for a city, so "Prague" matches an offer that says "Praha" and the reverse. */
const CITY_ALIASES: Record<string, string[]> = {
    praha: ['prague', 'praga'],
    brno: ['brunn'],
    plzen: ['pilsen'],
    pilsen: ['plzen'],
};

/** Remote and home-office offers pass the city filter, whatever city they name. */
const REMOTE_MARKERS = ['remote', 'home office', 'home-office', 'homeoffice', 'z domova', 'anywhere'];

/** Apply Prague-area matching only when Prague is among the selected cities. */
const PRAGUE_NAMES = new Set(['praha', 'prague', 'praga']);
// Official Prague municipality annex and cadastre list, plus local aliases (e.g. Novodvorska).
const PRAGUE_DISTRICTS = [
    'andel',
    'barrandov',
    'bechovice',
    'benice',
    'bohnice',
    'branik',
    'brevnov',
    'brezineves',
    'bubenec',
    'budejovicka',
    'butovice',
    'cakovice',
    'cernokostelecka',
    'cerny most',
    'cerveny vrch',
    'chodov',
    'cholupice',
    'cimice',
    'dablice',
    'dejvice',
    'dolni chabry',
    'dolni mecholupy',
    'dolni pocernice',
    'dubec',
    'florenc',
    'haje',
    'hajek u uhrinevsi',
    'hloubetin',
    'hlubocepy',
    'hodkovicky',
    'holesovice',
    'holyne',
    'horni mecholupy',
    'horni pocernice',
    'hostavice',
    'hostivar',
    'hradcany',
    'hrdlorezy',
    'i. p. pavlova',
    'jinonice',
    'jizni mesto',
    'josefov',
    'kacerov',
    'kamyk',
    'karlin',
    'kbely',
    'klanovice',
    'kobylisy',
    'kolodeje',
    'kolovraty',
    'komorany',
    'kosire',
    'kralovice',
    'krc',
    'kreslice',
    'kunratice',
    'kyje',
    'ladvi',
    'lahovice',
    'letna',
    'letnany',
    'lhotka',
    'liben',
    'liboc',
    'libus',
    'lipany',
    'lipence',
    'lochkov',
    'lysolaje',
    'mala chuchle',
    'mala strana',
    'malesice',
    'masarykovo nadrazi',
    'michle',
    'miskovice',
    'modrany',
    'motol',
    'na knizeci',
    'nebusice',
    'nedvezi',
    'nedvezi u rican',
    'nove butovice',
    'nove dvory',
    'nove mesto',
    'novodvorska',
    'nusle',
    'opatov',
    'palmovka',
    'pankrac',
    'petriny',
    'petrovice',
    'pisnice',
    'pitkovice',
    'podoli',
    'predni kopanina',
    'prosek',
    'radlice',
    'radotin',
    'reporyje',
    'repy',
    'roztyly',
    'ruzyne',
    'satalice',
    'seberov',
    'sedlec',
    'slivenec',
    'smichov',
    'sobin',
    'stare mesto',
    'sterboholy',
    'stodulek',
    'stodulky',
    'strasnice',
    'stresovice',
    'strizkov',
    'suchdol',
    'tocna',
    'trebonice',
    'treboradice',
    'troja',
    'uhrineves',
    'ujezd',
    'ujezd nad lesy',
    'ujezd u pruhonic',
    'vaclavske namesti',
    'veleslavin',
    'velka chuchle',
    'vinohrady',
    'vinor',
    'vitezne namesti',
    'vltavska',
    'vokovice',
    'vrsovice',
    'vysehrad',
    'vysocany',
    'zabehlice',
    'zadni kopanina',
    'zahradni mesto',
    'zbraslav',
    'zizkov',
    'zlicin',
];
const EXPLICIT_NON_PRAGUE =
    /\b(?:brno|brunn|ostrava|plzen|pilsen|olomouc|liberec|pardubice|hradec kralove|ceske budejovice|kladno|beroun|bratislava)\b|\b(?:praha|prague|praga)[ -]*(?:vychod|zapad|east|west)\b/;
const PRAGUE_CITY_WORD =
    /\b(?:praha|prague|praga)\b(?!\s*(?:[-–—]\s*)?(?:vychod|zapad|east|west)\b)|\b(?:praha|prague|praga)(?:[1-9]|1\d|2[0-2])\b/;
const REMOTE_ONLY_LOCATION =
    /^(?:100\s*%\s*|fully\s+|plne\s+)?(?:remote|home[ -]?office|z domova|anywhere)(?:\s*[-–—,(/]\s*(?:cz|cr|cesko|czechia|czech republic|eu|europe|worldwide)\)?)?$/;

export function matchesCity(job: JobOffer, cities: string[]): boolean {
    const names = cities.map(normalizeCity).filter(Boolean);
    if (!names.length || !job.location?.trim()) return true;
    const location = normalizeCity(job.location).replace(/\s+/g, ' ');
    if (!names.some((name) => PRAGUE_NAMES.has(name))) {
        return (
            REMOTE_MARKERS.some((marker) => location.includes(marker)) ||
            names
                .flatMap((name) => [name, ...(CITY_ALIASES[name] ?? [])])
                .some((name) => location.includes(name))
        );
    }
    if (REMOTE_ONLY_LOCATION.test(location)) return true;
    if (PRAGUE_CITY_WORD.test(location)) return true;
    if (
        !EXPLICIT_NON_PRAGUE.test(location.replace(/[–—]/g, '-')) &&
        PRAGUE_DISTRICTS.some((district) => hasWord(location, district))
    )
        return true;
    // Mixed city selections can still explicitly allow other locations.
    return names
        .filter((name) => !PRAGUE_NAMES.has(name))
        .flatMap((name) => [name, ...(CITY_ALIASES[name] ?? [])])
        .some((name) => hasWord(location, name));
}

/**
 * A job passes only if its title contains at least one active keyword as a whole word,
 * and no exclude word appears in the title. Keywords are always required for every source,
 * so an empty keyword list drops every offer instead of letting all of them through.
 */
export function matchesFilters(job: JobOffer, keywords: string[], excludeKeywords: string[]): boolean {
    const title = job.title;
    if (excludeKeywords.some((k) => k.trim() && hasWord(title, k.trim()))) return false;
    if (keywords.length === 0) return false;
    return keywords.some((k) => hasWord(title, k));
}
