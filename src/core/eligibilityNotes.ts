/**
 * What may stand beside an eligibility question without changing it: how to answer, a heading, a follow-up, examples, the
 * employer's policy. Closed lists: a text is one of these only if its every word is listed. Anything else blanks the field.
 * All read on `words` text: lower case, places as "plc", employer names as "org".
 */

const only = (list: string) => `(?: (?:${list.trim().split(/\s+/).join("|")}))*`;

/** Numbering at the start of a line, taken off before it is read: "1.", "Q2)", "Question 3:". */
export const NUMBERING = /^\s*(?:(?:q|question|section|part|step|item)\s*)?\d{1,3}\s*[.):]\s*/i;
const NUMBERED = /^(?:q|question|section|part|step|item) ?\d{1,3}(?: of \d{1,3})?$/;

const HELPER = new RegExp(
  `^(?:thank you|thanks|yes|no|required|optional|mandatory|please|select|choose|pick|tick|check|mark|answer|this|the|one|all|obligatoire|facultatif|pflichtfeld|obligatorio|opcional|obbligatorio|verplicht|obrigatorio|oui|non|ja|nein|si|nee|sim|nao)${only(
    "thank you thanks yes no or required optional mandatory please select choose pick tick check mark answer answers option options one only all that apply a an the from list below above following question questions field fields is are must be completed to continue obligatoire facultatif pflichtfeld obligatorio opcional obbligatorio verplicht obrigatorio oui non ja nein si nee sim nao",
  )}$`,
);

const TOPIC = "work working employment authorization authorisation right rights to visa visas sponsorship immigration eligibility legal status and permit permits question questions information section";
const HEADING = new RegExp(`^(?:${[...TOPIC.split(" "), ..."personal application additional general applicant candidate basic supplementary screening compliance form details".split(" ")].join("|")})${only(`${TOPIC} personal application additional general applicant candidate basic supplementary screening compliance form details`)}(?: in(?: the)? plc)?$`);

const FOLLOW_UP = new RegExp(
  `^if (?:yes|no|so|not|applicable|you answered (?:yes|no))(?: please)? (?:specify|explain|provide|describe|state|list|give|enter|indicate)${only(
    "your the a an any which what type types kind of visa visas permit permits status sponsorship authorization authorisation work details detail information below here above reason reasons why further more additional and or in expiry expiration date box space field comments",
  )}$` +
    "|^si oui (?:veuillez |merci de )?(?:preciser|precisez|indiquer|indiquez|expliquer)$|^(?:wenn|falls) ja bitte (?:angeben|erlautern|spezifizieren)$|^en caso afirmativo (?:por favor )?(?:especifique|indique|explique)$|^se si (?:specificare|indicare)$|^zo ja (?:licht toe|specificeer)$|^se sim (?:especifique|indique|explique)$",
);

/** Examples of what counts, announced as such: "(e.g., H-1B, green card)". */
export const EXAMPLES = new RegExp(
  `^(?:e g|i e|eg|ie|for example|such as|including|examples? include|(?:this|sponsorship) includes)${only(
    "a an the and or as etc such of for transfer plc visa visas status work permit permits authorization authorisation citizen citizens citizenship national nationals permanent lawful resident residents residency green card cards holder holders asylee asylees refugee refugees immigrant nonimmigrant opt cpt ead stem passport",
  )}$`,
);

const POLICY =
  "we our us the this that is are be been do does not no cannot can will would unable able at in for of on by and or any an a as with it its to company firm bank organisation organization employer role roles position positions job jobs vacancy time present moment currently now sponsor sponsors sponsored sponsorship sponsoring visa visas work permit permits authorization authorisation immigration employment offer offers offered offering provide provides provided support supports eligible available equal opportunity plc candidates candidate applicants applicant cases status requires require travel hires hire worldwide inclusive diverse committed diversity";
const DUTY =
  "be have hold possess legally lawfully authorized authorised eligible entitled permitted allowed able to work right rights the a an valid visa visas permit permits working in plc for this role position job without sponsorship provide show proof evidence documentation verification of your their authorization authorisation eligibility identity status on upon before at time hire hired all persons employees employment start verify complete form i 9 prior offer and or us is are we required law federal contingent conditional subject needed requested asked";
const ABOUT = "the this these following below question questions section form about regarding relating to concerning on your eligibility work authorization authorisation right rights visa sponsorship immigration status employment legal and carefully all is relates relate concerns concern";
const FOREIGN =
  "nous notre entreprise societe ne n pas aucun proposons offrons de parrainage sponsoring visa visas pour ce poste wir unser unternehmen bieten kein keine kein fur diese stelle an wij bieden geen aan no ofrecemos patrocinamos patrocinio visado visados para este puesto non offriamo forniamo sponsorizzazione visti per questa posizione nao oferecemos vistos esta vaga";

/** The employer's policy, a requirement, what the question is about. */
const NOTE = new RegExp(
  "^(?:(?:please )?(?:note|be advised|be aware|important)(?: that)? |(?:unfortunately|regrettably) )?(?:" +
    [
      `(?:we|our (?:company|firm|bank|organi[sz]ation)|the company|this (?:role|position|job|vacancy|company|employer)|there (?:is|are)|no sponsorship|(?:(?:visa|employer|immigration|work) )*sponsorship (?:is|will|can|cannot))${only(POLICY)}`,
      `(?:(?:all|successful) )*(?:applicants?|candidates?|employees?|you) (?:must|should|will need to|are required to|will be required to|will be asked to|may be asked to|may be required to)${only(DUTY)}`,
      `(?:proof|evidence|documentation|verification) of${only(DUTY)}`,
      `(?:employment|any offer|an offer|offers)(?: of employment)? (?:is|are|will be) (?:contingent|conditional|subject)${only(DUTY)}`,
      `(?:in (?:accordance|compliance) with|under|by) (?:federal |us |plc )?law${only(DUTY)}`,
      `(?:please )?(?:answer|complete|read|review)${only(ABOUT)}`,
      `the following questions? (?:is|are|relates?|concerns?)${only(ABOUT)}`,
      `(?:nous|notre|wir|unser|wij|no (?:ofrecemos|patrocinamos)|non (?:offriamo|forniamo)|nao (?:oferecemos|patrocinamos))${only(FOREIGN)}`,
    ].join("|") +
    ")$",
);

/** A place in it has to be one that is known: a capital after "in" may hide anything. */
const named = (t: string, places: number) => !/\borg\b/.test(t) && (t.match(/\bplc\b/g)?.length ?? 0) <= places;

/** A heading of topic words; it stands before the question. `places`: how many known places it names. */
export const isHeading = (t: string, places: number): boolean => HEADING.test(t) && named(t, places);

/** A piece that leaves the question as it is. In brackets no heading counts, but a place and "sponsor" do. */
export function isHarmless(t: string, places: number, bracket: boolean): boolean {
  if (EXAMPLES.test(t)) return true;
  return named(t, places) && (HELPER.test(t) || NUMBERED.test(t) || FOLLOW_UP.test(t) || NOTE.test(t) || (bracket && /^(?:sponsor|(?:in )?(?:the )?plc(?: plc)*)$/.test(t)));
}

/** "Northwind does not sponsor visas": a name says no more than "the company". */
export const COMPANY_NAME =
  /^\s*(?!(?:I|You|My|Your|We|If|No|Not)\b)(?:[A-Z][\w&'’-]*[.,]?\s+){1,4}(?=(?:does not|do not|cannot|can not|will not|is unable to|is not able to)\s+(?:currently\s+)?(?:sponsor|offer|provide|support)\b)/;
