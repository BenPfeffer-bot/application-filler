/**
 * What an eligibility question, option or stored answer claims: its kind (may they work there, or do they need a sponsor)
 * and its side (is it negated). A kind is given to known shapes only, matched as a whole: one unexpected word ("subject
 * to", "only", "applied for") may ask something else or the reverse. Anything else is answered by the same question alone.
 */
import { answerKey, questionClass } from "./eligibility.ts";
import { norm, splitYesNo, unreadable } from "./match.ts";
import { COMPANY_NAME, EXAMPLES, isHarmless, isHeading, NUMBERING } from "./eligibilityNotes.ts";
import { held, marked, narrowing, pairsWhole, rowFits } from "./eligibilityQualifiers.ts";
import { noteProves, samePlaces, statusOf } from "./eligibilityStatus.ts";
import { maskNames, placesIn, readable, tooLong, VISA_CODE, VISA_PLACES } from "./places.ts";

/**
 * "authorization": may the candidate work there. "sponsorship": do they need a visa or a sponsor. Their answers are
 * opposites, so one never answers the other. "both": able to work there without a sponsor.
 */
export type EligibilityKind = "authorization" | "sponsorship" | "both";
export type Side = "yes" | "no";

// --- English shapes -----------------------------------------------------------------------------------------------
// Read on `words` text: lower case, single spaces, places as "plc", other names as "org", "not" taken out.

// A repetition must read a run of words one way only, or a label that fails at its end takes exponential time. So a list
// inside a tail that repeats needs its "and"/"or": the tail itself takes the items that have none.

const group = (...alternatives: string[]) => `(?:${alternatives.join("|")})`;
const ADV = "(?:legally|lawfully|currently|presently|already|now|fully|otherwise)";
const ADJ = "(?:valid|legal|current|necessary|required|needed|appropriate|proper|full|unrestricted)";
const LATER = "today|at this time|at any time|at present|later|in (?:the )?(?:near |foreseeable )?future";
const TIME = `(?:now|currently|presently|${LATER})`;
const TIMES = `${TIME}(?: (?:or|and|and or) ${TIME})*`;
const COMPANY = "(?:us|(?:any|an|our|the|this|your|a) (?:(?:future|prospective|current|new) )?(?:employer|company|bank|firm|organi[sz]ation|business|group)|any employer|org)";
const PLACE = "(?:(?:in|within|for|into|inside) )?(?:(?:the|any of the|all of the|all|any) )?plc(?: (?:and or|and|or)(?: in)?(?: the)? plc)*";
const JOB = "(?:this|the) (?:job|role|position|vacancy)";
const YOU_APPLY = "you (?:(?:are|re) applying|apply|(?:(?:have|ve) )?applied)";
const APPLIED_JOB = `${JOB}(?: (?:(?:(?:that|which) )?${YOU_APPLY} (?:for|to)|(?:for|to) which ${YOU_APPLY}))?`;
/** The country of the role and no other: not "your country", "that country", "where you are based", nor several. */
const COUNTRY = `(?:in|within|for) ${group(
  "this (?:country|location|jurisdiction|state|region)",
  `the (?:country|location|jurisdiction|state|region)(?: (?:and|or) (?:country|location|state))? ${group(
    `(?:of|for) ${APPLIED_JOB}`,
    `(?:where|in which) ${APPLIED_JOB} (?:is|will be)(?: to be)?(?: (?:based|located|posted|advertised))?(?: in)?`,
    `for which ${JOB} is (?:posted|advertised)`,
    `(?:that |which )?${APPLIED_JOB} (?:is|will be) (?:(?:based|located)(?: in)?|in|for)`,
    `(?:for|to) which ${YOU_APPLY}(?: for employment)?`,
    `(?:(?:that|which) )?${YOU_APPLY} (?:for|to)(?: (?:employment|${JOB}) in)?`,
    "(?:that |which )?you (?:are|re) applying in",
    "(?:where|in which) you (?:(?:are|re) applying|apply)(?: for employment)?",
  )}`,
)}`;
const JOBS = "(?:position|role|job|capacity|vacancy|opportunity|roles|jobs|positions)";
const ROLE = `(?:in|for|on) (?:this|the|a|that|our|plc) ${JOBS}`;
const BASIS = "(?:(?:on an? )?(?:full time|part time)(?: or (?:full|part) time)?(?: basis)?|on an unrestricted basis)";

const SPONSORSHIP = "(?:(?:visa|employer|company|immigration|employment|work|permit|based|legal|plc) )*sponsor(?:ship|ing)?";
const DOCUMENT = "(?:(?:(?:valid|new|work|working|employment|entry|residence|residency|immigrant|nonimmigrant|plc) )*(?:visas?|permits?)|(?:work|employment) authori[sz]ation|green card)";
const DET = "(?:(?:any (?:form|type|kind) of|any|an|a|our|the|your|some) )?";

const WITHOUT = `without (?:(?:the |any )?(?:need|requirement) (?:for|of) )?(?:(?:requiring|needing) )?${DET}(?:${SPONSORSHIP}|${DOCUMENT})(?: ${TIMES})*(?: (?:from|by) ${COMPANY})?`;
const ABLE_TAIL = `(?: ${group(`(?:for|with|at) ${COMPANY}`, PLACE, COUNTRY, ROLE, BASIS, WITHOUT, "here")})*`;
const ABLE = "(?:authori[sz]ed|eligible|entitled|permitted|allowed|able|free)";
const TO_WORK = `(?:to (?:${ADV} )*(?:work|be employed|accept employment|live and work|work and live)|for employment)`;
const RIGHT = `(?:rights? to (?:${ADV} )*(?:work|live and work)|(?:work|employment) authori[sz]ation|authori[sz]ation to work|permission to work|work permission|permit to work|work(?:ing)? permit|work(?:ing)? rights)`;
const RIGHTS = `(?:(?:${ADJ}|${ADV}|plc) )*${RIGHT}(?: (?:or|and) (?:(?:an|a|the) )?(?:(?:${ADJ}|plc) )*${RIGHT})*`;

const ASK = "(?:please )?(?:confirm|indicate|state|specify|advise)(?: (?:that|whether|if))? ";
/** "In which countries ...", "Country where ...": answered by places. */
const WHERE = "(?:(?:in )?(?:which|what) (?:of (?:these|the following) )?(?:countries|country|locations?|places?) |where |(?:countries|country) (?:where|in which) )";

