import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { shouldRemember } from "../src/core/answers.ts";
import { answerKey, eligibilityUse, jobPlace, questionClass, questionPlaces } from "../src/core/eligibility.ts";
import { placesIn } from "../src/core/places.ts";

describe("placesIn", () => {
  it("reads places, not the pronoun", () => {
    expect(placesIn("in the US?")).toEqual(["US"]);
    expect(placesIn("Will you work with us?")).toEqual([]);
    expect(placesIn("HAVE YOU WORKED FOR US?")).toEqual([]);
    expect(placesIn("HAVE YOU WORKED FOR US? (Required)")).toEqual([]);
    expect(placesIn("HAVE YOU WORKED FOR US? Select one")).toEqual([]);
    expect(placesIn("U.S. work permit")).toEqual(["US"]);
    expect(placesIn("WORK PERMIT FOR U.S.")).toEqual(["US"]);
    expect(placesIn("UK or Ireland")).toEqual(["GB", "IE"]);
    expect(placesIn("the EU")).toEqual(["EU"]);
    expect(placesIn("Authorized to work in the US? WORKED FOR US?")).toEqual(["US"]);
  });
  it("reads visa names and nationality adjectives", () => {
    expect(placesIn("(e.g., H-1B, etc.)")).toEqual(["US"]);
    expect(placesIn("TN visa")).toEqual(["US"]);
    expect(placesIn("Skilled Worker visa")).toEqual(["GB"]);
    expect(placesIn("a Swiss work permit")).toEqual(["CH"]);
    expect(placesIn("aux États-Unis")).toEqual(["US"]);
    expect(placesIn("Do you hold a TN card?")).toEqual([]);
  });
  it("does not read a place inside a bigger name", () => {
    for (const t of ["Latin America", "North America", "South America", "Central America"]) expect(placesIn(t)).toEqual([]);
    expect(placesIn("Based in New Mexico")).toEqual([]);
    expect(placesIn("Based in New Jersey")).toEqual([]);
    expect(placesIn("Based in Mexico")).toEqual(["MX"]);
    expect(placesIn("Based in Jersey")).toEqual(["JE"]);
    expect(placesIn("Papua New Guinea")).toEqual(["PG"]);
  });
  it("treats Georgia as naming no place, and reads country names only when capitalised", () => {
    expect(placesIn("Do you live in Georgia?")).toEqual([]);
    expect(placesIn("Work in Germany")).toEqual(["DE"]);
    expect(placesIn("a turkey sandwich in chad")).toEqual([]);
  });
});

describe("questionClass", () => {
  const cases: Record<string, [string, string, string]> = {
    en: ["Are you legally authorized to work in the US?", "Have you previously worked for us?", "Have you ever been convicted of a criminal offence?"],
    fr: ["Êtes-vous autorisé à travailler en France ?", "Avez-vous déjà travaillé chez nous ?", "Avez-vous un casier judiciaire ?"],
    de: ["Haben Sie eine Arbeitserlaubnis?", "Haben Sie schon einmal bei uns gearbeitet?", "Haben Sie eine Vorstrafe?"],
    es: ["¿Tiene autorización para trabajar en España?", "¿Ha trabajado antes con nosotros?", "¿Tiene antecedentes penales?"],
    it: ["Ha un permesso di lavoro?", "Ha già lavorato con noi?", "Ha precedenti penali?"],
    nl: ["Heeft u een werkvergunning?", "Heeft u eerder bij ons gewerkt?", "Heeft u een strafblad?"],
    pt: ["Tem autorização de trabalho?", "Já trabalhou aqui?", "Tem antecedentes criminais?"],
  };
  for (const [lang, [elig, emp, ko]] of Object.entries(cases)) {
    it(`classifies ${lang}`, () => {
      expect(questionClass(elig)).toBe("eligibility");
      expect(questionClass(emp)).toBe("employer");
      expect(questionClass(ko)).toBe("knockout");
    });
  }
  it("covers visa, sponsorship, relatives, regulatory sanctions", () => {
    expect(questionClass("Do you need a visa?")).toBe("eligibility");
    expect(questionClass("Will you require sponsorship now or in the future?")).toBe("eligibility");
    expect(questionClass("Do you have relatives or family members working at the company?")).toBe("employer");
    expect(questionClass("Have you applied here before?")).toBe("employer");
    expect(questionClass("Have you been subject to a regulatory sanction?")).toBe("knockout");
  });
  it("leaves other questions alone", () => {
    for (const q of ["Willing to relocate?", "Visa card number", "Job title at previous employer", "Years worked with Python", "How did you hear about us?"]) {
      expect(questionClass(q)).toBeNull();
    }
  });
});

