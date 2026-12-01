import { normalizeQuestion } from "./answers.ts";
import type { FieldOption } from "./fields.ts";
import { norm } from "./match.ts";
import { codeOf, placesIn, readable } from "./places.ts";

export type QuestionClass = "eligibility" | "employer" | "knockout";

interface Patterns extends Record<QuestionClass, RegExp[]> {
  /** "worked at <Name>": see `named`. Read on the text with its capitals, unlike the other three lists. */
  namedEmployer: RegExp[];
}

// --- Label noise -----------------------------------------------------------------------------------------------

/** Label noise at the end of a question: a parenthetical, or "Required" / "Select one" after the question mark. */
const HELPER_WORDS =
  "required|optional|select one|please select|choose one|yes\\s*/\\s*no|yes or no|obligatoire|facultatif|pflichtfeld|obligatorio|opcional|obbligatorio|verplicht|obrigatorio|oui\\s*/\\s*non|ja\\s*/\\s*nein|si\\s*/\\s*no|sim\\s*/\\s*nao";
const TRAILING_PAREN = /\s*\([^()]*\)\s*$/;
const TRAILING_HELPER = new RegExp(`(?<=[?*\\n:])\\s*(?:${HELPER_WORDS})\\s*[*?]?\\s*$`, "i");

function stripLabelNoise(text: string): string {
  let s = text.trim();
  for (;;) {
    const n = s.replace(TRAILING_PAREN, "").replace(TRAILING_HELPER, "").replace(/[\s*]+$/, "");
    if (n === s) return s;
    s = n;
  }
}

// --- Visa, the payment card ------------------------------------------------------------------------------------

const VISA_WORD = /\b(?:visas?|visum|visado)\b/g;
/**
 * Payment phrases around "visa": the only things that turn it into a card. A permit card before it never does
 * ("Green Card/Visa status"), and neither does a work visa's own number or card ("Work visa number").
 */
const PAYMENT_VISA = new RegExp(
  [
    "(?<!\\b(?:green|blue|residen(?:ce|cy|t)|alien|permit|brp|registration|identity|id|blaue|blauwe|grune|groene) )\\b(?:cards?|cartes?|karten?|kaart|carta|cartao|tarjetas?) (?:type )?visa",
    "(?<!\\b(?:work|entry|student|residence|immigration|travel|passport|usa|uk) )\\bvisa (?:card|number)",
    "\\bvisa (?:debit|credit|classic|electron|gold|platinum|karte|kaart|carte bancaire|tarjeta de credito)",
    "\\bvisa (?:or|and) (?:mastercard|master card|maestro|amex|american express)",
    "\\b(?:mastercard|master card|maestro|amex|american express) (?:or |and )?visa",
    "\\b(?:pay|paid|payment|paying) by visa",
    "\\b(?:mastercard|amex)",
  ].map((s) => `${s}\\b`).join("|"),
);

// --- Employer rules shared by all languages --------------------------------------------------------------------

/**
 * "Have you previously applied?": an employer question with no employer in it. The whole label must be `lead` words
 * (auxiliaries and adverbs), the verb, `trail` words and perhaps "for a position"; anything else ("applied statistics
 * with R") is another question. A verb with no lead or trail word ("Worked", "Applied position") is a column heading.
 */
function objectless(p: { lead: string; verb: string; trail: string; object: string }): RegExp {
  const object = `(?: (?:${p.object}))?`;
  return new RegExp(`^(?!(?:${p.verb})${object}$)(?:(?:${p.lead}) )*(?:${p.verb})(?: (?:${p.trail}))*${object}$`);
}

/**
 * "worked at <Name>". `before` ends where the name starts; `after` holds what must follow it (German and Dutch put
 * the verb last). Whether the word found is a name is decided on its capitals, in `namesEmployer`.
 */
function named(before: string, after = ""): RegExp {
  return new RegExp(`(?<!\\w)(?<verb>${before})[[<{"'“]?(?<name>\\S+)${after}`, "gi");
}