const AUTHORIZATION = [
  `(?:(?:are you|you are|i am|i m|you) )?(?:${ADV} )*${ABLE} ${TO_WORK}${ABLE_TAIL}`,
  `(?:are you|you are|i am|i m) (?:${ADV} )*${ABLE}`,
  `(?:(?:do you|have you|do i|i do|i|you) )?(?:${ADV} )*(?:have|hold|possess|got)(?: got)? (?:(?:an|a|any|the|your) )?${RIGHTS}${ABLE_TAIL}`,
  `(?:can|could) (?:you|i) (?:${ADV} )*work${ABLE_TAIL}`,
  `(?:i|you)(?: can)? (?:${ADV} )*(?:legally|lawfully) work${ABLE_TAIL}`,
];
/** A thing named without claiming it. */
const RIGHT_LABEL = `${RIGHTS}${ABLE_TAIL}`;

/** "visa sponsorship" is one thing, not a visa and a sponsorship. */
const THING = `(?:${SPONSORSHIP}|(?!${SPONSORSHIP}\\b)${DOCUMENT})`;
const WANTED = `${DET}${THING}(?:(?: (?:or|and or|and))? ${DET}(?:${THING}|assistance|support))*`;
const SPONSOR_US = `(?:${COMPANY}) to (?:sponsor|commence|start|initiate|file|support|provide)(?: (?:you|your|an|a|the|for|or))*(?: (?:visa|work|immigration|employment|sponsorship|permit|case|petition|application|status|authori[sz]ation))*`;
const FOR_DOCUMENT = "for (?:(?:an|a|your|any|the) )?(?:(?:employment|work|working|nonimmigrant|immigrant|plc|visa|based|temporary|current) )*(?:visa|visas|status|authori[sz]ation|permit|employment)";
/** What the sponsorship is for: verbs and documents, joined or not; never a second question ("are you", "will you"). */
const PURPOSE =
  "(?:in order )?to(?: (?:obtain|retain|extend|renew|maintain|acquire|keep|continue|begin|start|remain|stay|get|secure|transfer|be|become|legally|lawfully|authori[sz]ed|eligible|entitled|permitted|allowed|able|work|working|live|employ|employed|employment|have|hold|the|your|you|an|a|legal|right|to|or|and|authori[sz]ation|permit|visa|status|residence|for|in|with|at|us|our|any|company|bank|firm|employer|this|role|position|job|plc|org|beyond|its|their|current|expiration|expiry|date))+";
const INCLUDING = "including (?:if|when|after) (?:your )?(?:(?:opt|cpt|stem|ead|visa|work|authori[sz]ation|permit|status|current|plc) )+(?:expires?|ends)";
/** Where that work is, after its purpose: "to work" + "in this country". "That role" may be one they have. */
const PURPOSE_IN = `${PURPOSE}(?: ${group(COUNTRY, PLACE, `(?:in|for|on) (?:this|the|a|our|plc) ${JOBS}`)})*`;
const NEED_TAIL = `(?: ${group(TIMES, `(?:from|by|for|with) ${COMPANY}`, FOR_DOCUMENT, PLACE, COUNTRY, ROLE)})*(?: ${PURPOSE_IN})?(?: ${INCLUDING})?`;
const HEAD = `(?:(?:do you|will you|would you|do i|i (?:will|would|do)|i(?! (?:will|would|do) )|you (?:will|would)|you(?! (?:will|would) )|or|and|${TIME}) )*`;

const SPONSORSHIP_SHAPES = [
  `${HEAD}(?:requires?|needs?|be requiring) (?:${WANTED}|${SPONSOR_US})${NEED_TAIL}`,
  `(?:is|are|will) ${WANTED} (?:be )?(?:required|needed|necessary)${NEED_TAIL}`,
];
const SPONSORSHIP_LABEL = `${SPONSORSHIP}(?: (?:required|needed))?${NEED_TAIL}`;

// The job or place they have now, which may be in another country than the role. Read on the whole text, names unmasked too.
const BETWEEN =
  "(?:plc|org|current|new|own|present|existing|legal|lawful|valid|authori[sz]ed|eligible|entitled|permitted|allowed|work|working|employment|authori[sz]ation|permit|visa|status|residence|temporary|based|full|part|time|or|and)";
const OWN_JOB = new RegExp(
  `\\b(?:your|my|current) (?:${BETWEEN} )*(?:(?:jobs?|roles?|positions?|employers?|company|bank|firm|organi[sz]ation|business|group)\\b(?! sponsor)|(?:employment|work)\\b(?! (?:or|and|authori|visa|status|permit|right|based|sponsor)))` +
    "|\\b(?:jobs?|roles?|positions?|company|bank|firm|employers?) (?:(?:that|which) )?you (?:work|have|hold)\\b",
);
/** The employer or job they would have. */
const NEW_JOB = /\b(?:require|need) your employer to\b|\b(?:begin|start) your employment\b/g;
/** "keep the job", "remain with the employer": theirs, unless it is this one. */
const KEPT_JOB = /\b(?:keep|retain|remain|stay|continue|maintain)\b.*(?<!\bthis )\b(?:jobs?|roles?|positions?|employers?)\b(?! sponsor)|\b(?:keep|retain|remain|stay|maintain)\b.*\b(?:with|at) the (?:company|bank|firm)\b/;
const COUNTRY_RE = new RegExp(`\\b${COUNTRY}\\b`, "g");
const OWN_PLACE =
  /\b(?:your|my|current|home|own|native|present) (?:(?:current|home|own|native|present) )*(?:country|countries|locations?|states?|regions?|jurisdictions?|residence|city|market|area)\b|\b(?:residence|domicile|birthplace)\b(?! permit)|\blugar de residencia\b|\b(?:where|in which) (?:you|i) (?:live|reside)\b|\b(?:country|location|state|place) (?:where|in which|that|which)?\b.*\b(?:you|i) (?:(?:currently|now|are|am|re|m) )*(?:live|living|reside|residing|based|located|from)\b/;