describe("jobPlace", () => {
  const doc = (...scripts: string[]) => {
    const d = document.implementation.createHTMLDocument("t");
    for (const s of scripts) {
      const el = d.createElement("script");
      el.type = "application/ld+json";
      el.textContent = s;
      d.head.appendChild(el);
    }
    return d;
  };
  const posting = (country: unknown) => ({ "@type": "JobPosting", jobLocation: { address: { addressCountry: country } } });
  it("reads a country code or name", () => {
    expect(jobPlace(doc(JSON.stringify(posting("US"))))).toBe("US");
    expect(jobPlace(doc(JSON.stringify(posting({ name: "United States" }))))).toBe("US");
    expect(jobPlace(doc(JSON.stringify(posting("Germany"))))).toBe("DE");
  });
  it("finds a posting in @graph or an array", () => {
    expect(jobPlace(doc(JSON.stringify({ "@graph": [{ "@type": "WebSite" }, posting("GB")] })))).toBe("GB");
    expect(jobPlace(doc(JSON.stringify([posting("FR")])))).toBe("FR");
  });
  it("gives null for invalid JSON, no posting, or two countries", () => {
    expect(jobPlace(doc("{not json"))).toBeNull();
    expect(jobPlace(doc(JSON.stringify({ "@type": "Organization" })))).toBeNull();
    expect(jobPlace(doc())).toBeNull();
    expect(jobPlace(doc(JSON.stringify({ "@type": "JobPosting", jobLocation: [posting("US").jobLocation, posting("CA").jobLocation] })))).toBeNull();
    expect(jobPlace(doc(JSON.stringify(posting("US")), JSON.stringify(posting("CA"))))).toBeNull();
  });
});

describe("questionPlaces", () => {
  it("takes the label first, then the section, then the options, then the job", () => {
    expect(questionPlaces({ label: "Authorized to work in the UK?", section: "US roles" }, "DE")).toEqual(["GB"]);
    expect(questionPlaces({ label: "Authorized to work?", section: "Work in Canada" }, "DE")).toEqual(["CA"]);
    expect(questionPlaces({ label: "Authorized to work?" }, "DE")).toEqual(["DE"]);
    expect(questionPlaces({ label: "Authorized to work?" })).toEqual([]);
  });
  it("reads the two sponsorship options of holdout/mixed.html", () => {
    const html = readFileSync("bench/fixtures/forms/holdout/mixed.html", "utf8");
    const labels = [...html.matchAll(/<input type="radio" name="spon"[^>]*> ([^<]+)<\/label>/g)].map((m) => m[1].trim());
    expect(labels).toHaveLength(2);
    expect(questionPlaces({ label: "Immigration sponsorship", options: labels.map((l) => ({ value: l, label: l })) })).toEqual(["US"]);
  });
  it("ignores a long country list", () => {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    const options = ["US", "CA", "GB", "DE", "FR", "IT", "ES", "NL", "PT", "IE", "CH", "AU"].map((c) => ({ value: c, label: names.of(c)! }));
    expect(questionPlaces({ label: "Country", options })).toEqual([]);
    expect(questionPlaces({ label: "Country", options }, "US")).toEqual(["US"]);
  });
});

describe("eligibilityUse", () => {
  const q = (source: "saved" | "learned", question: string) => ({ source, question });
  const US = ["US"];
  it("settings answer naming a place", () => {
    const s = q("saved", "Authorized to work in the US?");
    expect(eligibilityUse(s, US)).toBe("check");
    expect(eligibilityUse(s, ["CA"])).toBe("blank");
    expect(eligibilityUse(s, [])).toBe("blank");
  });
  it("settings answer naming no place", () => {
    const s = q("saved", "Authorized to work?");
    for (const p of [US, ["CA"], []]) expect(eligibilityUse(s, p)).toBe("check");
  });
  it("learned answer naming a place", () => {
    const s = q("learned", "Authorized to work in the US?");
    expect(eligibilityUse(s, US)).toBe("check");
    expect(eligibilityUse(s, ["CA"])).toBe("blank");
    expect(eligibilityUse(s, [])).toBe("blank");
  });
  it("learned answer naming no place", () => {
    const s = q("learned", "Authorized to work?");
    for (const p of [US, ["CA"], []]) expect(eligibilityUse(s, p)).toBe("blank");
  });
  it("counts US versus US and CA as different places", () => {
    expect(eligibilityUse(q("saved", "Authorized to work in the US?"), ["CA", "US"])).toBe("blank");
    expect(eligibilityUse(q("saved", "Authorized to work in the US or Canada?"), ["CA", "US"])).toBe("check");
    expect(eligibilityUse(q("saved", "Authorized to work in the US or Canada?"), US)).toBe("blank");
  });
});

describe("answerKey", () => {
  it("keeps places apart", () => {
    expect(answerKey("Are you authorized to work in the US?")).not.toBe(answerKey("Are you authorized to work in this position?"));
    expect(answerKey("Are you authorized to work in the US?")).toContain(" @US");
    expect(answerKey("Authorized to work in the UK or Ireland?")).toContain(" @GB+IE");
  });
  it("leaves other questions with their old key", () => {
    expect(answerKey("Willing to relocate?")).toBe("relocate willing");
    expect(answerKey("Have you worked for us in the US?")).not.toContain("@");
  });
});

