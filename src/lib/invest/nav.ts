// The /vault/invest/ page list, shared by the layout (navigation) and the quick search (Ctrl+K).
// `more: true` = rarely used: shown under „Mai mult” so the navigation fits on a phone.

export interface NavItem {
  key: string;
  label: string;
  href: string;
  more?: boolean;
  /** Extra words the quick search matches (Romanian, no need for diacritics) */
  keywords?: string;
}
export interface NavGroup { label: string; items: NavItem[] }

export const NAV_GROUPS: NavGroup[] = [
  { label: 'Acum', items: [
    { key: 'panou',      label: 'Panou',      href: '/vault/invest/', keywords: 'acasa dashboard alerte' },
  ] },
  { label: 'Ce am', items: [
    { key: 'portofoliu', label: 'Portofoliu', href: '/vault/invest/portofoliu/', keywords: 'pozitii tranzactii conturi instrumente alocare' },
    { key: 'avere',      label: 'Avere netă', href: '/vault/invest/avere/', keywords: 'active datorii fond urgenta net worth' },
    { key: 'calendar',   label: 'Calendar',   href: '/vault/invest/calendar/', keywords: 'dividende cupoane scadente venituri' },
    { key: 'scaderi',    label: 'Scăderi',    href: '/vault/invest/oportunitati/', keywords: 'drawdown oportunitati maxim' },
  ] },
  { label: 'Planuri', items: [
    { key: 'plan',       label: 'Plan',       href: '/vault/invest/plan/', keywords: 'proiectie monte carlo fi independenta' },
    { key: 'obiective',  label: 'Obiective',  href: '/vault/invest/obiective/', keywords: 'tinte goals' },
    { key: 'pensie',     label: 'Pensie',     href: '/vault/invest/pensie/', keywords: 'retragere swr pilon' },
    { key: 'ips',        label: 'IPS',        href: '/vault/invest/ips/', keywords: 'politica reguli investment policy' },
    { key: 'imobiliare', label: 'Imobiliare', href: '/vault/invest/imobiliare/', keywords: 'apartament credit ipotecar chirie' },
    { key: 'leaduri',    label: 'Lead-uri',   href: '/vault/invest/lead-uri/', more: true, keywords: 'imobiliare anunturi' },
    { key: 'blocnou',    label: 'Bloc nou',   href: '/vault/invest/bloc-nou/', more: true, keywords: 'imobiliare dezvoltator' },
    { key: 'jurnal',     label: 'Jurnal',     href: '/vault/invest/jurnal/', more: true, keywords: 'decizii note' },
  ] },
  { label: 'Analize', items: [
    { key: 'rapoarte',   label: 'Rapoarte',   href: '/vault/invest/rapoarte/', keywords: 'anual randament xirr twr' },
    { key: 'taxe',       label: 'Taxe',       href: '/vault/invest/taxe/', keywords: 'impozit cass declaratia unica anaf' },
    { key: 'costuri',    label: 'Costuri',    href: '/vault/invest/costuri/', more: true, keywords: 'ter comisioane fonduri' },
    { key: 'simulare',   label: 'Ce-ar fi dacă', href: '/vault/invest/simulare/', more: true, keywords: 'simulare scenariu what if' },
  ] },
  { label: 'Date', items: [
    { key: 'date',       label: 'Date și copii', href: '/vault/invest/date/', more: true, keywords: 'backup export import copie istoric stare sistem' },
    { key: 'import',     label: 'Import CSV', href: '/vault/invest/import/', more: true, keywords: 'broker fisier interactive brokers' },
    { key: 'ghid',       label: 'Ghid',       href: '/vault/invest/ghid/', more: true, keywords: 'ajutor help cum' },
  ] },
];

/** Groups with only the items shown directly in the navigation (empty groups dropped). */
export const mainGroups = (groups: NavGroup[] = NAV_GROUPS): NavGroup[] =>
  groups.map(g => ({ ...g, items: g.items.filter(i => !i.more) })).filter(g => g.items.length);

/** Items under „Mai mult”, in navigation order. */
export const moreItems = (groups: NavGroup[] = NAV_GROUPS): NavItem[] => groups.flatMap(g => g.items.filter(i => i.more));

export const allNavItems = (groups: NavGroup[] = NAV_GROUPS): NavItem[] => groups.flatMap(g => g.items);
