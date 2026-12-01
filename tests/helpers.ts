import { emptyProfile, migrateProfile, type Profile } from "../src/core/profile.ts";

export function setBody(html: string): Document {
  document.body.innerHTML = html;
  document.querySelectorAll("h1,h2,h3").length; // keep jsdom layout-free
  return document;
}

export function sampleProfile(): Profile {
  return migrateProfile({
    ...emptyProfile(),
    firstName: "Ada",
    lastName: "Lovelace",
    fullName: "Ada Lovelace",
    email: "ada@example.com",
    phone: "+44 20 5550 0101",
    location: { addressLine: null, city: "London", region: null, postalCode: "N1 9GU", country: "United Kingdom" },
    links: { linkedin: "https://linkedin.com/in/ada", github: "https://github.com/ada", portfolio: null, other: [] },
    experience: [
      { title: "Analyst", company: "Engines Ltd", location: "London", startDate: "2020-01", endDate: null, current: true, description: "Wrote programs." },
      { title: "Tutor", company: "Self", location: null, startDate: "2016-06", endDate: "2019-12", current: false, description: null },
    ],
  });
}