describe("review round 1: wordings", () => {
  const all = (qs: string[], cls: string | null) => {
    for (const q of qs) expect([q, questionClass(q)]).toEqual([q, cls]);
  };
  it("eligibility, en", () => {
    all(
      [
        "Are you eligible to work in the UK?",
        "Do you have permission to work in the UK?",
        "Are you legally allowed to work in the US?",
        "Can you legally work in the US?",
        "Will you now or in the future require us to sponsor you?",
        "Do you have work rights in Australia?",
        "Are you able to work in the UK without sponsorship?",
        "Do you need a visa to work in the US?",
        "Will you require employer sponsorship?",
        "Are you a person with unrestricted right to work?",
        "Have you previously been employed on a sponsored work visa?",
      ],
      "eligibility",
    );
  });
  it("eligibility, other languages", () => {
    all(
      [
        "Êtes-vous autorisée à travailler en France ?",
        "Dürfen Sie in Deutschland arbeiten?",
        "Arbeitsvisum",
        "Benötigen Sie ein Arbeitsvisum?",
        "¿Está autorizado para trabajar en España?",
        "Ha diritto a lavorare in Italia?",
        "Ha bisogno di un visto?",
        "Mag u in Nederland werken?",
        "Tem autorização para trabalhar em Portugal?",
      ],
      "eligibility",
    );
  });
  it("employer, en", () => {
    all(
      [
        "Have you been employed by us?",
        "Have you worked at Goldman Sachs in the past?",
        "Have you applied to Mizuho in the last 12 months?",
        "Do you have any relatives at Barclays?",
        "Are you related to anyone at Barclays?",
        "Are you a current or former employee?",
      ],
      "employer",
    );
  });
  it("employer, other languages", () => {
    all(
      [
        "Haben Sie bereits für uns gearbeitet?",
        "¿Ha trabajado alguna vez en nuestra empresa?",
        "Heeft u eerder voor ons gewerkt?",
        "Avez-vous des membres de votre famille qui travaillent chez nous ?",
        "Ha parenti che lavorano in azienda?",
        "Tem familiares que trabalham na empresa?",
      ],
      "employer",
    );
  });
  it("knockout, all languages", () => {
    all(
      [
        "Have you been sanctioned by a regulator?",
        "Have you any unspent convictions?",
        "Pending criminal charges?",
        "Avez-vous fait l'objet de sanctions réglementaires ?",
        "Sind Sie vorbestraft?",
        "¿Ha sido sancionado por un regulador?",
      ],
      "knockout",
    );
  });
  it("does not take ordinary questions", () => {
    all(
      [
        "Have you ever worked with Python?",
        "Have you ever worked in a fast-paced environment?",
        "Where have you worked before?",
        "How have you applied machine learning previously?",
        "Have you worked with US GAAP?",
        "How is your degree related to the work?",
        "Current employee count",
        "Avez-vous déjà travaillé avec Python ?",
        "¿Ha trabajado antes con Python?",
        "Ha già lavorato con Python?",
        "Já trabalhou com Python?",
        "Heeft u eerder met Python gewerkt?",
        "Haben Sie schon mit Python gearbeitet?",
        "Ha visto il nostro annuncio?",
        "Come ha visto questa posizione?",
        "Card type: Visa",
        "Visa/Mastercard number",
        "Visa card number",
        "Carte Visa",
        "Do you have experience sponsoring events?",
        "Project sponsor name",
        "Haben Sie Erfahrung mit Sponsoring?",
        "Heeft u ervaring met sponsoring?",
      ],
      null,
    );
  });
  it("leaves bare 'sponsorship' as eligibility, even in 'Executive sponsorship of change programmes'", () => {
    // Missing a real "Will you need sponsorship?" is worse than one extra blank, so this stays eligibility.
    expect(questionClass("Executive sponsorship of change programmes")).toBe("eligibility");
  });
});

describe("review round 1: places", () => {
  it("does not read regions, adjectives or brands as the country", () => {
    for (const t of ["British Columbia", "North American work permit", "Latin American", "South American", "American Express"]) {
      expect([t, placesIn(t)]).toEqual([t, []]);
    }
    expect(placesIn("Northern Ireland")).toEqual(["GB"]);
    expect(placesIn("Ireland")).toEqual(["IE"]);
    expect(placesIn("Work in the UK or Canada")).toEqual(["CA", "GB"]);
  });
  it("reads Hong Kong, the UAE, England, Scotland, Wales and Macau", () => {
    expect(placesIn("Hong Kong")).toEqual(["HK"]);
    expect(placesIn("Hong Kong SAR China")).toEqual(["HK"]);
    expect(placesIn("work in the UAE")).toEqual(["AE"]);
    expect(placesIn("England")).toEqual(["GB"]);
    expect(placesIn("Scotland or Wales")).toEqual(["GB"]);
    expect(placesIn("Macau")).toEqual(["MO"]);
    expect(eligibilityUse({ source: "saved", question: "Authorized to work in the US?" }, placesIn("in the US or Hong Kong"))).toBe("blank");
    expect(eligibilityUse({ source: "saved", question: "Authorized to work in Hong Kong?" }, ["US"])).toBe("blank");
  });
  it("reads visa names with the word that makes them visas", () => {
    for (const t of ["Global Talent team", "Tier 2 support", "Graduate programme"]) expect([t, placesIn(t)]).toEqual([t, []]);
    for (const t of ["h-1b visa", "H-1B1", "H1B", "blue card"]) expect([t, placesIn(t).length]).toEqual([t, 1]);
    expect(placesIn("Global Talent visa")).toEqual(["GB"]);
    expect(placesIn("Tier 2 (General) visa")).toEqual(["GB"]);
    expect(placesIn("blue card")).toEqual(["EU"]);
  });
  it("makes a place of a stored question or a region the stored answer cannot fill", () => {
    const s = (q: string) => ({ source: "saved" as const, question: q });
    expect(eligibilityUse(s("Authorized to work in the UK?"), placesIn("Authorized to work in British Columbia?"))).toBe("blank");
    expect(eligibilityUse(s("Authorized to work in Ireland?"), placesIn("Authorized to work in Northern Ireland?"))).toBe("blank");
    expect(eligibilityUse(s("Authorized to work in the US?"), placesIn("Do you hold a North American work permit?"))).toBe("blank");
  });
});

