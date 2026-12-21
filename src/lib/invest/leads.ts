// Apartment leads and new-build projects: pure helpers (tested in leads.test.ts).
// Labels are Romanian because they are shown as-is on the pages.
import type {
  PropertyLead, LeadStatus, InstallState, HeatingKind, SeismicState, PropertyCondition,
  NewBuildDoc, NewBuildProject, NewBuildQuestion, NewBuildCategory, NewBuildProjectStatus,
  ViewingCheck, TrancheKey, InvestData,
} from './types';
import { TRANCHE_KEYS } from './types';

// ───────────────────────── Labels ─────────────────────────

export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  nou: 'Nou', contactat: 'Contactat', vizionare: 'Vizionare programată', vazut: 'Văzut', negociere: 'În negociere',
  oferta: 'Ofertă făcută', rezervat: 'Rezervat / antecontract', cumparat: 'Cumpărat', respins: 'Respins', vandut: 'Vândut altcuiva',
};
/** Statuses that are finished: hidden by default in the list. */
export const CLOSED_LEAD_STATUSES: readonly LeadStatus[] = ['cumparat', 'respins', 'vandut'];

export const INSTALL_LABEL: Record<InstallState, string> = { schimbata: 'Schimbată', partial: 'Parțial', originala: 'Originală', necunoscut: 'Nu știu' };
export const HEATING_LABEL: Record<HeatingKind, string> = {
  centrala_proprie: 'Centrală proprie', termoficare: 'Termoficare (RADET etc.)', centrala_bloc: 'Centrală de bloc', pompa_caldura: 'Pompă de căldură', altul: 'Altul',
};
export const SEISMIC_LABEL: Record<SeismicState, string> = {
  fara: 'Neîncadrat (fără bulină)', rs1: 'Clasa I (RsI)', rs2: 'Clasa II (RsII)', rs3: 'Clasa III (RsIII)', rs4: 'Clasa IV (RsIV)', consolidat: 'Consolidat', necunoscut: 'Nu știu',
};
export const CONDITION_LABEL: Record<PropertyCondition, string> = { renovat: 'Renovat', locuibil: 'Locuibil', de_renovat: 'De renovat', la_rosu: 'La roșu / gri' };

export const NB_CATEGORY_LABEL: Record<NewBuildCategory, string> = {
  jurist: '⚖️ Jurist & legislație', structurist: '🏗️ Structură & instalații', arhitect: '📐 Arhitectură & amplasare', bancar: '🏦 Bancar & financiar', altele: '📝 Altele',
};
export const NB_STATUS_LABEL: Record<NewBuildProjectStatus, string> = {
  de_vizitat: 'De vizitat', programat: 'Întâlnire programată', analiza: 'În analiză', oferta: 'Ofertă primită', rezervat: 'Rezervat', respins: 'Respins',
};

// ───────────────────────── Leads ─────────────────────────

/** What to ask the owner or agent on the first call (secondary market). Ticked per lead. */
export const LEAD_PHONE_CHECKS: { id: string; text: string }[] = [
  { id: 'motiv', text: 'De ce vinde și de cât timp e la vânzare?' },
  { id: 'acte', text: 'Acte: intabulat, cadastru, extras CF recent; proprietar unic sau moștenire / succesiune?' },
  { id: 'sarcini', text: 'Există ipotecă, sechestru sau alte sarcini? Se radiază la vânzare?' },
  { id: 'intretinere', text: 'Cât e întreținerea iarna / vara și există datorii la asociație?' },
  { id: 'bloc', text: 'Anul construcției, structura, încadrarea în clasa de risc seismic / consolidare' },
  { id: 'instalatii', text: 'Instalația electrică și cea sanitară au fost schimbate? Când?' },
  { id: 'incalzire', text: 'Ce încălzire are (centrală proprie, termoficare) și ce tâmplărie?' },
  { id: 'renovari', text: 'Ce s-a renovat și când? Ce rămâne în apartament (mobilă, electrocasnice)?' },
  { id: 'vecini', text: 'Vecini, zgomot, parcare, probleme cunoscute (infiltrații, igrasie)?' },
  { id: 'pret', text: 'Prețul e negociabil? Ce ofertă ar accepta? Cine plătește comisionul agenției?' },
  { id: 'mutare', text: 'Când se poate elibera apartamentul? Acceptă cumpărare cu credit?' },
];