const whole = (...shapes: string[]) => new RegExp(`^(?:${ASK})?${group(...shapes)}$`);
const AUTHORIZATION_RE = new RegExp(`^(?:${ASK})?(?:${WHERE})?${group(...AUTHORIZATION)}$`);
const RIGHT_LABEL_RE = whole(RIGHT_LABEL);
const SPONSORSHIP_RE = whole(...SPONSORSHIP_SHAPES);
const SPONSORSHIP_LABEL_RE = whole(SPONSORSHIP_LABEL);
const WITHOUT_RE = new RegExp(`\\b${WITHOUT}`);
/** "Work authorization: are you ...": a topic before the question. */
const TOPIC = /^(?:(?:work|employment|authori[sz]ation|right|to|visa|sponsorship|immigration|eligibility|legal|question)\s*)+:/i;
/** A longer sentence than any known shape; a bound on what the patterns read. */
const MAX_WORDS = 60;

// --- The other languages: a core, at most one finite verb, and no word outside the list ---------------------------

interface Shape {
  /** A right or document one has. */
  able: RegExp;
  /** A need for a document or sponsor. */
  need: RegExp;
  /** Any word of needing: beside a right that `need` doesn't read, it may ask for the reverse. */
  needing: RegExp;
  without: RegExp;
  /** Finite verbs; a second one is a second question. */
  verbs: RegExp;
  words: Set<string>;
}
const list = (s: string) => new Set(s.split(" "));
const SHAPES: Shape[] = [
  {
    able: /\bautorisee?s? (?:legalement )?a travailler\b|\b(?:permis|autorisation) de travail\b|\bdroit de travailler\b|^pouvez vous\b.*\btravailler\b/,
    need: /\b(?:besoin|necessitez|requerez)\b.*\b(?:sponsoring|parrainage|visa|permis|autorisation)\b/,
    needing: /\b(?:besoin|necessit|requer)/,
    without: /\bsans (?:\w+ )?(?:sponsoring|parrainage|visa)\b/,
    verbs: /\b(?:etes|avez|aurez|disposez|possedez|pouvez|necessitez|requerez) vous\b|\bvous (?:etes|avez|aurez|disposez|possedez|pouvez)\b|\bj ai\b|\bje suis\b/g,
    words: list("etes vous je suis j ai avez aurez disposez possedez pouvez necessitez requerez etre autorise autorisee autorises autorisees a travailler legalement actuellement deja en au aux dans le la les l ce cette pays un une d de du des permis autorisation travail droit valable valide sans parrainage sponsoring visa besoin maintenant ou avenir futur pour avoir obtenir et poste emploi temps plein votre notre entreprise employeur plc org"),
  },
  {
    able: /\bberechtigt\b.*\barbeiten\b|\barbeits(?:erlaubnis|genehmigung|berechtigung)\b|^durfen sie\b.*\barbeiten\b|\brecht\b.*\bzu arbeiten\b/,
    need: /\b(?:benotigen|benotigt|brauchen|erforderlich|notig)\b.*\b(?:sponsoring|\w*visum|arbeits(?:erlaubnis|genehmigung))\b|\b(?:sponsoring|\w*visum|arbeits(?:erlaubnis|genehmigung))\b.*\b(?:benotigt|erforderlich|notig)\b/,
    needing: /\b(?:benotig|brauch|notig|erforderlich(?!e))/,
    without: /\bohne (?:sponsoring|visum)\b/,
    verbs: /\b(?:sind|haben|durfen|besitzen|benotigen|brauchen|verfugen) sie\b|\bich (?:bin|habe)\b/g,
    words: list("sind sie ich bin habe haben durfen besitzen verfugen uber benotigen benotigt brauchen erforderlich erforderliche notig wird werden ist berechtigt legal derzeit bereits in der die das den dem ein eine einen gultige gultigen fur um zu arbeiten erlaubnis arbeitserlaubnis arbeitsgenehmigung arbeitsberechtigung recht ohne sponsoring visum arbeitsvisum jetzt oder zukunft kunftig unternehmen arbeitgeber stelle vollzeit und land diesem plc org"),
  },
  {
    able: /\bautorizad[oa]s? (?:legalmente )?(?:para|a) trabajar\b|\bpermiso de trabajo\b|\bautorizacion (?:para|de) (?:trabajar|trabajo)\b|\bderecho a trabajar\b/,
    need: /\b(?:necesita|necesitara|requiere|requerira|necesito)\b.*\b(?:patrocinio|visado|visa|permiso)\b/,
    needing: /\b(?:necesit|requier|requer)/,
    without: /\bsin (?:\w+ )?(?:patrocinio|visado|visa)\b/,
    verbs: /\b(?:esta|estoy|tiene|tengo|cuenta|posee|necesita|necesitara|requiere|requerira|necesito|puede)\b/g,
    words: list("esta estoy tiene tengo cuenta con posee necesita necesitara requiere requerira necesito puede usted legalmente actualmente ya autorizado autorizada autorizados para a trabajar trabajo permiso autorizacion derecho valido un una el la los las de del en pais este sin patrocinio visado visa tarjeta residencia ahora o futuro y estar obtener puesto empleo empresa empleador plc org"),
  },
  {
    able: /\bautorizzat[oa] (?:legalmente )?a lavorare\b|\bpermesso di lavoro\b|\bdiritto (?:di|a) lavorare\b/,
    need: /\b(?:bisogno|necessita|richiede)\b.*\b(?:visto|sponsor\w*|permesso)\b/,
    needing: /\b(?:bisogno|necessit|richied)/,
    without: /\bsenza (?:\w+ )?(?:sponsor\w*|visto)\b/,
    verbs: /\b(?:ha|ho|sono|possiede|necessita|richiede|puo)\b/g,
    words: list("e ha ho sono possiede necessita richiede puo legalmente attualmente gia autorizzato autorizzata a lavorare lavoro permesso diritto valido un una il la lo l di del in nel paese questo senza sponsorizzazione sponsor visto bisogno ora o futuro per ottenere essere posizione azienda datore plc org"),
  },
  {
    able: /\bgerechtigd om\b.*\bte werken\b|\b(?:werk|tewerkstellings)vergunning\b|^mag u\b.*\bwerken\b|\btoestemming om\b.*\bte werken\b/,
    need: /\bnodig\b.*\b(?:sponsoring|\w*visum|\w*vergunning)\b|\b(?:sponsoring|\w*visum|\w*vergunning)\b.*\b(?:nodig|vereist)\b/,
    needing: /\b(?:nodig|vereist)/,
    without: /\bzonder (?:sponsoring|visum)\b/,
    verbs: /\b(?:bent|heeft|mag|kunt|hebt|beschikt) u\b|\bik (?:ben|heb|mag)\b/g,
    words: list("bent u ik ben heb heeft hebt mag kunt beschikt over gerechtigd wettelijk momenteel al om te werken in de het een geldige werkvergunning tewerkstellingsvergunning toestemming recht zonder sponsoring visum werkvisum nodig vereist is nu of toekomst voor land dit functie bedrijf werkgever en plc org"),
  },
  {
    able: /\bautorizad[oa] a trabalhar\b|\bautorizacao (?:de|para) trabalh\w+\b|\bdireito a trabalhar\b|\blicenca de trabalho\b/,
    need: /\b(?:precisa|necessita|requer|preciso)\b.*\b(?:patrocinio|visto|licenca|autorizacao)\b/,
    needing: /\b(?:precis|necessit|requer)/,
    without: /\bsem (?:\w+ )?(?:patrocinio|visto)\b/,
    verbs: /\b(?:esta|estou|tem|tenho|possui|possuo|precisa|preciso|necessita|requer|pode)\b/g,
    words: list("esta estou tem tenho possui possuo precisa preciso necessita requer pode legalmente atualmente ja autorizado autorizada a trabalhar trabalho autorizacao direito licenca valida um uma o os as de do da em no na pais este sem patrocinio visto agora ou futuro para obter estar e cargo emprego empresa empregador plc org"),
  },
];