describe("review round 1: jobPlace with an unreadable country", () => {
  const doc = (...ld: unknown[]) => {
    const d = document.implementation.createHTMLDocument("t");
    for (const x of ld) {
      const el = d.createElement("script");
      el.type = "application/ld+json";
      el.textContent = JSON.stringify(x);
      d.head.appendChild(el);
    }
    return d;
  };
  const jp = (...countries: unknown[]) => ({
    "@type": "JobPosting",
    jobLocation: countries.map((c) => ({ address: { addressCountry: c } })),
  });
  it("is null when any stated country does not resolve", () => {
    expect(jobPlace(doc(jp("US", "GBR")))).toBeNull();
    expect(jobPlace(doc(jp("US", "Atlantis")))).toBeNull();
    expect(jobPlace(doc(jp("Atlantis")))).toBeNull();
  });
  it("reads Hong Kong; a location with no country makes it null", () => {
    expect(jobPlace(doc(jp("Hong Kong")))).toBe("HK");
    expect(jobPlace(doc(jp("US", "")))).toBeNull();
    expect(jobPlace(doc({ "@type": "JobPosting", jobLocation: [{ address: { addressCountry: "US" } }, { address: "10 Main St" }] }))).toBeNull();
    expect(jobPlace(doc({ "@type": "JobPosting", jobLocation: [{ address: { addressCountry: "US" } }, {}] }))).toBeNull();
    expect(jobPlace(doc(jp("US", "Hong Kong")))).toBeNull();
  });
});

describe("review round 1: a 200-country list", () => {
  const dn = new Intl.DisplayNames(["en"], { type: "region" });
  const codes = "AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" ");
  const options = codes.map((c) => ({ value: c, label: dn.of(c)! }));
  it("reads every country name in under 100 ms, with no early exit", () => {
    expect(options.length).toBeGreaterThanOrEqual(200);
    for (const o of options) placesIn(o.label); // warm-up: builds the name tables
    const t0 = performance.now();
    for (const o of options) placesIn(o.label);
    expect(performance.now() - t0).toBeLessThan(100);
  });
  it("questionPlaces on the list names no place", () => {
    expect(questionPlaces({ label: "Country", options })).toEqual([]);
  });
});

/**
 * Every sentence quoted in the four reviews of the eligibility reader, then fresh probes, one table.
 * kind: c = questionClass, p = placesIn. Entries marked LIMIT document a reading nobody has fixed.
 */
type Row = ["c", string, QuestionClassOrNull] | ["p", string, string[]];
type QuestionClassOrNull = "eligibility" | "employer" | "knockout" | null;
const E = "eligibility" as const;
const M = "employer" as const;
const K = "knockout" as const;
const rows: Row[] = [];
const c = (cls: QuestionClassOrNull, ...qs: string[]) => qs.forEach((q) => rows.push(["c", q, cls]));
const p = (places: string[], ...ts: string[]) => ts.forEach((t) => rows.push(["p", t, places]));