export const pricePerSqm = (price: number | undefined, area: number | undefined) =>
  price !== undefined && area !== undefined && area > 0 ? price / area : null;

/** Discount obtained (negative = paid more than asked). */
export const discountPct = (asked?: number, negotiated?: number) =>
  asked && negotiated !== undefined && asked > 0 ? (asked - negotiated) / asked : null;

/** The price that counts: negotiated if known, else asked. */
export const effectivePrice = (l: PropertyLead) => l.negotiatedPriceEur ?? l.askingPriceEur;

/** Points worth checking, derived only from what George typed. */
export function leadFlags(l: PropertyLead, today: string): string[] {
  const out: string[] = [];
  const year = Number(today.slice(0, 4));
  if (l.yearBuilt !== undefined && l.yearBuilt < 1978 && (!l.seismic || l.seismic === 'necunoscut'))
    out.push('Bloc construit înainte de cutremurul din 1977: verifică încadrarea în clasa de risc seismic și eventuala consolidare.');
  if (l.seismic === 'rs1' || l.seismic === 'rs2') out.push('Clădire încadrată în clasa I/II de risc seismic: multe bănci nu dau credit, iar asigurarea și revânzarea sunt dificile.');
  const old = (st?: InstallState, y?: number) => st === 'originala' || (st === undefined && l.yearBuilt !== undefined && l.yearBuilt < 1990) || (y !== undefined && year - y > 30);
  if (old(l.electric, l.electricYear)) out.push('Instalația electrică pare veche: pune deoparte buget pentru refacere.');
  if (old(l.plumbing, l.plumbingYear)) out.push('Instalația sanitară pare veche: pune deoparte buget pentru refacere.');
  if (l.floor !== undefined && l.floor >= 4 && l.elevator === false) out.push(`Etajul ${l.floor} fără lift.`);
  if (l.floor !== undefined && l.floorsTotal !== undefined && l.floor === l.floorsTotal && l.floorsTotal > 1) out.push('Ultimul etaj: întreabă de hidroizolația terasei și de infiltrații.');
  if (l.floor === 0) out.push('Parter: întreabă de umiditate, zgomot și siguranță.');
  if (l.nextActionDate && l.nextActionDate < today && !CLOSED_LEAD_STATUSES.includes(l.status)) out.push(`Următorul pas era programat pe ${l.nextActionDate}.`);
  return out;
}

export type LeadSort = 'updated' | 'price' | 'sqm' | 'rating' | 'year' | 'next';

export function sortLeads(leads: readonly PropertyLead[], by: LeadSort): PropertyLead[] {
  const num = (v: number | null | undefined, empty: number) => (v === null || v === undefined ? empty : v);
  const cmp: Record<LeadSort, (a: PropertyLead, b: PropertyLead) => number> = {
    updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
    price: (a, b) => num(effectivePrice(a), Infinity) - num(effectivePrice(b), Infinity),
    sqm: (a, b) => num(pricePerSqm(effectivePrice(a), a.usableArea), Infinity) - num(pricePerSqm(effectivePrice(b), b.usableArea), Infinity),
    rating: (a, b) => num(b.rating, 0) - num(a.rating, 0),
    year: (a, b) => num(b.yearBuilt, 0) - num(a.yearBuilt, 0),
    next: (a, b) => (a.nextActionDate ?? '9999').localeCompare(b.nextActionDate ?? '9999'),
  };
  return [...leads].sort((a, b) => cmp[by](a, b) || b.updatedAt.localeCompare(a.updatedAt));
}

