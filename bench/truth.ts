// Ground truth for a synthetic CV persona (owned by the benchmark, independent of src/).
export interface Truth {
  id: string;
  file: string;
  template: "two-column" | "classic" | "docx" | "grad";
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  phone: string;
  phoneNational: string;
  phoneCountryCode: string;
  city: string;
  region: string;
  regionCode: string;
  postalCode: string;
  country: string;
  linkedin: string | null;
  github: string | null;
  website: string | null;
  headline: string;
  yearsExperience: number;
  summary: string;
  experience: Array<{
    title: string;
    company: string;
    location: string;
    start: string;
    end: string | null;
    current: boolean;
    type?: "job" | "internship" | "volunteer" | "freelance";
    description: string;
  }>;
  education: Array<{
    school: string;
    degree: string;
    degreeLevel: string;
    field: string;
    start: string;
    end: string;
    gpa: string | null;
    gpaScale?: string | null;
    minor?: string | null;
    status?: "completed" | "in progress";
    honors?: string[];
    coursework?: string[];
  }>;
  projects?: Array<{ name: string; role: string; start: string; end: string; technologies: string[]; url: string | null; description: string }>;
  activities?: Array<{ organization: string; role: string; start: string; end: string | null; description: string }>;
  skills: string[];
  languages: Array<{ language: string; level: string }>;
  certifications: string[];
  facts: { authorized: string; sponsorship: string; relocate: string; salary: string; notice: string };
  extras: Array<{ label: string; value: string }>;
}