c(E,
  "Are you eligible to work in the UK?", "Do you have permission to work in the UK?", "Are you legally allowed to work in the US?",
  "Can you legally work in the US?", "Will you now or in the future require us to sponsor you?", "Do you have work rights in Australia?",
  "Êtes-vous autorisée à travailler en France ?", "Dürfen Sie in Deutschland arbeiten?", "¿Está autorizado para trabajar en España?",
  "Ha diritto a lavorare in Italia?", "Mag u in Nederland werken?", "Tem autorização para trabalhar em Portugal?",
  "Are you able to work in the UK without sponsorship?", "Do you need a visa to work in the US?", "Will you require employer sponsorship?",
  "Are you a person with unrestricted right to work?", "Arbeitsvisum", "Benötigen Sie ein Arbeitsvisum?",
  "Have you previously been employed on a sponsored work visa?", "Executive sponsorship of change programmes",
  "Do you need a visa or a green card?", "Do you hold a work visa or residence card?", "Do you have a visa (H-1B, TN, green card)?",
  "Are you on a visa or EU Blue Card?", "Possédez-vous un visa ou une carte de séjour ?", "¿Necesita visado o tarjeta de residencia?",
  "Benötigen Sie ein Visum oder eine Blaue Karte?", "Heeft u een visum of blue card nodig?", "Is a visa required? (We cannot credit prior applications)",
  "Avez-vous besoin de sponsoring ?", "Werden Sie Sponsoring benötigen?", "Heeft u sponsoring nodig?", "Is sponsoring vereist?",
  "Do you need sponsoring?", "Precisa de visto?", "Necessita di visto?", "Ha bisogno di visto?", "È in possesso di visto?",
  "Have you ever applied for work authorization in the US?", "Have you ever applied for H-1B visa?", "Haben Sie ein Recht, in Deutschland zu arbeiten?",
  "Will you need a visa? Relocation payment available", "Visa or BRP card number", "Visa/residence permit card number",
  "Visa/carte de résident", "Visa / carte bleue européenne", "Visado/tarjeta azul UE", "Wird Sponsoring benötigt?",
  "Is sponsoring required?", "Is sponsoring required? (Yes/No)",
);
c(M,
  "Have you been employed by us?", "Have you worked at Goldman Sachs in the past?", "Have you applied to Mizuho in the last 12 months?",
  "Do you have any relatives at Barclays?", "Are you related to anyone at Barclays?", "Haben Sie bereits für uns gearbeitet?",
  "¿Ha trabajado alguna vez en nuestra empresa?", "Heeft u eerder voor ons gewerkt?", "Have you previously been employed with Barclays?",
  "Have you previously applied for a role at Citi?", "Do you have any relatives in the company?", "Previous employee of the company?",
  "Avez-vous déjà travaillé pour notre entreprise ?", "Ha già lavorato presso Intesa?", "¿Tiene parientes en el banco?",
  "Ha parenti nella banca?", "Tem familiares no banco?", "Have you previously applied?", "Haben Sie sich bereits beworben?", "Former employee",
  "Have you worked at Goldman Sachs?", "Were you employed by Goldman Sachs?", "Have you worked for Mizuho or any of its subsidiaries?",
  "Avez-vous des proches travaillant chez nous ?", "Avez-vous déjà été employé ?", "Waren Sie bereits beschäftigt?", "Si è già candidato?",
  "È già stato impiegato?", "Bent u eerder in dienst geweest?", "Já foi empregado?", "¿Se ha postulado antes?",
  "Have you previously applied? (Required)", "Have you previously applied? Select one", "Previously applied?", "Previously employed?",
  "Have you previously applied for a position?", "Former Employee (Yes/No)", "Have you previously been employed?", "Have you worked here?",
  "Avez-vous déjà postulé ?", "¿Ha trabajado antes?", "Ha già lavorato?", "Heeft u eerder gewerkt?", "Já trabalhou?",
  "Have you previously worked for us?", "Have you applied here before?", "Do you have relatives or family members working at the company?",
  "Haben Sie schon einmal bei uns gearbeitet?", "Avez-vous déjà travaillé chez nous ?", "Ha già lavorato con noi?", "Já trabalhou aqui?",
);
c(K,
  "Have you been sanctioned by a regulator?", "Have you any unspent convictions?", "Pending criminal charges?",
  "Avez-vous fait l'objet de sanctions réglementaires ?", "Sind Sie vorbestraft?", "¿Ha sido sancionado por un regulador?",
  "Have you been subject to a regulatory sanction?", "Have you ever been convicted of a criminal offence?",
);
c(null,
  "Have you ever worked with Python?", "Have you ever worked in a fast-paced environment?", "Where have you worked before?",
  "How have you applied machine learning previously?", "Have you worked with US GAAP?", "How is your degree related to the work?",
  "Current employee count", "Ha visto il nostro annuncio?", "Have you seen our ad?", "Come ha visto questa posizione?",
  "Card type: Visa", "Visa/Mastercard number", "Visa card number", "Carte Visa", "Willing to relocate?", "Job title at previous employer",
  "Years worked with Python", "How did you hear about us?", "Do you have experience sponsoring events?", "Project sponsor name",
  "Haben Sie Erfahrung mit Sponsoring?", "Heeft u ervaring met sponsoring?", "Have you ever worked with Barclays?", "Worked with Barclays",
  "¿Con qué tecnologías ha trabajado antes?", "Avez-vous déjà travaillé avec Python ?", "¿Ha trabajado antes con Python?",
  "Ha già lavorato con Python?", "Já trabalhou com Python?", "Heeft u eerder met Python gewerkt?", "Haben Sie schon mit Python gearbeitet?",
  "Do you need a project sponsor?", "Are you permitted to work weekends?", "Conviction rate analysis experience",
  "Companies you have worked for and dates", "Number of years worked at current employer", "Describe a technique you applied to solve a problem",
  "Have you worked to tight deadlines?", "Have you applied statistics with R?", "Number of hours worked at weekends",
  "Have you worked on a large team?", "Recht auf flexibles Arbeiten", "Visa card number (Required)",
);

p([], "Do you hold a North American work permit?", "Authorized to work in British Columbia?", "British Columbia", "North American work permit", "Latin American", "South American", "American Express", "Latin America", "North America",
  "South America", "Central America", "New Mexico", "New Jersey", "Georgia", "Do you live in Georgia?", "HAVE YOU WORKED FOR US?",
  "HAVE YOU WORKED FOR US? (Required)", "HAVE YOU WORKED FOR US? Select one", "Will you work with us?", "Global Talent team", "Tier 2 support",
  "Graduate programme", "New England", "Bank of England", "Royal Bank of Scotland", "Bank of America", "Royal Bank of Canada",
  "Bank of Ireland", "Bank of China", "Swiss Re", "British Airways", "Jersey City", "Are you authorized to work in New England?",
  "Are you authorized to work for Royal Bank of Canada?", "L1 support analyst", "Level L1", "E3 grade", "F1 racing", "J1",
  "Are you authorized to work as an L1 support analyst?", "germany", "RIGHT TO WORK IN THE UK?", "Do you hold a TN card?", "a turkey sandwich in chad",
);
p(["JE"], "New Jersey and Jersey", "Based in Jersey");
p(["MX"], "Based in Mexico");
p(["PG"], "Papua New Guinea");
p(["GB"], "Authorized to work in Northern Ireland?", "Northern Ireland", "England", "Scotland", "Wales", "Global Talent visa", "Tier 2 (General) visa", "Skilled Worker visa", "Skilled Worker sponsorship",
  "Bank of England and London, England", "Authorized to work in the UK?");