export function leadMatches(l: PropertyLead, q: string) {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return [l.title, l.zone, l.address, l.contactName, l.contactPhone, l.notes, l.source].some(x => x?.toLowerCase().includes(t));
}

const csvCell = (v: unknown) => {
  if (v === undefined || v === null) return '';
  const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function leadsCsv(leads: readonly PropertyLead[]): string {
  const cols: [string, (l: PropertyLead) => unknown][] = [
    ['titlu', l => l.title], ['status', l => LEAD_STATUS_LABEL[l.status]], ['zona', l => l.zone], ['adresa', l => l.address],
    ['camere', l => l.rooms], ['mp_util', l => l.usableArea], ['etaj', l => l.floor], ['etaje_bloc', l => l.floorsTotal],
    ['an_constructie', l => l.yearBuilt], ['instalatie_electrica', l => l.electric && INSTALL_LABEL[l.electric]],
    ['instalatie_sanitara', l => l.plumbing && INSTALL_LABEL[l.plumbing]], ['risc_seismic', l => l.seismic && SEISMIC_LABEL[l.seismic]],
    ['pret_cerut_eur', l => l.askingPriceEur], ['pret_negociat_eur', l => l.negotiatedPriceEur],
    ['eur_mp', l => { const v = pricePerSqm(effectivePrice(l), l.usableArea); return v === null ? undefined : Math.round(v); }],
    ['nota', l => l.rating], ['urmatorul_pas', l => l.nextAction], ['data_pas', l => l.nextActionDate],
    ['contact', l => l.contactName], ['telefon', l => l.contactPhone], ['link', l => l.link], ['actualizat', l => l.updatedAt],
  ];
  const rows = leads.map(l => cols.map(([, f]) => csvCell(f(l))).join(';'));
  return '﻿' + [cols.map(([n]) => n).join(';'), ...rows].join('\r\n') + '\r\n';
}

// ───────────────────────── New builds ─────────────────────────

/**
 * Built-in questions for a developer / sales agent, adapted from George's own meeting guide
 * (made general: no project or neighbourhood names). George can hide any and add his own.
 */
export const NEW_BUILD_QUESTIONS: NewBuildQuestion[] = [
  { id: 'j1', category: 'jurist', title: 'Numărul și data Autorizației de Construire (AC); există litigii pe teren, PUZ sau AC?', why: 'Verifici legalitatea construcției și riscul de suspendare a șantierului.' },
  { id: 'j2', category: 'jurist', title: 'Cine e proprietarul terenului și există ipotecă bancară? Banca se obligă în scris să radieze ipoteca la plata finală?', why: 'Apartamentul trebuie să fie liber de sarcini la contractul final.' },
  { id: 'j3', category: 'jurist', title: 'Antecontractul se autentifică la notar și se notează în Cartea Funciară?', why: 'Notarea în CF blochează vânzarea aceluiași apartament către altcineva.' },
  { id: 'j4', category: 'jurist', title: 'Cum sunt protejați banii de avans (cont escrow dedicat proiectului sau contul curent al firmei)?', why: 'Protejează avansul dacă proiectul intră în blocaj financiar.' },
  { id: 'j5', category: 'jurist', title: 'Penalități în oglindă pentru întârzierea predării (dată fermă, perioadă de grație, rezoluțiune + dobândă)?', why: 'Contractul nu trebuie să penalizeze doar cumpărătorul.' },
  { id: 'j6', category: 'jurist', title: 'Cum e definită „predarea efectivă”: plata finală condiționată de PVRTL, intabulare, contoare individuale și apartament gata de mutare?', why: 'Previne situația în care plătești tot și nu te poți muta luni de zile.' },
  { id: 'j7', category: 'jurist', title: 'Clauza pentru diferențe de suprafață (toleranță 2–3% și recalcularea prețului în minus)?', why: 'Dacă apartamentul iese mai mic la măsurători, plătești proporțional mai puțin.' },
  { id: 'j8', category: 'jurist', title: 'Administrarea blocului după predare: spații păstrate de dezvoltator, firmă impusă, cost estimat pe mp?', why: 'Costurile lunare pot fi mari dacă firma e impusă fără limite.' },
  { id: 's1', category: 'structurist', title: 'Cine e antreprenorul general (constructorul efectiv) și dirigintele de șantier?', why: 'Calitatea reală depinde de cine execută lucrările.' },
  { id: 's2', category: 'structurist', title: 'Hidroizolația subsolurilor (pânza freatică din zonă: cuvă albă, aditivi de cristalizare, drenaj)?', why: 'Zonele cu apă freatică ridicată au risc de infiltrații în parcări.' },
  { id: 's3', category: 'structurist', title: 'Din ce sunt pereții dintre apartamente și cei interiori (cărămidă sau gips-carton dublu placat cu vată bazaltică)?', why: 'Contează pentru izolarea fonică și pentru prinderea mobilierului.' },
  { id: 's4', category: 'structurist', title: 'Există izolație fonică sub șapă (membrană pentru zgomotul de impact)?', why: 'Oprește zgomotul de pași și de mobilă trasă de la vecinii de sus.' },
  { id: 's5', category: 'structurist', title: 'Încălzire, răcire și ventilație: pardoseală, centrală proprie/de bloc, pompe de căldură, AC inclus sau doar pre-echipat?', why: 'Impact mare asupra facturilor și asupra costurilor de montaj.' },
  { id: 's6', category: 'structurist', title: 'Tâmplăria (aluminiu/PVC, geam triplu) și izolația fațadei (vată bazaltică sau polistiren, ce grosime)?', why: 'Eficiență termică, izolare fonică și siguranță la incendiu.' },
  { id: 's7', category: 'structurist', title: 'Are certificare nZEB sau Green Homes? (credit verde cu dobândă mai mică)', why: 'Poate aduce reduceri directe de dobândă la creditul ipotecar.' },
  { id: 's8', category: 'structurist', title: 'Parcare subterană clasică sau sistem mecanic (limite de greutate/înălțime, mentenanță)? Pregătire pentru stații de încărcare EV?', why: 'Sistemele mecanice au limite stricte și costuri lunare de service.' },
  { id: 'a1', category: 'arhitect', title: 'Schița cotată exactă, cu dimensiuni pe fiecare perete (nu randare de marketing)?', why: 'Verifici dacă încap patul, dulapurile și zona de lucru.' },
  { id: 'a2', category: 'arhitect', title: 'Orientarea cardinală și studiul de însorire (umbrire de la clădirile din jur)?', why: 'Clădirile înalte din apropiere pot umbri etajele de jos.' },
  { id: 'a3', category: 'arhitect', title: 'Unde sunt echipamentele tehnice (chillere, ventilații, rampa garajului, pubele) și ce va fi la parter?', why: 'Eviți zgomotul continuu și aprovizionarea dimineața devreme.' },
  { id: 'a4', category: 'arhitect', title: 'Ce se poate construi pe parcelele vecine (risc să-ți blocheze priveliștea)?', why: 'Nu plăti în plus pentru o priveliște care poate dispărea.' },
  { id: 'a5', category: 'arhitect', title: 'Raportul dintre suprafața utilă, balcon/terasă și suprafața construită?', why: 'Compari corect doar la €/mp util interior.' },
  { id: 'b1', category: 'bancar', title: 'Prețul include TVA sau e „+ TVA”? Cine suportă o schimbare a cotei de TVA până la predare?', why: 'TVA-ul schimbă masiv bugetul final și trebuie scris în contract.' },
  { id: 'b2', category: 'bancar', title: 'La ce curs se fac plățile în lei: BNR fără marjă sau curs de bancă + marjă?', why: 'O marjă de 1–1,5% la un preț mare înseamnă mii de euro pierduți.' },
  { id: 'b3', category: 'bancar', title: 'Ce variante de plată în tranșe există (ex. 1% rezervare + 5% antecontract + restul la predarea efectivă)?', why: 'Cu cât expui mai puțini bani înainte de predare, cu atât riscul e mai mic.' },
  { id: 'b4', category: 'bancar', title: 'Bănci partenere și protecție dacă banca nu aprobă creditul sau evaluează imobilul sub preț?', why: 'Să nu pierzi avansul în caz de subevaluare.' },
  { id: 'b5', category: 'bancar', title: 'Parcarea și boxa sunt obligatorii? Ce preț au și ce cotă de TVA?', why: 'Pot adăuga sume mari la bugetul real.' },
  { id: 'b6', category: 'bancar', title: 'Ce costuri apar la predare (branșări, contoare, fond de rulment)?', why: 'Pot adăuga sume neprevăzute chiar la mutare.' },
];

/** Documents to ask for by e-mail (from George's guide). */
export const NEW_BUILD_DOCS: { id: string; text: string }[] = [
  { id: 'd1', text: 'Oferta scrisă personalizată (preț apartament, parcare, TVA defalcat, tranșe, curs)' },
  { id: 'd2', text: 'Schița cotată (PDF/CAD) și planul etajului' },
  { id: 'd3', text: 'Fișa tehnică detaliată / caietul de finisaje' },
  { id: 'd4', text: 'Draftul promisiunii de vânzare-cumpărare (antecontract)' },
  { id: 'd5', text: 'Copia Autorizației de Construire și extras de Carte Funciară recent al terenului' },
];

/** Built-in questions minus the hidden ones, plus George's own. */
export function activeQuestions(doc: NewBuildDoc | undefined): NewBuildQuestion[] {
  const hidden = new Set(doc?.hiddenQuestions ?? []);
  return [...NEW_BUILD_QUESTIONS.filter(q => !hidden.has(q.id)), ...(doc?.customQuestions ?? [])];
}

export function projectProgress(p: NewBuildProject, questions: readonly NewBuildQuestion[]) {
  let answered = 0, flags = 0;
  for (const q of questions) {
    const a = p.answers[q.id];
    if (a?.status === 'ok') answered++;
    if (a?.status === 'flag') { answered++; flags++; }
  }
  const docs = NEW_BUILD_DOCS.filter(d => p.docs?.[d.id]).length;
  return { answered, flags, total: questions.length, docs, docsTotal: NEW_BUILD_DOCS.length };
}

export interface NewBuildCalc {
  aptWithVat: number | null;
  parkingWithVat: number;
  total: number | null;
  vatTotal: number | null;
  /** € per usable m², VAT included, apartment only */
  sqmWithVat: number | null;
  /** € per m² including balcony/terrace, VAT included */
  sqmTotalWithVat: number | null;
  /** Paid before the effective handover (reservation + pre-contract + intermediate) */
  beforeHandover: number | null;
  beforeHandoverPct: number | null;
  atHandover: number | null;
  /** Down payment share not covered by the tranches (paid at handover) */
  downAtHandover: number | null;
  tranchesTooHigh: boolean;
  /** Extra paid because of the developer's FX margin, on the whole price */
  fxLoss: number | null;
}

/** Price with VAT, € / m² and how much money is exposed before the effective handover. */
export function newBuildCalc(p: NewBuildProject): NewBuildCalc {
  const vat = p.vatRate ?? 0.21;
  const aptWithVat = p.priceNoVatEur !== undefined ? p.priceNoVatEur * (1 + vat) : null;
  const parkingWithVat = (p.parkingNoVatEur ?? 0) * (1 + (p.parkingVatRate ?? vat));
  const total = aptWithVat === null ? null : aptWithVat + parkingWithVat;
  const vatTotal = p.priceNoVatEur === undefined ? null : p.priceNoVatEur * vat + (p.parkingNoVatEur ?? 0) * (p.parkingVatRate ?? vat);
  const area = p.usableArea && p.usableArea > 0 ? p.usableArea : null;
  const sqmWithVat = aptWithVat !== null && area ? aptWithVat / area : null;
  const sqmTotalWithVat = aptWithVat !== null && area ? aptWithVat / (area + (p.terraceArea ?? 0)) : null;
  const tranches = (p.reservation ?? 0) + (p.preContract ?? 0) + (p.intermediate ?? 0);
  const beforeHandover = total === null ? null : total * tranches;
  return {
    aptWithVat, parkingWithVat, total, vatTotal, sqmWithVat, sqmTotalWithVat,
    beforeHandover, beforeHandoverPct: total === null ? null : tranches,
    atHandover: total === null || beforeHandover === null ? null : total - beforeHandover,
    downAtHandover: total === null || p.downTotal === undefined ? null : Math.max(0, p.downTotal - tranches) * total,
    tranchesTooHigh: p.downTotal !== undefined && tranches > p.downTotal + 1e-9,
    fxLoss: total === null || p.fxMargin === undefined ? null : total * p.fxMargin,
  };
}

/** Plain-text summary to paste into WhatsApp / e-mail after a meeting. */
export function projectReport(p: NewBuildProject, questions: readonly NewBuildQuestion[], fmtEur: (n: number) => string): string {
  const c = newBuildCalc(p);
  const pr = projectProgress(p, questions);
  const lines: string[] = [`${p.name}${p.developer ? ` — ${p.developer}` : ''}`];
  if (p.meetingDate) lines.push(`Întâlnire: ${p.meetingDate}${p.agentName ? ` cu ${p.agentName}` : ''}`);
  if (c.total !== null) lines.push(`Total cu TVA: ${fmtEur(c.total)}${c.sqmWithVat !== null ? ` (${fmtEur(c.sqmWithVat)}/mp util)` : ''}`);
  if (c.beforeHandover !== null) lines.push(`Plătit înainte de predare: ${fmtEur(c.beforeHandover)}`);
  lines.push(`Întrebări: ${pr.answered}/${pr.total} lămurite, ${pr.flags} semnale 🚩; documente primite ${pr.docs}/${pr.docsTotal}.`);
  const flagged = questions.filter(q => p.answers[q.id]?.status === 'flag');
  if (flagged.length) {
    lines.push('', '🚩 Semnale:');
    for (const q of flagged) lines.push(`- ${q.title}${p.answers[q.id]?.answer ? `: ${p.answers[q.id]!.answer}` : ''}`);
  }
  const ok = questions.filter(q => p.answers[q.id]?.status === 'ok' && p.answers[q.id]?.answer);
  if (ok.length) {
    lines.push('', 'Răspunsuri:');
    for (const q of ok) lines.push(`- ${q.title}: ${p.answers[q.id]!.answer}`);
  }
  const open = questions.filter(q => !p.answers[q.id] || p.answers[q.id].status === 'open');
  if (open.length) lines.push('', `Rămase de întrebat: ${open.length}`);
  if (p.notes) lines.push('', `Notițe: ${p.notes}`);
  return lines.join('\n');
}

// ───────────────────────── Viewing checklist ─────────────────────────

/** Generic things to look at during a viewing. Copied into the lead when George ticks or edits one. */
export const VIEWING_CHECKS: { id: string; text: string }[] = [
  { id: 'v_umezeala', text: 'Pete de umezeală sau mucegai: colțuri, tavan, baie, în spatele mobilei' },
  { id: 'v_fisuri', text: 'Fisuri în pereți, la colțurile ușilor și ale ferestrelor' },
  { id: 'v_apa', text: 'Presiunea apei și apa caldă: deschide robinetele, trage apa' },
  { id: 'v_electric', text: 'Tabloul electric (siguranțe automate), prize, împământare' },
  { id: 'v_incalzire', text: 'Centrala sau caloriferele: vârsta, ultima revizie, funcționează' },
  { id: 'v_ferestre', text: 'Ferestrele se închid etanș; fără condens între geamuri' },
  { id: 'v_lumina', text: 'Lumina naturală și orientarea camerelor' },
  { id: 'v_zgomot', text: 'Zgomot: stradă, vecini, lift, tubulatură (ideal, revino la altă oră)' },
  { id: 'v_suprafata', text: 'Suprafața reală față de anunț (măsoară o cameră)' },
  { id: 'v_contoare', text: 'Contoarele de apă, gaz și curent; repartitoarele' },
  { id: 'v_bloc', text: 'Scara, liftul, subsolul și acoperișul / terasa blocului' },
  { id: 'v_inventar', text: 'Ce rămâne în apartament față de ce scrie în anunț' },
  { id: 'v_parcare', text: 'Locuri de parcare în zonă seara' },
  { id: 'v_semnal', text: 'Semnal de telefon și furnizori de internet' },
  { id: 'v_acte', text: 'Cere să vezi actul de proprietate și un extras de Carte Funciară recent' },
];

/** The lead's checklist, or the built-in one (unticked) when George hasn't changed it yet. */
export const viewingItems = (l: Pick<PropertyLead, 'viewing'>): ViewingCheck[] =>
  l.viewing ?? VIEWING_CHECKS.map(c => ({ ...c }));

export function viewingProgress(l: Pick<PropertyLead, 'viewing'>) {
  const items = viewingItems(l);
  return { done: items.filter(i => i.done).length, total: items.length };
}

// ───────────────────────── € / m² per zone ─────────────────────────

export interface SqmStat { count: number; avg: number; median: number; min: number; max: number }
export interface ZoneStat { zone: string; leads: number; asking: SqmStat | null; negotiated: SqmStat | null }

function stat(values: number[]): SqmStat | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return {
    count: s.length, avg: s.reduce((a, b) => a + b, 0) / s.length,
    median: s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2, min: s[0], max: s[s.length - 1],
  };
}