/** "this country", the country of the role, and countries with such a name. Any other may be the candidate's own, as in English. */
const ROLE_COUNTRY_FOREIGN =
  /\bce pays\b|\ble pays (?:du poste|de ce poste|de l emploi)\b|\bdiesem land\b|\bdem land (?:der stelle|in dem die stelle ist)\b|\beste pais\b|\bel pais del? (?:este )?(?:puesto|empleo)\b|\bquesto paese\b|\bdit land\b|\bno pais d[eo] (?:este )?(?:cargo|emprego)\b|\bpays (?:bas|basque|de galles)\b|\bpais (?:vasco|de gales)\b|\bpaese basco\b/g;
const COUNTRY_FOREIGN = /\b(?:pays|(?:heimat|wohnsitz|aufenthalts|herkunfts|thuis|woon)?land|pais|paese)\b/;
/** A possessive, or German "die Sie (haben)", makes a job or country the candidate's own; capitals hide both from the word lists. */
const OWN_FOREIGN =
  /\b(?:votre|vos) (?!(?:permis|visas?|autorisation|droit|titre)\b)|\b(?:heimat|wohnsitz|geburts|aufenthalts)\w*(?<!aufenthaltstitel)(?<!aufenthaltserlaubnis)\b|\b(?:mon|ma|mes|ton|ta|tes|tu|tus|mi|mis|dein(?:e[mnrs]?)?|euer|eure[mnrs]?|ihr(?:e[mnrs]?)?|mein(?:e[mnrs]?)?|su|sus|suo|suoi|sua|sue|suas|seu|seus|mio|meu|minha|uw|mijn)\b|\b(?:der|den|das|dem) (?:sie|ich)\b|\bdie sie (?:haben|besitzen)\b/;

/** The kind, and whether the text only names a thing ("Work permit"). */
interface Read {
  kind: EligibilityKind;
  label?: boolean;
}

function readForeign(t: string): Read | null {
  for (const s of SHAPES) {
    if (!t.split(" ").every((w) => s.words.has(w)) || (t.match(s.verbs)?.length ?? 0) > 1) continue;
    const without = s.without.test(t);
    // A right named before the need ("le droit de travailler ou besoin de sponsoring") is a second thing asked.
    if (s.need.test(t)) return without || (s.able.test(t) && t.search(s.able) < t.search(s.need)) ? null : { kind: "sponsorship" };
    if (s.able.test(t)) return s.needing.test(t) ? null : { kind: without ? "both" : "authorization", label: !t.match(s.verbs) };
  }
  return null;
}

// --- Reading a question -------------------------------------------------------------------------------------------

/** "yes or no", "oui/non": how to answer, not a negation. */
const CHOICE_WORDS = /\b(?:yes|oui|ja|si|sim) (?:(?:or|ou|oder|o|of) )?(?:no|non|nein|nee|nao)\b/g;
const CONTRACTED = /\b(?:do|does|did|are|is|was|were|wo|would|ca|could|should|have|has|had|must|need|don|doesn|didn|aren|isn|wasn|weren|won|wouldn|can|couldn|shouldn|haven|hasn|hadn|mustn|needn) t\b|\bcannot\b/g;

/** `norm` text with names masked, contractions written out, and phrases that limit nothing taken out. */
const words = (text: string) =>
  norm(maskNames(text))
    .replace(CONTRACTED, "not")
    .replace(CHOICE_WORDS, " ")
    .replace(/\bwithout (?:any |further )*(?:restrictions?|limitations?)\b/g, " ")
    .replace(/\b(?:the|all|any) (?:required|needed|necessary)\b/g, "the")
    .replace(/\bnon immigrant\b/g, "nonimmigrant")
    .replace(/\bnever (?=(?:require|need)\b)/g, "not ")
    .replace(/\s+/g, " ")
    .trim();

const PAREN = /\([^()]*\)/g;
const BRACKET = /\(([^()[\]{}]*)\)|\[([^()[\]{}]*)\]|\{([^()[\]{}]*)\}/g;
/** "country(ies)": a plural ending, not a parenthetical. */
const singular = (text: string) => text.replace(/(?<=\p{L})\((?:s|es|ies)\)/giu, "");
const outsideParens = (text: string) => text.replace(PAREN, " ");