/** Capitalised ("J.P.", "M&T", "L'Oréal", "eBay"), or digits and letters ("3i", "3M") that are not an amount ("10h"). */
const NAME_START = /^(?:[A-Z][\w.&'’]|[a-z][A-Z]|\d+(?!(?:h|hrs?|hours?|k|m|d|w|y|yrs?|years?|days?|weeks?|months?|st|nd|rd|th)\b)[A-Za-z])/;
/** Words that may be capitalised in a heading or an all-capitals label without naming an employer. */
const NOT_A_NAME =
  /^(?:and|or|any|an|another|others?|more|less|least|over|your|their|each|every|employer|current|previous|former|last|full|part|permanent|temporary|nights?|weekends?|clients?|customers?|dates?|years?|months?|how|what|which|whom?)\b/i;
/** In a heading or an all-capitals label only a question to the candidate tells "WORKED FOR MIZUHO" from a heading. */
const ASKS = /\b(?:(?:have|had|were|did|do|are) you|previously|ever|avez.vous|haben sie|waren sie|heeft u|bent u|alguna vez)\b/i;

function namesEmployer(text: string, patterns: RegExp[]): boolean {
  const plain = text.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  for (const re of patterns) {
    for (const m of plain.matchAll(re)) {
      const { verb, name } = m.groups as { verb: string; name: string };
      if (!NAME_START.test(name) || NOT_A_NAME.test(name)) continue;
      const lowerCaseVerb = !/[A-Z]/.test(verb.slice(1));
      if (lowerCaseVerb || ASKS.test(plain)) return true;
    }
  }
  return false;
}

// --- Patterns --------------------------------------------------------------------------------------------------

/**
 * One table per language. Patterns run on `norm(text)`: lower case, no accents, words separated by single
 * spaces. Any class is a knockout question: only exact and synonym matches may answer it.
 * Eligibility wordings fail towards matching; employer wordings need an employer object (here, us, the company, "at X"),
 * since "worked with Python" is not about a previous job.
 */
export const PATTERNS: Record<string, Patterns> = {
  en: {
    eligibility: [
      /\bauthori[sz]ed\b(?: \w+){0,3} to work\b/,
      // Working hours and arrangements are not eligibility, unless a place follows ("to work remotely in the US").
      /\b(?:eligible|allowed|permitted|entitled|legally (?:able|free))\b(?: \w+){0,3} to work\b(?! (?:(?:on|at|in|during|over|the|your|night|rotating|public|bank) )*(?:weekends?|shifts?|nights?|evenings?|holidays?|overtime|(?:flexible|extra|long|longer|additional|unsocial) hours|flexibly|remotely|hybrid|from home|on call|alone|unsupervised|under pressure|with (?:children|vulnerable))\b(?! (?:in|within|from(?! home))\b))/,
      /\b(?:authori[sz]ed|eligible|entitled|permitted|allowed) for employment\b(?! (?:tax|insurance|benefits?|agenc))/,
      /\blegally\b(?: \w+){0,2} work\b/,
      /\bright to (?:\w+ ){0,3}work\b/,
      /\bauthori[sz]ation to work\b/,
      /\bwork rights?\b/,
      /\bpermission to work\b/,
      /\bwork (?:permit|authori[sz]ation|visa)\b/,
      /\bresiden(?:ce|cy|t) permit\b/,
      /\bvisas?\b/,
      /\bsponsorship\b/,
      /\bsponsor (?:you|your|me)\b/,
      /\bsponsoring (?:is |will be )?(?:required|needed)\b/,
      // A project or event sponsor is a person, not a visa.
      /\b(?:require|requires|requiring|need|needs)\b(?: (?!(?:project|executive|business|programme|program|event|events)\b)\w+){0,6} sponsor(?:ing|ship)?\b/,
      /\bimmigration\b/,
    ],
    employer: [
      /\b(?:worked|employed|applied|interviewed)\b(?: \w+){0,3} (?:here|for us|by us|with us|at us)\b/,
      /\b(?:worked|employed|applied|interviewed) (?:at|for|to|by|with) (?:the|this|our|that) (?:company|firm|bank|organi[sz]ation|group|institution|employer|business)\b/,
      // Template labels: "worked for (Company name)". "worked for bank clients" is not one, hence "name".
      /\b(?:worked|employed|applied|interviewed) (?:at|for|to|by|with) (?:company|employer|firm|bank) name\b/,
      // Not "worked with subsidiaries", which is about the work.
      /\b(?:worked|employed)(?: directly| indirectly)? (?:for|at|by) (?:\w+ ){0,4}(?:affiliates?|subsidiar(?:y|ies)|parent company|group compan(?:y|ies))\b/,
      /\bemployed with\b/,
      objectless({
        lead: "(?:have|had|were|did) you|ever|previously|already|formerly|been",
        verb: "worked|employed|applied|a candidate|interviewed",
        trail: "ever|previously|already|before|formerly|in the past|here|again",
        object: "(?:for|to) (?:an? |the |this |any )?(?:position|role|job|post|vacancy|opening)(?: (?:here|before|previously))*",
      }),
      /\b(?:relatives?|family members?|relations)\b(?: \w+){0,6} (?:at|with|working|employed|works|employee|employees|for|in the (?:company|bank|firm|organi[sz]ation|group))\b/,
      /\brelated to\b(?: \w+){0,4} (?:at|working|employed|works|employee|employees)\b/,
      /\b(?:are|were) you (?:an? )?(?:(?:current|former|previous)(?: or (?:current|former|previous))? )employee\b/,
      /\bhave you (?:ever )?been (?:an? )?employee\b/,
      // Anchored: "Current employee count" is not about the candidate.
      /^(?:an? )?(?:(?:current|former|previous|past)(?: or (?:current|former|previous|past))? )employee(?: of .*)?$/,
    ],
    namedEmployer: [
      named("(?:worked|employed|interviewed) (?:at|for|by) (?:(?:the|this|our) )?"),
      named("(?:employed|interviewed) with (?:(?:the|this|our) )?"),
      named("(?:worked|employed) in any (?:capacity|role|position) (?:at|for|by|with) (?:(?:the|this|our) )?"),
      named("applied (?:at|to) (?:(?:the|this|our) )?"),
      named("applied for(?: \\w+){1,4} (?:at|with) (?:(?:the|this|our) )?"),
      named("(?:worked|employed) as (?:[\\w/-]+,? ){1,6}?(?:at|for) (?:(?:the|this|our) )?"),
      named("submitted an application (?:at|to|with) (?:(?:the|this|our) )?"),
      named("(?:you|been) (?:an? )?(?:(?:current|former|previous)(?: or (?:current|former|previous))? )?", "(?: \\S+){0,2} employee\\b"),
      // "employed by, or provided services to, UBS"
      named("(?:worked|employed) (?:at|for|by),? or (?:\\w+ ){1,4}?(?:to|by|for|with),? (?:(?:the|this|our) )?"),
      named("(?:do|did) you (?:(?:ever|previously|currently) )*(?:work|apply|interview) (?:at|for|to|with) (?:(?:the|this|our) )?"),
    ],
    knockout: [
      /\bcriminal (?:record|conviction|offen[cs]e|history|charges?|proceedings)\b/,
      /\b(?:convicted|convictions?)\b(?! rate)/,
      /\bfelony\b/,
      /\bcharged with\b/,
      /\bregulatory (?:(?:or|and) \w+ )?(?:sanctions?|actions?|investigations?|proceedings)\b/,
      /\bsanctioned by\b/,
      /\bdisciplinary action\b.*\bregulat/,
    ],
  },
  fr: {
    eligibility: [
      /\bautoris\w* a travailler\b/,
      /\bdroit (?:de|a) travailler\b/,
      /\bpermis de travail\b/,
      /\bautorisation de travail\b/,
      /\btravailler legalement\b|\blegalement travailler\b/,
      /\b(?:titre|carte|permis) de sejour\b/,
      /\bparrainage\b/,
      /\bbesoin d\w* (?:un )?sponsoring\b/,
      /\bvisas?\b/,
    ],
    employer: [
      /\b(?:travaille|postule|employe)\b(?: \w+){0,3} (?:chez|ici|pour nous|pour notre|au sein|a notre|dans notre)\b/,
      /\bmembres? de (?:votre )?famille\b(?: \w+){0,6} (?:chez|travaill|employ|au sein|dans notre)/,
      /\b(?:apparente|proches?|parente?s?)\b(?: \w+){0,6} (?:chez|travaill|employ|collaborat|salarie|au sein)/,
      objectless({
        lead: "avez vous|aviez vous|as tu|deja|precedemment|auparavant|anciennement|ete",
        verb: "travaille|employee?|salariee?|postule|candidate?",
        trail: "deja|precedemment|auparavant|ici|avant|par le passe",
        object: "(?:a|pour|sur) (?:un|le|ce|cet) (?:poste|emploi|role)",
      }),
      /^(?:etes vous )?(?:une? )?(?:ancien(?:ne)?|ex) (?:employee?|salariee?|collaborat\w+)(?: (?:de|du|d) .*)?$/,
    ],
    // Not "travaillé à", which is as often a town.
    namedEmployer: [named("(?:travaille (?:pour|chez)|employee? (?:par|chez)|postule chez) (?:l[ae]s? |l['’])?")],
    knockout: [/\bcasier judiciaire\b/, /\bcondamn/, /\bsanctions? reglementaires?\b/, /\bsanctions?\b.*\b(?:regulateur|autorite)\b/],
  },
  de: {
    eligibility: [
      /\barbeitserlaubnis\b/,
      /\barbeitsgenehmigung\b/,
      /\barbeitsberechtigung\b/,
      /\baufenthalts(?:titel|erlaubnis|genehmigung)\b/,
      /\bberechtigt\b.*\barbeiten\b/,
      // Working hours alone are not eligibility; with a place they are.
      /\bdurfen sie\b(?! (?:am wochenende|an (?:wochenenden|feiertagen)|nachts|in der nacht|im schichtdienst|im homeoffice) arbeiten\b).*\barbeiten\b/,
      // "zu": not "Recht auf flexibles Arbeiten".
      /\brecht\b(?: \w+){0,4} zu arbeiten\b/,
      // Alone, "Sponsoring" is the sponsoring of events.
      /\bsponsoring\b.*\b(?:benotig\w*|brauch\w*|bedurf\w*|erfordern|erforderlich|notig)\b/,
      /\b(?:benotigen|brauchen|bedurfen|erfordern)\b.*\bsponsoring\b/,
      /visum\b/,
    ],
    employer: [
      /\b(?:bei|fur) uns\b(?: \w+){0,3} (?:gearbeitet|beschaftigt|beworben)\b/,
      /\b(?:gearbeitet|beschaftigt|beworben)\b(?: \w+){0,2} (?:bei uns|hier|fur uns)\b/,
      /\b(?:hier|bei diesem unternehmen|in unserem unternehmen)\b(?: \w+){0,3} (?:gearbeitet|beworben)\b/,
      /\b(?:verwandte|familienmitglieder?|angehorige)\b(?: \w+){0,6} (?:bei uns|unternehmen|firma|bank|konzern|beschaftigt|arbeiten|arbeitet|tatig)\b/,
      objectless({
        lead: "haben sie|hatten sie|waren sie|sind sie|sich|bereits|schon einmal|schon|zuvor|fruher|jemals|bisher",
        verb: "gearbeitet|beschaftigt|angestellt|beworben",
        trail: "gewesen|bereits|schon einmal|schon|zuvor|fruher|hier|bisher",
        object: "(?:auf|fur|um) (?:eine|die|diese) (?:stelle|position)",
      }),
      /\bverwandt mit\b/,
      /^(?:sind sie )?(?:ein )?(?:ehemalige|fruhere)[rn]? (?:mitarbeiter|mitarbeiterin|angestellter?)(?: (?:von|bei|der|des) .*)?$/,
    ],
    namedEmployer: [named("(?:bei|fur) (?:de[rmn] |die |das )?", "(?: \\S+){0,4} (?:gearbeitet|beschaftigt|angestellt|beworben|tatig)\\b")],
    knockout: [/\bvorbestraft/, /\bvorstrafe/, /\bstrafregister\b/, /\bfuhrungszeugnis\b/, /\bverurteilt\b/, /\baufsichtsrechtlich/],
  },
  es: {
    eligibility: [
      /\bautorizad[oa]s? (?:para|a) trabajar\b/,
      /\bautorizacion (?:para|de) trabajar\b/,
      /\bderecho a trabajar\b/,
      /\bpermiso de (?:trabajo|residencia)\b/,
      /\bautorizacion de residencia\b/,
      /\bpatrocinio\b/,
      /\bvisado\b/,
      /\bvisas?\b/,
    ],
    employer: [
      /\b(?:trabajado|solicitado|empleado)\b(?: \w+){0,4} (?:aqui|con nosotros|en nuestra|en esta empresa|en la empresa|para nosotros|para esta empresa)\b/,
      /\b(?:familiar(?:es)?|parientes?)\b(?: \w+){0,6} (?:empresa|banco|compania|organizacion|trabaj|emplead|aqui|con nosotros)/,
      objectless({
        lead: "ha|has|se|ya|antes|previamente|anteriormente|alguna vez|sido",
        verb: "trabajado|solicitado|postulado|aplicado|emplead[oa]|contratad[oa]",
        trail: "antes|anteriormente|previamente|ya|alguna vez|aqui",
        object: "(?:a|para|en) (?:un|el|este|esta|una) (?:puesto|cargo|empleo|vacante|trabajo)",
      }),
      /^(?:es usted )?(?:una? )?(?:antigu[oa]|ex) emplead[oa](?: (?:de|del) .*)?$/,
    ],
    // Not "trabajado en", which is as often a country.
    namedEmployer: [named("trabajado(?: \\w+)? para (?:el |la )?")],
    knockout: [/\bantecedentes penales\b/, /\bcondenad[oa]\b/, /\bsancionad[oa]\b(?: \w+){0,3} (?:por|regulador|autoridad)\b/, /\bsancion\b.*\b(?:regulador|reglamentaria|supervisor)\b/],
  },
  it: {
    eligibility: [
      /\bautorizzat[oa] a lavorare\b/,
      /\bdiritto (?:di|a|al) lavorare\b/,
      /\bpermesso di (?:lavoro|soggiorno)\b/,
      /\bsponsorizzazione\b/,
      // "visto" is also "seen" ("Ha visto il nostro annuncio?"): it needs an article, a purpose or a need.
      /\bvisto (?:di|per|d) (?:lavoro|ingresso|soggiorno)\b/,
      /\b(?:un|il|suo|del) visto\b/,
      /\b(?:bisogno di|necessita di|possesso di|richiede|richiesto) (?:un |il )?visto\b/,
    ],
    employer: [
      /\b(?:lavorato|candidato|candidata)\b(?: \w+){0,4} (?:qui|con noi|presso di noi|presso la nostra|in azienda|per noi|nella nostra|presso questa)\b/,
      /\b(?:lavorato|candidato|candidata) presso (?!(?:un|una|uno|altre|diverse|piu)\b)\w+/,
      /\b(?:parenti|familiari)\b(?: \w+){0,6} (?:azienda|societa|banca|gruppo|lavor|dipendent|qui|con noi)/,
      objectless({
        lead: "ha|hai|e|si e|ti sei|gia|precedentemente|in precedenza|mai|prima|stat[oa]",
        verb: "lavorato|candidat[oa]|impiegat[oa]|dipendente|presentato domanda",
        trail: "gia|prima|in precedenza|mai|qui",
        object: "(?:per|a) (?:un|il|questo|questa|una) (?:posto|ruolo|posizione|lavoro)",
      }),
      /^(?:e )?(?:un )?ex dipendente(?: (?:di|del|della) .*)?$/,
    ],
    namedEmployer: [named("(?:lavorato per|dipendente di) (?:la |il |l['’])?")],
    knockout: [/\bcasellario giudiziale\b/, /\bprecedenti penali\b/, /\bcondannat[oa]\b/, /\bcondann[ae] penal[ei]\b/, /\bsanzion\w*\b.*\b(?:regolamentar|autorita)/],
  },
  nl: {
    eligibility: [
      /\b(?:werk|verblijfs|tewerkstellings)vergunning\b/,
      /\btoestemming om te werken\b/,
      /\bgerechtigd\b.*\bwerken\b/,
      // Working hours alone are not eligibility; with a place they are.
      /\bmag u\b(?! (?:in het weekend|in de avond|s nachts|op feestdagen|thuis) werken\b).*\bwerken\b/,
      // Alone, "sponsoring" is the sponsoring of events.
      /\b(?:nodig|vereist)\b.*\bsponsoring\b/,
      /\bsponsoring\b.*\b(?:nodig|vereist)\b/,
      /visum\b/,
    ],
    employer: [
      /\b(?:bij|voor) ons\b(?: \w+){0,3} (?:gewerkt|gesolliciteerd)\b/,
      /\b(?:gewerkt|gesolliciteerd)\b(?: \w+){0,2} (?:bij ons|hier|voor ons|bij dit bedrijf)\b/,
      /\b(?:familieleden|verwanten|familie)\b(?: \w+){0,6} (?:bedrijf|bank|bij ons|werkzaam|werken|werkt|organisatie)\b/,
      objectless({
        lead: "heeft u|bent u|had u|was u|waren u|ooit|eerder|al eens|al|reeds|voorheen",
        verb: "gewerkt|gesolliciteerd|in dienst geweest|werkzaam geweest",
        trail: "eerder|al|eens|ooit|reeds|voorheen|hier",
        object: "(?:voor|op) (?:een|de|deze) (?:functie|vacature|baan|positie)",
      }),
      /^(?:bent u )?(?:een )?(?:oud|ex|voormalig) (?:medewerker|werknemer)(?: van .*)?$/,
    ],
    namedEmployer: [named("(?:bij|voor) (?:de |het )?", "(?: \\S+){0,4} (?:gewerkt|gesolliciteerd|in dienst|werkzaam)\\b"), named("in dienst (?:geweest )?bij (?:de |het )?")],
    knockout: [/\bstrafblad\b/, /\bstrafrechtelijk/, /\bveroordeeld\b/, /\btoezichthouder\b/],
  },
  pt: {
    eligibility: [
      /\bautorizacao (?:de|para) trabalh/,
      /\bautorizacao de residencia\b/,
      /\bautorizad[oa] a trabalhar\b/,
      /\bdireito (?:de|a) trabalhar\b/,
      /\blicenca de trabalho\b/,
      /\bpatrocinio\b/,
      // "visto" is also "seen": it needs an article, a purpose or a need.
      /\bvisto (?:de|para) trabalho\b/,
      /\bum visto\b/,
      /\b(?:precisa|necessita|requer|possui) (?:de )?(?:um )?visto\b/,
    ],
    employer: [
      /\b(?:trabalhou|trabalhado|candidatou|candidatado)\b(?: \w+){0,4} (?:aqui|conosco|connosco|na empresa|nesta empresa|na nossa|para nos)\b/,
      /\b(?:parentes|familiares)\b(?: \w+){0,6} (?:empresa|banco|companhia|organizacao|trabalh|funcionari|aqui|connosco|conosco)/,
      objectless({
        lead: "alguma vez|ja|anteriormente|antes|foi|esteve|se",
        verb: "trabalhou|trabalhado|candidatou|candidatou se|candidatado|empregad[oa]|funcionari[oa]|contratad[oa]",
        trail: "antes|anteriormente|ja|alguma vez|aqui",
        object: "(?:para|a|em) (?:um|uma|o|esta|este) (?:cargo|vaga|posicao|emprego)",
      }),
      /\bfoi funcionari[oa] (?:do|da|deste|desta|no|na)\b/,
      /^(?:e )?(?:uma? )?(?:antig[oa]|ex) funcionari[oa](?: (?:de|do|da) .*)?$/,
    ],
    // Not "trabalhou no/em", which is as often a country.
    namedEmployer: [named("trabalh(?:ou|ado)(?: \\w+)? para (?:o |a )?")],
    knockout: [/\bantecedentes criminais\b/, /\bregisto criminal\b/, /\bcondenad[oa]\b/, /\bsancao\b.*\b(?:regulament|regulador)/],
  },
};

// --- Classification --------------------------------------------------------------------------------------------

/** Eligibility first: "Have you ever applied for work authorization?" is about the permit. */
const CLASS_ORDER: QuestionClass[] = ["eligibility", "employer", "knockout"];

function classify(text: string): QuestionClass | null {
  // In mixed case a capital "US" is the country; the pronoun is lower case. After `norm` they look alike.
  const mixed = /\p{Ll}/u.test(text);
  let t = norm(mixed ? text.replace(/(?<![\p{L}\p{N}])U\.?S\.?A?(?![\p{L}\p{N}])/gu, "usa") : text);
  if (!t) return null;
  if (PAYMENT_VISA.test(t)) t = t.replace(VISA_WORD, " ");
  for (const cls of CLASS_ORDER) {
    for (const lang of Object.values(PATTERNS)) {
      if (lang[cls].some((re) => re.test(t))) return cls;
      if (cls === "employer" && namesEmployer(text, lang.namedEmployer)) return cls;
    }
  }
  return null;
}

/** A profile field, and a parenthetical on how to write its value: "Full name (as shown on your visa)". */
const PROFILE_FIELD =
  /\b(?:(?:sur|last|first|full|vor|nach)?name|date|birth|address|(?:pre)?nom|adresse|geburtsdatum|nombre|apellidos?|fecha|direccion|nome|cognome|indirizzo|naam|voornaam|achternaam|datum|adres|apelido|sobrenome|data|endereco)\b/;
const VALUE_HINT = /\((?:(?:exactly|written|spelled) )?(?:as|e\.?\s?g\b|comme|tel(?:le)?s? que|wie|z\.\s?B|como|tal como|come|zoals)(?![\p{L}])[^()]*\)/giu;

/**
 * The knockout class a question belongs to, or null. Any non-null result is a knockout question.
 * The label is read without its trailing parenthetical or helper first, so the anchored patterns hold; a class stated
 * only there ("Work status (visa, work permit)") still counts, unless it says how to write a profile field's value.
 */
export function questionClass(raw: string): QuestionClass | null {
  const text = readable(raw);
  const label = stripLabelNoise(text);
  return classify(label) ?? classify(PROFILE_FIELD.test(norm(label)) ? text.replace(VALUE_HINT, " ") : text);
}

// --- Profile fields that mention a permit ------------------------------------------------------------------------

const WORDS = (list: string) => new Set(list.split(" "));
const OWN = "your|my|full|complete|legal|official|first|given|middle|last|family|preferred|home|street|postal|mailing|personal|mobile|cell|current|nombre|vollstandiger?|e";
const PROFILE_NOUN =
  "name|names|surname|forename|e?mail|phone|mobile|telephone|tel|address|linkedin|github|website|portfolio|url|date of birth|birth date|nom|prenom|adresse|courriel|vorname|nachname|telefon|telefonnummer|handynummer|nombre|apellidos?|correo|telefono|direccion|nome|cognome|indirizzo|naam|voornaam|achternaam|telefoonnummer|adres|apelido|sobrenome|endereco|telefone";
const PROFILE_HEAD = new RegExp(`^(?:(?:${OWN}) )*(?:${PROFILE_NOUN})(?: (?:address|number|code|line|profile|link|adresse|nummer|electronico|completo|complet|\\d))*$`);
/** A town is the candidate's only when it is to be copied ("as shown on"): "City on your work permit" may be where it was issued. */
const TOWN_HEAD = new RegExp(`^(?:(?:${OWN}) )*(?:city|town|zip|postcode|zip code|postal code|ville|ciudad|citta)$`);
const AS = WORDS("as exactly comme tel wie como come zoals");

// What may follow it: "(must match your visa)", "used for your visa application". Every word has to be in these lists, so
// nobody else ("for your immigration lawyer") and no clause ("for which you have a permit") can slip in.
const LEADS = WORDS(
  "as exactly it appears is shown written spelled spelt printed stated given listed used in on per must should match matches matching linked registered associated with to same comme tel telle que sur figurant wie auf im como tal en come su zoals op no",
);
const FOR = WORDS("for pour fur para per voor");
const FILLER = WORDS("your the a an my official valid current and or votre le la les un une de du d ihren ihrem ihre den dem der el una il uw het o seu di");
const PERMIT = WORDS(
  "visa visas visum visado visto passport passeport reisepass pasaporte passaporto paspoort passaporte permit permis permiso permesso work travail trabajo lavoro residence residency residencia soggiorno sejour titre card carte immigration student entry document documents government id authorization authorisation arbeitserlaubnis aufenthaltstitel verblijfsvergunning",
);
const PURPOSE = WORDS(
  "application applications purpose purposes correspondence communication communications process processing paperwork form forms demande antrag visumsantrag visumantrag solicitud domanda richiesta aanvraag visumaanvraag pedido",
);

/** True for a label that asks for the candidate's own name, email, phone, address or link and only mentions a permit. */
function asksProfileField(label: string): boolean {
  if (label.includes("?")) return false;
  const words = norm(readable(label)).split(" ");
  for (let i = 1; i < words.length; i++) {
    const rest = words.slice(i);
    const head = words.slice(0, i).join(" ");
    if (!(LEADS.has(rest[0]) || FOR.has(rest[0])) || !(PROFILE_HEAD.test(head) || (AS.has(rest[0]) && TOWN_HEAD.test(head)))) continue;
    const known = (w: string) => LEADS.has(w) || FOR.has(w) || FILLER.has(w) || PERMIT.has(w) || PURPOSE.has(w);
    // After "for", only a purpose: "Phone number for your work permit" may be somebody else's.
    if (rest.every(known) && rest.some((w) => PERMIT.has(w) || PURPOSE.has(w)) && (AS.has(rest[0]) || !rest.some((w) => FOR.has(w)) || rest.some((w) => PURPOSE.has(w)))) return true;
  }
  return false;
}

/** What a field asks: its label, or placeholder; a tick box whose own label has no class asks its group's question. */
export function fieldQuestion(f: { label: string; placeholder?: string; kind?: string; group?: string }): string {
  const own = f.label || f.placeholder || "";
  return f.kind === "checkbox" && f.group && !questionClass(own) && questionClass(f.group) ? f.group : own;
}

/** The class of the question a field asks; null for a profile field that only mentions a permit. */
export function fieldClass(f: { label: string; placeholder?: string; kind?: string; group?: string }): QuestionClass | null {
  const question = fieldQuestion(f);
  const cls = questionClass(question);
  return cls && asksProfileField(question) ? null : cls;
}

export { eligibilityKind, negation, sameEligibilityQuestion, type EligibilityKind } from "./eligibilityKind.ts";

function postings(node: unknown, out: Record<string, unknown>[]): void {
  if (Array.isArray(node)) return node.forEach((n) => postings(n, out));
  if (!node || typeof node !== "object") return;
  const o = node as Record<string, unknown>;
  const type = o["@type"];
  if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) out.push(o);
  if (o["@graph"]) postings(o["@graph"], out);
}

/** Collect the countries of a jobLocation; `bad.v` is set when a location has no country that can be read. */
function countriesOf(loc: unknown, out: Set<string>, bad: { v: boolean }): void {
  if (Array.isArray(loc)) {
    if (!loc.length) bad.v = true;
    return loc.forEach((l) => countriesOf(l, out, bad));
  }
  if (!loc || typeof loc !== "object") {
    bad.v = true;
    return;
  }
  const address = (loc as Record<string, unknown>).address;
  const list = Array.isArray(address) ? address : [address];
  for (const a of list) {
    const c = a && typeof a === "object" ? (a as Record<string, unknown>).addressCountry : undefined;
    const raw = typeof c === "string" ? c : c && typeof c === "object" ? (c as Record<string, unknown>).name : null;
    const code = typeof raw === "string" ? codeOf(raw) : null;
    if (code) out.add(code);
    else bad.v = true;
  }
}

/** The one country of the page's JobPosting (JSON-LD), or null when absent, invalid, unreadable or more than one. */
export function jobPlace(doc: Document): string | null {
  const found: Record<string, unknown>[] = [];
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      postings(JSON.parse(s.textContent ?? ""), found);
    } catch {
      /* invalid JSON-LD is ignored */
    }
  }
  const codes = new Set<string>();
  const bad = { v: false };
  for (const p of found) countriesOf(p.jobLocation, codes, bad);
  return codes.size === 1 && !bad.v ? [...codes][0] : null;
}