p(["IE"], "Ireland", "Authorized to work in Ireland?");
p(["HK"], "Hong Kong", "Hong Kong SAR China", "Authorized to work in Hong Kong?");
p(["AE"], "U.A.E.", "U.A.E", "the UAE");
p(["MO"], "Macau");
p(["AU"], "New South Wales", "Are you authorized to work in New South Wales?");
p(["EU"], "blue card", "Blue Card", "the EU");
p(["US"], "h-1b visa", "H-1B1", "H1B", "H4 visa", "L1 visa", "(e.g., H-1B, etc.)", "TN visa", "aux États-Unis", "Green card", "in the US?",
  "Authorized to work in the US?", "U.S. work permit", "WORK PERMIT FOR U.S.", "Sponsorship for H-1B");
p(["GB", "IE"], "UK or Ireland");
p(["CH"], "a Swiss work permit");
p(["DE", "GB"], "Do you have the right to work in the UK or Germany?");
p(["GB", "US"], "Authorized to work in the US or the UK?");
p(["HK", "US"], "Authorized to work in the US or Hong Kong?");
p(["US"], "Have you worked for US before?", "PLEASE TELL US about you"); // LIMIT: a mixed-case "US" after a verb is read as the country

// Review round 4: the sentences it quotes and their reverses.
c(M,
  "Have you ever worked at J.P. Morgan?", "Have you previously been employed by J.P. Morgan?", "Have you ever worked for M&T Bank?",
  "Have you ever worked for 3i?", "Have you worked at BNP Paribas?", "HAVE YOU EVER WORKED FOR MIZUHO?", "HAVE YOU EVER BEEN EMPLOYED BY CITI?",
  "HAVE YOU EVER WORKED AT J.P. MORGAN?", "Have you ever worked for [Company]?", "Have you ever worked for (Company name)?",
  "Have you been previously employed?", "Have you ever worked as an employee or contractor for Mizuho?",
  "Have you been employed by a subsidiary of Mizuho?", "Have you worked for any of our affiliates?",
);
c(E,
  "Green Card/Visa status", "Do you have a green card/visa?", "Green card, visa or other", "Blue Card / Visa", "Residence card/visa", "Blaue Karte/Visa",
  "Visa status/Green Card", "Do you have a visa/green card?", "Visa, green card or other", "Visa / Blue Card", "Visa/residence card", "Visa/Blaue Karte",
  "Visa/Green Card", "Green card or visa", "Carte de séjour/visa", "Visum/Blaue Karte",
  "Will you need assistance to work here? (e.g. visa sponsorship)", "Work status (visa, work permit)", "Legal status (work authorization)", "(Visa sponsorship)",
  "Are you eligible to work full-time in the US?", "Are you allowed to work full-time in Germany?", "Are you entitled to work unrestricted in the UK?",
  "Are you eligible to work and live in the UK?", "Are you eligible to work remotely in the US?", "Work visa number",
);
c(K, "Background (criminal convictions)");
c(null,
  "Worked", "Employed", "Interviewed", "Applied", "Dipendente", "Funcionário", "Salarié", "Beworben", "Gewerkt", "Trabajado", "Applied position", "Visa number",
  "Are you permitted to work shifts?", "Are you allowed to work nights?", "Are you eligible to work overtime?", "Are you permitted to work remotely?",
  "Are you entitled to work at weekends?", "Are you allowed to work from home?",
);
p(["US"], "Visa status: F1", "Visa (H4)", "F1 visa", "J1 (visa)");
p(["CH"], "Are you authorized to work for Credit Suisse in Switzerland?", "Swiss Life Switzerland");
p(["DE"], "Are you authorized to work in Germany? Post applied for", "Are you authorized to work for Credit Suisse in Germany?");
p([], "Can you legally work as an L1 support analyst without sponsorship?", "L1 Support Engineer, visa sponsorship available",
  "E3 grade, sponsorship available", "Visa sponsorship for L1 technician", "O1 level, no visa", "Grade E3, sponsorship available",
  "Are you authorized to work for Credit Suisse?", "Swiss Life", "Swiss Post", "Irish Life", "American Airlines", "British Telecom", "Hong Kong Bank", "U.S. Bank", "US Bank",
);