/** Sentences of a text; parentheticals and abbreviations don't end one. */
function sentences(raw: string): string[] {
  return readable(raw)
    .replace(PAREN, (m) => m.replace(/[.?!\n]/g, " "))
    .replace(/\b(?:etc|inc|e\.\s?g|i\.\s?e)\./gi, (m) => m.replace(/\./g, " "))
    .split(/(?<=\?)|[!\n]+|(?<!\.[A-Z])\.\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Whether a text names a job or place that may be the one they have now, also in a parenthetical. */
function ownJobOrPlace(text: string): boolean {
  const plain = norm(text);
  const masked = words(text.replace(/[()]/g, " ")).replace(COUNTRY_RE, " ").replace(NEW_JOB, " ");
  return OWN_JOB.test(masked) || KEPT_JOB.test(masked) || OWN_PLACE.test(plain) || OWN_FOREIGN.test(plain) || COUNTRY_FOREIGN.test(plain.replace(ROLE_COUNTRY_FOREIGN, " "));
}

function readShape(sentence: string): Read | null {
  const t = words(outsideParens(sentence).replace(TOPIC, " "))
    .replace(/\bnot /g, "")
    .trim();
  if (!t || t.split(" ").length > MAX_WORDS) return null;
  if (SPONSORSHIP_RE.test(t)) return /\bor (?:have|hold)\b/.test(t) ? null : { kind: "sponsorship" };
  const label = !AUTHORIZATION_RE.test(t) && RIGHT_LABEL_RE.test(t);
  if (label || AUTHORIZATION_RE.test(t)) return { kind: WITHOUT_RE.test(t) ? "both" : "authorization", label };
  return SPONSORSHIP_LABEL_RE.test(t) ? { kind: "sponsorship", label: true } : readForeign(t);
}

interface Label {
  kind: EligibilityKind;
  sign: 1 | -1 | 0;
  /** Only names the thing ("Work permit"). */
  named: boolean;
  /** The pieces that ask it, with a kind: not its notes, examples or policies. */
  asks: string;
}

/**
 * What a whole text asks or says. Split into sentences, lines and brackets, every piece has to be recognised: one with a
 * kind, or one that changes nothing (`notes`). Those with a kind have to agree. Anything else: null.
 */
function analyse(raw: string, notes: boolean): Label | null {
  const key = `${notes}${raw}`;
  const known = analysed.get(key);
  if (known !== undefined) return known;
  if (analysed.size >= 100) analysed.clear();
  const label = analyseText(raw, notes);
  analysed.set(key, label);
  return label;
}

/** One reply asks for the same label many times. */
const analysed = new Map<string, Label | null>();

function analyseText(raw: string, notes: boolean): Label | null {
  // What `norm` erases, or the middle `readable` leaves out, is a piece that was never examined.
  if (unreadable(raw) || tooLong(raw)) return null;
  let outer = singular(readable(raw)).split("\n").map((line) => line.replace(NUMBERING, "")).join("\n").replace(/\b(?:etc|inc|e\.\s?g|i\.\s?e)\./gi, (m) => m.replace(/\./g, " "));
  const brackets: string[] = [];
  for (let before = ""; before !== outer; ) {
    before = outer;
    outer = outer.replace(BRACKET, (_, a?: string, b?: string, c?: string) => (brackets.push(a ?? b ?? c ?? ""), " "));
  }
  const split = (text: string) => text.split(/(?<=\?)|[!\n;|]+|(?<!\.[A-Z])\.\s+/).filter((p) => norm(p));
  const pieces = [...split(outer).map((text) => ({ text, bracket: false })), ...brackets.flatMap(split).map((text) => ({ text, bracket: true }))];
  if (ownJobOrPlace(raw)) return null;
  const found: Array<Read & { sign: 1 | -1 | 0; places: string; text: string }> = [];
  const headings: typeof found = [];
  for (const { text, bracket } of pieces) {
    // Capitals alone are a place only beside lower case: "(USA)".
    const t = words(`${text.replace(COMPANY_NAME, "the company ")} x`).replace(/ ?x$/, "") || norm(text);
    const known = placesIn(`${text} x`).length;
    if (ownJobOrPlace(text)) return null;
    const own = readShape(text);
    const read = own && { ...own, sign: signOf(text, own.kind), places: placesIn(text).join("+"), text };
    if (!bracket && isHeading(t, known) && !found.length) {
      if (read) headings.push(read);
      else if (!notes) return null;
    } else if (read) found.push(read);
    else if (!(isHarmless(t, known, bracket) && (notes || (bracket && (EXAMPLES.test(t) || /\bplc\b/.test(t)))))) return null;
  }
  const said = found.some((f) => !f.label) ? found : [...headings, ...found];
  if (!said.length || said.some((f) => f.kind !== said[0].kind || f.sign !== said[0].sign || f.places !== said[0].places)) return null;
  return { kind: said[0].kind, sign: said[0].sign, named: said.every((f) => f.label), asks: said.map((f) => f.text).join(". ") };
}

/** The sentences that ask, in a text without a kind: those with a question mark, else the first. */
function asking(raw: string): string[] {
  const all = sentences(raw);
  const asked = all.filter((s) => s.endsWith("?"));
  return asked.length ? asked : [all[0] ?? ""];
}

/** Words of an eligibility claim, in any shape. */
const CLAIMS = /sponsor|parrain|patrocin|\b(?:needs?|requires?|requiring|without|authori[sz]ed|eligible|entitled|permitted|allowed|besoin|autorise\w*|benotig\w*|berechtigt|necesit\w*|autorizad\w*|bisogno|autorizzat\w*|nodig|gerechtigd|precis\w*|sans|ohne|sin|senza|zonder|sem)\b/;
/** Words about a right, permit, visa or sponsor, or being able to work, in any supported language. */
const MENTIONS = new RegExp(
  [
    "\\w*(?:sponsor|parrain|patrocin)\\w*",
    "(?:un)?authori[sz]\\w*|autoris\\w*|autoriz\\w*|autorizz\\w*|\\w*berechtig\\w*|gerechtigd",
    "visas?|visum|\\w+visum|visad[oa]s?|visto|vistos|permits?|permitted|permission|permis|permisos?|permess[oi]|licenca|\\w*erlaubnis|\\w*genehmigung|\\w*vergunning|toestemming|aufenthalts\\w*|titre de sejour|green card|residencia|soggiorno",
    "rights?(?! (?:now|away))|droits?|recht|derechos?|diritt[oi]|direitos?",
    "immigration|eligibility|eligible (?:to|for)|entitled|legally|lawfully|h 1b1?|h1b|l 1[ab]?|o 1|e 3|f 1|j 1|opt(?! (?:in|out))|cpt|ead",
    "(?:can|could|able to|free to|may|allowed to|permitted to)(?: \\w+){0,3} work|to work",
    "travailler|arbeiten|trabajar|lavorare|werken|trabalhar",
  ].map((s) => `\\b(?:${s})\\b`).join("|"),
);
/** Whether a text says anything about eligibility. One that does, and has no kind, is unclear. */
const speaks = (text: string) => MENTIONS.test(norm(text)) || questionClass(text) === "eligibility";

/** The kind of an eligibility question, or null when it isn't recognised as a whole (or isn't one). */
export function eligibilityKind(raw: string): EligibilityKind | null {
  return questionClass(raw) === "eligibility" ? (analyse(raw, true)?.kind ?? null) : null;
}

/** Whether a heading or legend around a question makes it another one: the candidate's own country or job, or another kind or sign. */
export function contradicts(around: string, question: string): boolean {
  if (unreadable(around) || tooLong(around) || ownJobOrPlace(around)) return true;
  const own = analyse(around, true);
  return !!own && !own.named && (own.kind !== eligibilityKind(question) || own.sign !== negation(question));
}

/**
 * Whether a stored answer to one eligibility question (`b`, its row's label) is about what another (`a`) asks, the place
 * apart: the same kind, and none of the row's own time, basis, purpose or document that the question doesn't ask.
 */
export function sameEligibilityQuestion(a: string, b: string): boolean {
  const kind = eligibilityKind(a);
  if (kind !== eligibilityKind(b)) return false;
  // The memory key drops "currently" and "now": the very same key stands only when the times and qualifiers fit too.
  return (kind !== null || sameQuestion(a, b)) && rowFits(asRow(b), asRow(a));
}

/** A row's or question's text for `rowFits`: "won't", "wouldn't", "shan't" keep their "will", "would", "shall". */
const asRow = (text: string) => words(marked(text.replace(/\b(wo|would|sha)n['’]t\b/gi, (_, v: string) => `${{ wo: "will", sha: "shall" }[v.toLowerCase()] ?? v} not`)));

/** The very same question, by its memory key; text the key can't read must then be the same letter for letter. */
export function sameQuestion(a: string, b: string): boolean {
  if ([a, b].some((t) => unreadable(t) || tooLong(t))) return a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
  return answerKey(a) === answerKey(b);
}

// --- Reading a side -----------------------------------------------------------------------------------------------

const NEGATION =
  /\b(?:not|never|no|none|nor|neither|nowhere|unable|ineligible|unauthori[sz]ed|lack\w*|restrict\w*|limit(?:ed|s|ations?)?|expir\w*|depend\w*|contingent|refused?|denied|revoked|pas|jamais|aucune?|nicht|kein\w*|nie|nunca|ningun\w*|non|nessun\w*|niet|geen|nooit|nao|nenhum\w*)\b/g;
const SKIP = `(?: (?:you|i|${ADV}|yet|be|been|or|and|${LATER}))*`;
/** The "not" that is read: directly before what the kind is about. */
const NOT_THIS: Record<"authorization" | "sponsorship", RegExp> = {
  authorization: new RegExp(`\\bnot${SKIP} (?:${ABLE}|have|hold|possess|legally work|lawfully work)\\b|\\b(?:i|you) not${SKIP} work\\b`),
  sponsorship: new RegExp(`\\bnot${SKIP} (?:require|need)\\b`),
};

/** 1: plain. -1: negated ("not authorized"). 0: a negation that can't be read safely. */
function signOf(raw: string, kind: EligibilityKind | null): 1 | -1 | 0 {
  const text = singular(raw);
  // A known shape holds no negation but "not", and no second clause it could belong to; its brackets are pieces of their own.
  const t = words(kind ? outsideParens(text) : text.replace(/[()]/g, " "));
  const negations = kind ? (t.match(/\bnot\b/g)?.length ?? 0) : (t.match(NEGATION)?.length ?? 0);
  if (!negations) return kind || !/\b(?:without|sans|ohne|sin|senza|zonder|sem|needs?|requires?)\b|sponsor|parrain|patrocin/.test((text.match(PAREN) ?? []).map(words).join(" ")) ? 1 : 0;
  return negations === 1 && (kind === "authorization" || kind === "sponsorship") && NOT_THIS[kind].test(t) ? -1 : 0;
}

/** Whether an eligibility or employer question is negated: 1 no, -1 yes, 0 can't be told. */
export function negation(raw: string): 1 | -1 | 0 {
  const read = questionClass(raw) === "eligibility" ? analyse(raw, true) : null;
  if (read) return read.sign;
  const signs = new Set(asking(raw).map((s) => signOf(s, null)));
  return signs.size === 1 ? [...signs][0] : 0;
}

const flip = (side: Side, sign: 1 | -1): Side => (sign === 1 ? side : side === "yes" ? "no" : "yes");

/** The other languages' shape words: core in an answer but for the ones that narrow (`FOREIGN_QUALIFIERS`). */
const FOREIGN_WORDS = new Set(SHAPES.flatMap((s) => [...s.words]));
/**
 * Whether the question holds every word that narrows an answer ("to start", "part-time", "for this role"). `role`: the
 * job's country is known and is the question's place, so an answer on this page that names the role's country ("this
 * country", "the country where this role is based"; not a state or region of it) names that place.
 */
const holds = (asked: string, answer: string, role = false) => {
  let t = words(marked(answer));
  if (role) t = t.replace(COUNTRY_RE, (m) => (/\b(?:state|region|jurisdiction)\b/.test(m) ? m : " ")).replace(/\s+/g, " ").trim();
  // A name read as a place ("in Winter", "in Vollzeit") has to be a known one.
  if ((t.match(/\bplc\b/g)?.length ?? 0) > placesIn(`${answer} x`).length) return false;
  // Only what it asks holds words: not its notes ("We do not sponsor visas for this role.") or examples ("e.g., H-1B transfer").
  const question = words(marked(analyse(asked, true)?.asks ?? asked));
  const has = held(question);
  const said = narrowing(t, FOREIGN_WORDS);
  return said.every((w) => has.has(w)) && pairsWhole(question, said);
};

/**
 * What a statement says by itself ("I am not authorized": no), "named" when it only names the thing. It may say nothing
 * that narrows it unless the question it answers (`asked`) holds that too.
 */
function stated(text: string, kind: EligibilityKind, asked: string, role = false): Side | "named" | "unclear" {
  const own = analyse(text, false);
  if (!own || own.kind !== kind || own.sign === 0 || !holds(asked, text, role)) return "unclear";
  return own.named && own.sign === 1 ? "named" : flip("yes", own.sign);
}

/** The same beside a question that has no kind: nothing can be compared, so anything about eligibility is unclear. */
const unread = (text: string): "unclear" | null => (words(text).search(NEGATION) >= 0 || speaks(text) || CLAIMS.test(words(text)) ? "unclear" : null);

const DONE = "(?:(?:ever|previously|already) )?(?:worked|been employed|applied|interviewed)\\b";

const THERE = "(?:(?:at|for|by|with|to) )?(?:here|us|(?:this|the|your|our) (?:company|firm|bank|organi[sz]ation|group))\\b";

/** "I have never worked here": no. An employer answer has no kinds, so only its own negation is read. */
function statedEmployer(text: string): Side | "unclear" | null {
  const t = words(text);
  const negations = t.match(NEGATION)?.length ?? 0;
  if (!negations) return new RegExp(`^(?:i (?:have |ve )?|have )${DONE} ${THERE}`).test(t) ? "yes" : null;
  return negations === 1 && !/\b(?:elsewhere|other|another)\b/.test(t) && new RegExp(`^(?:i )?(?:have |ve )?(?:never|not) ${DONE}`).test(t) ? "no" : "unclear";
}

/** "Never" to needing a sponsor is a No. */
function never(text: string, kind: EligibilityKind | "employer" | null): { side: Side; rest: string; never?: boolean } | null {
  return kind === "sponsorship" && norm(text) === "never" ? { side: "no", rest: "", never: true } : null;
}

/** "Yes, I can" to "Can you ...?": the question's own modal echoed, with or without its "not". */
function modalEcho(rest: string, question: string): Side | null {
  const modal = /^(can|could) you\b/.exec(words(question))?.[1];
  if (!modal) return null;
  const t = norm(rest);
  return t === `i ${modal}` ? "yes" : new RegExp(`^i ${modal}(?: ?not|n? t)$`).test(t) ? "no" : null;
}

/** "No, never", "No, not required": the No to a sponsor, said again. */
const NO_AGAIN = /^(?:never|not (?:required|needed))$/;
/** "No visa required": a sponsorship No that names the document. */
const NO_DOCUMENT = /^(?:(?:work|working|employment|entry) )?(?:visa|permit)s? (?:is |are )?(?:required|needed)$/;
/** "No, sponsorship required": two statements, not one. */
const PUNCTUATED = /^\s*\p{L}+\s*[^\p{L}\s]|^\s*\p{L}+\s+-/u;

type Lead = { side: Side; rest: string; never?: boolean };

/** Words of now and of later, as the shapes read them. */
const PRESENT = /\b(?:now|currently|presently|today|at (?:this time|present)|maintenant|actuellement|jetzt|derzeit|ahora|actualmente|ora|attualmente|nu|momenteel|agora|atualmente)\b/;
const FUTURE = /\b(?:later|future|futur|avenir|zukunft|kunftig|futuro|toekomst)\b/;
/** A time in a statement narrows it ("not at this time"), unless it says now and later alike. */
const timeless = (t: string) => /\bat any time\b/.test(t) || PRESENT.test(t) === FUTURE.test(t);
/** Any word of time, in the supported languages: without a Yes or No before it, a text with one is unclear. */
const TIMED =
  /\b(?:now|currently|presently|present|today|moment|at (?:this|the|any) time|any ?time|for the time being|yet|still|until|till|thru|soon|later|future|eventually|temporar\w*|since|anymore|longer|formerly|previously|recently|expir\w*|next|years?|months?|weeks?|maintenant|actuellement|instant|encore|tard|avenir|futur|jusqu|depuis|bientot|desormais|jetzt|derzeit|zurzeit|aktuell|momentan|vorerst|noch|spater|zukunft|kunftig|befristet\w*|bis|seit|bald|ahora|actualmente|momento|todavia|aun|hasta|futuro|desde|pronto|ora|adesso|attualmente|ancora|fino|temporane\w*|presto|nu|momenteel|voorlopig|nog|tot|toekomst|tijdelijk\w*|sinds|binnenkort|agora|atualmente|ainda|ate|enquanto)\b|\b(?:19|20)\d\d\b/;
/** "Currently", "now": no limit when the right to work is asked about now only. "For now" is one. */
const NOW_ONLY = /(?<!\b(?:for|until|till|pour|por|fur|per|voor|para) )\b(?:currently|presently|now|at present|actuellement|maintenant|jetzt|derzeit|actualmente|ahora|attualmente|ora|momenteel|nu|atualmente|agora)\b/g;
/** A question with a part about later: "now or in the future", "will you". */
const LATER_ASKED = /\b(?:will|would|shall|later|future|any time|aurez|serez|futur|avenir|werden|wird|zukunft|kunftig|necesitara|requerira|futuro|sara|avra|zal|zult|toekomst|precisara|tera)\b/;
/** The words of time that count: a present one agrees with an authorization question asked about now only. */
const timeWords = (text: string, kind: EligibilityKind | "employer" | null, asked: string) => {
  const t = norm(text);
  return kind === "authorization" && !LATER_ASKED.test(norm(asked)) ? t.replace(NOW_ONLY, " ") : t;
};
/** A statement or a thing named whose time narrows it is no answer; one about now and later alike is. */
const narrowed = (kind: EligibilityKind | "employer" | null, text: string, asked: string) => kind !== null && kind !== "employer" && !timeless(timeWords(text, kind, asked));
/** Without a Yes or No before it, any time word makes a text unclear but for the present one an authorization question agrees with. */
const timed = (text: string, kind: EligibilityKind | "employer" | null, asked: string) => kind !== "employer" && TIMED.test(timeWords(text, kind, asked));

/** What the rest after a Yes or No says; `say` reads a statement. A thing named goes with a Yes, or with a No written as one ("No sponsorship required"). */
function after(text: string, lead: Lead, kind: EligibilityKind | "employer" | null, sign: 1 | -1, question: string, say: (t: string) => Side | "named" | "unclear" | null, asked = question): Side | "unclear" | null {
  const side = flip(lead.side, sign);
  const echo = splitYesNo(lead.rest);
  if (echo && !echo.rest) return echo.side === lead.side ? side : "unclear"; // "No, I am not"
  const modal = modalEcho(lead.rest, question);
  if (modal) return modal === lead.side && sign === 1 ? side : "unclear";
  if (kind === "sponsorship" && lead.side === "no" && NO_AGAIN.test(norm(lead.rest))) return sign === 1 ? side : "unclear";
  const named = kind === "sponsorship" && lead.side === "no" && NO_DOCUMENT.test(words(lead.rest));
  const said = named ? (holds(asked, lead.rest) ? "named" : "unclear") : say(lead.rest);
  if ((said === "named" || said === side) && narrowed(kind, lead.rest, asked)) return "unclear";
  if (said === "named") return sign === 1 && (lead.side === "yes" || !PUNCTUATED.test(text)) ? side : "unclear";
  return said === null || said === side ? side : "unclear";
}

/**
 * What choosing an option claims, for a question of this kind and sign. An option to a question with a kind is read as a
 * whole: Yes or No, alone or before a statement that agrees, or a statement. Anything more is unclear. `question`: its text.
 */
export function claimOf(text: string, kind: EligibilityKind | "employer" | null, sign: 1 | -1, question = "", role = false): Side | "unclear" | null {
  if (unreadable(text)) return "unclear";
  const lead: Lead | null = splitYesNo(text) ?? never(text, kind);
  const say = (t: string): Side | "named" | "unclear" | null => (kind === "employer" ? statedEmployer(t) : kind === null ? unread(t) : stated(t, kind, question, role));
  if (!lead) {
    // "I do not require sponsorship at this time": a time may narrow any answer.
    if (timed(text, kind, question)) return "unclear";
    const said = say(text);
    return said === "named" ? "unclear" : said;
  }
  if (sign === -1 && lead.never) return "unclear";
  // Yes and No answer the question as it is put; a statement stands by itself.
  return lead.rest ? after(text, lead, kind, sign, question, say) : flip(lead.side, sign);
}

// --- A stored answer's note -----------------------------------------------------------------------------------------

/** A longer note is more than a reason. */
const NOTE_WORDS = 12;
/** Words of a reason beside a status or visa: "German citizen, EU work rights only", "TN visa". */
const REASON = /\b(?:plc|work|rights?|only|holder|status|visa|i|am|m|a|an|the|of|and|or)\b/g;
/** Visas that never answer a sponsorship No, nor stand as a reason: they are how a need is put off. */
const PUT_OFF = /\b(?:opt|cpt|ead|stem)\b|\bh ?1 ?b/;

/** A note that is only a place: "(US)", "in the US". A visa ("H-1B") is no place. */
function onlyPlace(note: string): string[] {
  if (note.search(VISA_CODE) >= 0 || VISA_PLACES.some((v) => v.re.test(note))) return [];
  const name = `${note.trim().replace(/^in\s+(?:the\s+)?(?=\S)/i, "").replace(/^the\s+(?=\S)/i, "")} x`;
  return /^plc x$/.test(norm(maskNames(name))) ? placesIn(name) : [];
}

/** A status or visa that is no right to work in `places`: a reason for a No to authorization, a Yes to a sponsor. */
function isReason(note: string, places: string[]): boolean {
  if (PUT_OFF.test(norm(note)) || noteProves(note, places)) return false;
  const status = statusOf(note);
  if (!status && !VISA_PLACES.some((v) => v.re.test(note))) return false;
  return !(status ? status.left : norm(maskNames(note))).replace(REASON, " ").trim();
}

/**
 * Whether the note after a stored Yes or No keeps its side: short, readable, and one of a statement of the same kind and
 * side, a status the side allows, "since <year>", or the question's own place. Anything else is unclear.
 */
function noteAgrees(value: string, lead: Lead, kind: EligibilityKind, sign: 1 | -1, places: string[], question: string, asked: string): boolean {
  const note = lead.rest;
  const t = norm(note);
  if (t.split(" ").length > NOTE_WORDS || ownJobOrPlace(note)) return false;
  const side = flip(lead.side, sign);
  const said = after(value, lead, kind, sign, question, (x) => stated(x, kind, asked), asked);
  // A statement is read whole by the shapes, its "not" and its times too; the places it names must be the question's.
  if (said === side) return placesIn(note).every((p) => places.includes(p));
  if (/^since (?:19|20)\d\d$/.test(t)) return true;
  const there = onlyPlace(note);
  if (there.length) return samePlaces(there, places);
  // "Yes (US citizen)": a right to work there, for the side that has it. "No (Canadian citizen)", "Yes, TN visa": the reason they don't.
  return side === (kind === "sponsorship" ? "no" : "yes") ? noteProves(note, places) : isReason(note, places);
}

/**
 * What a stored answer says. After its own Yes or No the rest is the candidate's note, which may only agree (`noteAgrees`).
 * `places`: those the stored row is about (its label's, else the question's). `question`: the stored row's label; `asked`:
 * the question it would answer now, which decides whether a present time agrees.
 */
export function storedClaim(value: string, kind: EligibilityKind | "employer" | null, sign: 1 | -1, places: string[] = [], question = "", asked = question): Side | "unclear" | null {
  if (unreadable(value)) return "unclear";
  const lead = splitYesNo(value) ?? never(value, kind);
  if (!lead && timed(value, kind, asked)) return "unclear";
  if (kind === "employer" || kind === null) return lead ? flip(lead.side, sign) : kind === "employer" ? statedEmployer(value) : unread(value);
  if (!lead) {
    // A whole statement is read as a note is: the places it names must be the question's ("I am authorized to work in Canada").
    const said = stated(value, kind, asked);
    return said === "named" || !placesIn(value).every((p) => places.includes(p)) ? "unclear" : said;
  }
  return !lead.rest || noteAgrees(value, lead, kind, sign, places, question, asked) ? flip(lead.side, sign) : "unclear";
}