/** Places a question is about: its label, else its section, else its options if they name exactly one, else the job's. */
export function questionPlaces(f: { label: string; section?: string; options?: FieldOption[] }, job?: string | null): string[] {
  const fromLabel = placesIn(f.label);
  if (fromLabel.length) return fromLabel;
  const fromSection = f.section ? placesIn(f.section) : [];
  if (fromSection.length) return fromSection;
  if (f.options?.length) {
    const fromOptions = new Set<string>();
    for (const o of f.options) {
      for (const p of placesIn(o.label)) fromOptions.add(p);
      if (fromOptions.size > 1) break;
    }
    if (fromOptions.size === 1) return [...fromOptions];
  }
  return job ? [job] : [];
}

export type Use = "fill" | "check" | "blank";

/**
 * Whether a stored answer may fill an eligibility question about `places`. "check": it fills and is listed under "Check
 * these"; no eligibility answer is ever filled without that ("fill" is never returned).
 */
export function eligibilityUse(stored: { source: "saved" | "learned"; question: string }, places: string[]): Use {
  const own = placesIn(stored.question);
  if (!own.length) return stored.source === "saved" ? "check" : "blank";
  return places.length > 0 && own.join("+") === [...places].sort().join("+") ? "check" : "blank";
}

/** Memory key: the normalized question, plus the places an eligibility question names. */
export function answerKey(question: string): string {
  const key = normalizeQuestion(question);
  if (questionClass(question) !== "eligibility") return key;
  const places = placesIn(question);
  return places.length ? `${key} @${places.join("+")}` : key;
}