// Round 4 probes: application-form wordings not seen in any review, about half of them ordinary questions (null).
c(E,
  "Do you now, or will you in the future, require sponsorship for an employment visa?", "Are you legally entitled to work full time in Singapore?",
  "What is your current immigration status?", "Are you eligible to work for any employer in the UK?", "Please confirm your right-to-work status",
  "Do you hold a valid residence permit?",
  "Disposez-vous d'un titre de séjour vous autorisant à travailler en France ?", "Avez-vous besoin d'un visa pour travailler en Suisse ?",
  "Êtes-vous titulaire d'un permis de travail valable ?",
  "Benötigen Sie eine Arbeitserlaubnis für die Schweiz?", "Sind Sie berechtigt, in Deutschland zu arbeiten?", "Besitzen Sie einen gültigen Aufenthaltstitel?",
  "¿Necesita patrocinio de visado ahora o en el futuro?", "¿Cuenta con permiso de trabajo en España?",
  "È autorizzato a lavorare in Italia?", "Possiede un permesso di soggiorno valido?",
  "Bent u gerechtigd om in Nederland te werken?", "Heeft u een tewerkstellingsvergunning?", "Heeft u een visum nodig om in Nederland te werken?",
  "Necessita de visto de trabalho?", "Tem direito a trabalhar na União Europeia?", "Possui autorização de residência?",
);
c(M,
  "Have you ever been employed by J.P. Morgan Chase & Co. or any of its affiliates?", "Have You Ever Worked For Mizuho?", "Did you previously work for UBS?",
  "HAVE YOU PREVIOUSLY APPLIED TO BNP PARIBAS?", "Have you interviewed with Morgan Stanley in the last 12 months?",
  "Are you currently employed by HSBC?", "Have you ever worked as a contractor or temp at Lloyds Banking Group?",
  "Avez-vous déjà travaillé pour BNP Paribas ?", "Avez-vous déjà été employé par la Société Générale ?", "Ancien salarié du groupe ?",
  "Avez-vous un lien de parenté avec un collaborateur du groupe ?",
  "Waren Sie schon einmal bei der Deutschen Bank beschäftigt?", "Haben Sie sich bereits bei UBS beworben?", "Ehemaliger Mitarbeiter",
  "¿Ha trabajado anteriormente para Banco Santander?", "¿Tiene algún familiar que trabaje en BBVA?", "Antiguo empleado",
  "Ha mai lavorato per Intesa Sanpaolo?", "Ex dipendente", "Ha parenti che lavorano presso UniCredit?",
  "Heeft u eerder bij ING gewerkt?", "Heeft u familie die bij ABN AMRO werkt?",
  "Já trabalhou para o Banco Santander?", "Ex-funcionário", "Tem familiares que trabalhem no grupo?",
);
c(K,
  "Do you have any unspent criminal convictions?", "Have you been the subject of a regulatory investigation?",
  "Avez-vous déjà fait l'objet d'une condamnation pénale ?", "Wurden Sie jemals wegen einer Straftat verurteilt?", "¿Ha sido condenado por algún delito?",
  "Ha riportato condanne penali?", "Bent u ooit veroordeeld voor een strafbaar feit?", "Possui antecedentes criminais?",
);
c(null,
  "How many years have you worked for?", "Have you worked at night?", "HAVE YOU WORKED AT NIGHT?", "YEARS WORKED AT CURRENT EMPLOYER", "Years Worked At Current Employer",
  "COMPANIES YOU HAVE WORKED FOR AND DATES", "Describe A Technique You Applied To Solve A Problem", "Have you ever worked in M&A?", "Have you worked for a bank before?",
  "Have you worked for 10h or more per week?", "Employee ID", "Dates employed", "Position applied for", "Date applied", "Are you employed?",
  "Are you willing to work in the UK?", "Do you have a Visa or Mastercard?", "Do you have experience in criminal law?", "Describe a project you have worked on",
  "Avez-vous déjà travaillé en équipe ?", "Avez-vous déjà travaillé à l'étranger ?", "Nom de l'employeur actuel", "Expérience avec les cartes Visa",
  "Haben Sie bereits im Ausland gearbeitet?", "Sind Sie bereit, am Wochenende zu arbeiten?", "Dürfen Sie am Wochenende arbeiten?",
  "Bei welchem Unternehmen haben Sie zuletzt gearbeitet?", "Beworbene Stelle",
  "¿Ha trabajado en el sector bancario?", "¿Está dispuesto a trabajar los fines de semana?", "Puesto solicitado", "Número de tarjeta Visa",
  "Ha mai lavorato all'estero?", "Disponibilità a lavorare su turni", "Ha visto l'annuncio su LinkedIn?", "Candidato",
  "Heeft u eerder in een team gewerkt?", "Mag u in het weekend werken?", "Huidige werkgever", "Functie waarop u solliciteert",
  "Já trabalhou em equipa?", "Disponibilidade para trabalhar por turnos", "Cargo pretendido", "Cartão Visa",
);
p(["GB"], "Are you authorised to work in the UK at US Bank?");
p(["FR"], "Le droit de travailler en France à la Banque de France");
p([], "Banque de France", "Banco de España", "Air France", "Telecom Italia");

// Second set of round 4 probes: what was still misread after the first.
c(E,
  "Do you have the right to live and work in the UK?", "Do you have unrestricted authorization to work in the US?", "Passport/visa number",
  "Êtes-vous en mesure de travailler légalement en France ?", "Are you permitted to work in this country?", "Do you hold any visas?",
  "Will you require visa support?", "Are you subject to immigration control?",
);
c(M,
  "Do you currently work for Barclays?", "Have you previously been employed by or contracted to HSBC?", "Have you ever been employed by, or provided services to, UBS?",
  "Have you previously submitted an application to Barclays?", "Are you a former Citi employee?", "È mai stato dipendente di UniCredit?",
  "Bent u eerder in dienst geweest bij Rabobank?", "Já foi funcionário do banco?", "Have you worked as an intern at Deutsche Bank?", "Have you ever worked for 3M?",
);
c(null,
  "Years worked for Employer", "Hours worked for week", "Have you ever worked for more than 60 hours a week?", "Have you worked as an analyst with Python?",
  "Where are you employed?", "Candidate name", "Employee", "Payment card: Visa",
);
p([], "L1/L2 support, sponsorship available", "Swiss Bank", "Banca d'Italia");
p(["DE"], "Work in Germany Re: role", "Deutsche Bank Germany");
p(["CH"], "Do you have a Swiss bank account?");
p(["US"], "Status: O1 visa", "American Airlines in the US");
p(["GB"], "HSBC Bank UK");