export const NO_ZONE = '(fără zonă)';

/**
 * Asking and negotiated € per usable m² grouped by zone (case and spaces ignored; the first spelling is shown).
 * All statuses by default (a rejected lead is still a price seen in the market). Only leads with a usable area count. Sorted by number of leads, then name.
 */
export function zoneStats(leads: readonly PropertyLead[], opts: { activeOnly?: boolean } = {}): ZoneStat[] {
  const groups = new Map<string, { zone: string; leads: number; asking: number[]; negotiated: number[] }>();
  for (const l of leads) {
    if (opts.activeOnly && CLOSED_LEAD_STATUSES.includes(l.status)) continue;
    if (!l.usableArea || l.usableArea <= 0) continue;
    const name = l.zone?.trim().replace(/\s+/g, ' ') || NO_ZONE;
    const key = name.toLocaleLowerCase('ro-RO');
    const g = groups.get(key) ?? { zone: name, leads: 0, asking: [], negotiated: [] };
    const a = pricePerSqm(l.askingPriceEur, l.usableArea);
    const n = pricePerSqm(l.negotiatedPriceEur, l.usableArea);
    if (a === null && n === null) continue;
    g.leads++;
    if (a !== null) g.asking.push(a);
    if (n !== null) g.negotiated.push(n);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map(g => ({ zone: g.zone, leads: g.leads, asking: stat(g.asking), negotiated: stat(g.negotiated) }))
    .sort((a, b) => b.leads - a.leads || (a.zone === NO_ZONE ? 1 : 0) - (b.zone === NO_ZONE ? 1 : 0) || a.zone.localeCompare(b.zone, 'ro'));
}

// ───────────────────────── New-build payment calendar ─────────────────────────

export const TRANCHE_LABEL: Record<TrancheKey, string> = {
  reservation: 'Rezervare', preContract: 'Antecontract', intermediate: 'Tranșă intermediară', handover: 'La predare (restul)',
};

export interface Tranche {
  key: TrancheKey;
  label: string;
  /** Share of the total with VAT */
  pct: number | null;
  /** € with VAT; null without a price */
  amount: number | null;
  date?: string;
  paid: boolean;
}

/** The project's tranches with amounts from newBuildCalc(). Tranches with 0% are left out (handover is always shown). */
export function newBuildTranches(p: NewBuildProject): Tranche[] {
  const c = newBuildCalc(p);
  const pcts: Record<TrancheKey, number | undefined> = {
    reservation: p.reservation, preContract: p.preContract, intermediate: p.intermediate,
    handover: c.beforeHandoverPct === null ? undefined : Math.max(0, 1 - c.beforeHandoverPct),
  };
  const out: Tranche[] = [];
  for (const key of TRANCHE_KEYS) {
    const pct = pcts[key];
    if (key !== 'handover' && !pct && !p.trancheDates?.[key]) continue;
    const amount = key === 'handover' ? c.atHandover : c.total !== null && pct !== undefined ? c.total * pct : null;
    out.push({ key, label: TRANCHE_LABEL[key], pct: pct ?? null, amount, date: p.trancheDates?.[key], paid: !!p.tranchesPaid?.[key] });
  }
  return out;
}

export interface UpcomingTranche extends Tranche { projectId: string; projectName: string; daysLeft: number }

const daysFrom = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Unpaid dated tranches of the projects still in play (not rejected), overdue first, then by date. */
export function upcomingTranches(projects: readonly NewBuildProject[], today: string): UpcomingTranche[] {
  const out: UpcomingTranche[] = [];
  for (const p of projects) {
    if (p.status === 'respins') continue;
    for (const t of newBuildTranches(p)) {
      if (t.paid || !t.date) continue;
      out.push({ ...t, projectId: p.id, projectName: p.name, daysLeft: daysFrom(today, t.date) });
    }
  }
  return out.sort((a, b) => a.date!.localeCompare(b.date!) || a.projectName.localeCompare(b.projectName, 'ro'));
}

// ───────────────────────── E-mail reminders (alerts cron) ─────────────────────────

export interface RealEstateReminder {
  /** De-duplication key: a changed date makes a new reminder */
  key: string;
  kind: 'lead' | 'tranche';
  date: string;
  /** Send from this many days before the date… */
  daysBefore: number;
  /** …until this many days after it (a missed cron run still sends once) */
  graceDays: number;
  label: string;
  /** € (tranches only), shown only when the alert settings include amounts */
  amount: number | null;
}

export const LEAD_REMINDER_GRACE_DAYS = 3;

/** Lead next steps George asked to be e-mailed about, and new-build tranches with a reminder. */
export function realEstateReminders(
  data: Pick<InvestData, 'propertyLeads' | 'newBuilds'>, today: string,
): RealEstateReminder[] {
  const out: RealEstateReminder[] = [];
  for (const l of data.propertyLeads ?? []) {
    if (!l.nextActionRemind || !l.nextActionDate || CLOSED_LEAD_STATUSES.includes(l.status)) continue;
    if (daysFrom(today, l.nextActionDate) < -LEAD_REMINDER_GRACE_DAYS) continue;
    out.push({
      key: `lead|${l.id}|${l.nextActionDate}`, kind: 'lead', date: l.nextActionDate, daysBefore: 0, graceDays: LEAD_REMINDER_GRACE_DAYS,
      label: `${l.title}: ${l.nextAction || 'următorul pas'}`, amount: null,
    });
  }
  for (const p of data.newBuilds?.projects ?? []) {
    if (p.trancheRemindDays === undefined || p.status === 'respins') continue;
    for (const t of newBuildTranches(p)) {
      if (t.paid || !t.date || daysFrom(today, t.date) < 0) continue;
      out.push({
        key: `tranche|${p.id}|${t.key}|${t.date}`, kind: 'tranche', date: t.date, daysBefore: p.trancheRemindDays, graceDays: 0,
        label: `${p.name}: ${t.label}`, amount: t.amount,
      });
    }
  }
  return out;
}