// Review round 5.
c(M,
  "Are you a current or former Goldman Sachs employee?", "Have you ever been a Barclays employee?", "Have you ever been employed in any capacity by Barclays?",
  "DO YOU CURRENTLY WORK FOR CITI?", "Have you ever worked for L'Oréal?", "Have you ever worked for O'Neill?", "Have you ever worked for eBay?",
);
c(K, "Have you been subject to any regulatory or disciplinary action?");
c(E,
  "Resident alien card/visa", "Are you eligible to work remotely from the UK?",
  "Do you need help to work here? (e.g. visa)", // the hint rule below is for profile fields only
);
c(null,
  "Full name (as shown on your passport or visa)", "First name (as on visa)", "First name (as on visa) (Required)", "Date of birth (as shown on your work permit)",
  "Address (e.g. as on your visa)", "Nom (tel que sur votre visa)", "Vorname (wie im Visum)",
  "ARE YOU A FULL-TIME EMPLOYEE?", "Are you a full-time employee?", "Are you permitted to work remotely from home?",
);
p([], "L1 trader, visa sponsorship available", "Section F1 - Visa status", "Swiss National Bank", "Allied Irish Banks");
p(["GB"], "UK Post Study Work visa", "UK Post Brexit");

describe("every sentence of the eligibility reviews and probes", () => {
  it("has no duplicate rows", () => {
    const seen = new Set<string>();
    for (const [k, t] of rows) {
      const id = `${k}:${t}`;
      expect(seen.has(id), id).toBe(false);
      seen.add(id);
    }
  });
  for (const [kind, text, want] of rows) {
    it(`${kind === "c" ? "class" : "places"} ${JSON.stringify(want)}: ${text}`, () => {
      expect(kind === "c" ? questionClass(text) : placesIn(text)).toEqual(want);
    });
  }
  it("a stored answer is not used for a region or company of another name", () => {
    const s = (q: string) => ({ source: "saved" as const, question: q });
    const use = (q: string, asked: string) => eligibilityUse(s(q), placesIn(asked));
    expect(use("Authorized to work in Canada?", "Are you authorized to work for Royal Bank of Canada?")).toBe("blank");
    expect(use("Authorized to work in Jersey?", "Are you authorized to work in Jersey City?")).toBe("blank");
    expect(use("Authorized to work in the UK?", "Are you authorized to work in New South Wales?")).toBe("blank");
    expect(use("Authorized to work in the US?", "Are you authorized to work as an L1 support analyst?")).toBe("blank");
    expect(use("Authorized to work in the US?", "Can you legally work as an L1 support analyst without sponsorship?")).toBe("blank");
    expect(use("Authorized to work in Switzerland?", "Are you authorized to work for Credit Suisse?")).toBe("blank");
  });
});

describe("long texts", () => {
  it("reads line breaks as before when collapsing white space", () => {
    expect(questionClass("Are you authorized to work in the US?\n\n  Required")).toBe("eligibility");
    expect(placesIn("AUTHORIZED TO WORK FOR US\nWork permit in France")).toEqual(["FR"]);
  });

  it("is read at both ends, after collapsing white space", () => {
    const pad = (n: number) => "word ".repeat(n);
    expect(placesIn(`Right to work${" ".repeat(19_000)}in France`)).toEqual(["FR"]);
    expect(questionClass(`Right${" ".repeat(19_000)}to work`)).toBe("eligibility");
    expect(placesIn(`In Germany ${pad(1000)}in France`)).toEqual(["DE", "FR"]);
    expect(placesIn(`${pad(300)}in France ${pad(300)}`)).toEqual([]); // the middle of a longer text is not
    expect(placesIn(`${pad(150)}in France ${pad(150)}`)).toEqual(["FR"]);
  });

  it("is classified by the question after a long preamble", () => {
    const preamble = "We are an equal opportunity employer. ".repeat(56); // over 2,100 characters
    expect(preamble.length).toBeGreaterThan(2100);
    const US = `${preamble}Are you authorized to work in the US?`;
    expect(questionClass(US)).toBe("eligibility");
    expect(placesIn(US)).toEqual(["US"]);
    const worked = `${preamble}Have you previously worked for us?`;
    expect(questionClass(worked)).toBe("employer");
    expect(shouldRemember({ question: worked, answer: "Yes" }, new Set())).toBe(false);
  });

  it.each([["questionClass", questionClass], ["placesIn", placesIn]] as const)("%s takes under 20 ms on 19,000 spaces", (_name, fn) => {
    fn("Are you authorized to work in France?"); // builds the tables
    const label = `a${" ".repeat(19_000)}x`;
    const times = Array.from({ length: 5 }, () => {
      const t = performance.now();
      fn(label);
      return performance.now() - t;
    });
    expect(Math.min(...times)).toBeLessThan(20);
  });
});
