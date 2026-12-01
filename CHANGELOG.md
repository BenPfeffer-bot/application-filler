# Changelog

## 0.1.1 (2026-12-01)

### Changed
- The field list's buttons (Fill whole form, Undo, Insert, Draft an answer) work again with Enter and Space, on a button you reached with Tab, with the same visibility checks as a click. If the page moves the focus away and back, nothing stays selected.
- The subscription mode is marked unofficial in Settings and the README: Anthropic's terms ask apps like this one to use an API key, so it may stop working. The API key is the recommended way.
- The "Don't send anything to Claude" switch sits on one line with its label.
- The README links to the privacy policy: https://benpfeffer-bot.github.io/application-filler/

## Unreleased

### Added
- Custom dropdowns: react-select (Greenhouse), Workday search prompts and listbox buttons, and ARIA comboboxes (Ashby-style) are now filled by acting like a user (open, type, click the option), then verified. A dropdown is left untouched if no option matches or the widget doesn't accept the choice.
- The options of closed dropdowns are read before matching, so Claude picks from the real list.
- Review panel after every fill. It lists each filled field with its source (CV, your answer, or Claude), puts Claude's judgment calls and low-confidence answers under "Check these", and lists required fields still blank under "Needs you". Click a row to jump to its field. Undo works per field or for the whole page (custom dropdowns must be changed by hand). Field outlines match the groups: solid, dashed or dotted.
- Answer memory. Answers you give or correct on a form are learned and reused on later forms, even when the question is worded differently. By default the review panel asks before remembering ("Remember", "Always remember", "Not now"); settings also offer automatic or off. ID numbers, passwords, bank details, dates of birth, demographic questions and long free-text answers are never remembered.
- Settings: "Extra answers" becomes "Your answers", a single list of saved and learned answers with edit, remove and "never remember". Existing extra answers are migrated automatically.
- Benchmark: `npm run bench:memory` answers questions on one form like a person would, then checks that a second, differently worded form reuses them (50% before, 100% after) and never reuses demographic answers or ID numbers.
- Required fields are detected from "*", "✱" and "(required)" markers, as well as from the required attributes.
- Benchmark: `npm run bench:undo` checks that the panel appears and that Undo all restores every field exactly.
- Benchmark: 2 training forms and 1 holdout form with custom dropdowns (50% / 25% before, 100% / 100% after).
- Work experience and education sections that repeat (Workday's "My Experience" and similar): the extension clicks "Add" / "Add Another" until every role and school in your CV has a block, then fills block 1 with the most recent entry, block 2 with the one before, and so on. Extra blocks are never deleted; they're flagged in the review panel. Workday's split Month / Year date boxes are filled too.
- Corrects the site's own CV parser: inside experience and education blocks, pre-filled values that disagree with your CV are replaced, and every replacement is listed under "Check these" with the old value. Everywhere else, fields you or the site already filled are still left alone.
- Workday steps: the popup and panel say which step you're on ("Step 2 of 5: My Experience") and remind you to click Save and Continue yourself. When the page moves to the next step, the panel offers "Fill this step". The extension never clicks Next, Save and Continue or Submit, and cancels any form submission an "Add" button would trigger.
- The CV is attached to generic "Upload a file" boxes that sit under a Resume/CV heading (Workday).
- Benchmark: a Workday "My Experience" training form (3 roles, 2 schools, blocks added on click) and a holdout form pre-filled with typical parser errors (37% before, 100% after).
- Grad-ready profile. Your CV's projects, clubs and leadership roles, relevant coursework, honors, minor, GPA with its scale, and whether a degree is still in progress (with the expected graduation date) are now read into the profile. Internships are told apart from jobs.
- Forms for students and new grads: "Are you currently enrolled?", "Expected graduation date", GPA and GPA scale, minor, coursework, honors, project name / link / technologies / description, and extracurricular questions are filled from those. A GPA is converted to another scale only when the form states its scale (3.6/4.0 becomes 4.5 on a 5.0 form); otherwise it is given as written, or left blank when the scales can't be compared.
- Settings: "When a form asks for your GPA": fill it in (default) or leave it blank.
- Profiles saved by earlier versions are upgraded automatically; the old free-text grade becomes the GPA.
- Benchmark: a new-grad persona (class of 2027, internship, projects, GPA 3.6/4.0), a campus-recruiting training form and a holdout form that asks for GPA out of 5.0 (78% / 85% before, 100% / 100% after). `npm run make:cvs -- <persona>` renders a single persona.
- Years per skill. "How many years of experience do you have with Python?", "Years of SQL experience", range dropdowns ("1-2 years") and "at least 3 years with X?" are answered from a table worked out on your computer: the months of the roles on your CV that name the skill, overlaps counted once, gaps left out, rounded down. A skill no role names is 0, and if it's on your skills list it goes under "Check these". Common aliases are understood (Golang = Go, Postgres = PostgreSQL, K8s = Kubernetes); a related technology is never counted (PostgreSQL isn't SQL).
- Settings: "Years per skill" shows each number and the roles behind it; type your own number to replace it. Internships count by default and projects don't; both can be switched.
- Benchmark: a training form and an Easy Apply-style holdout with per-skill questions, scored exactly so any rounding up is a miss (20% / 50% before, 100% / 100% after).

- Draft answers for open questions. "Why do you want to work here?", "Why are you a good fit?", "Tell us about a project you're proud of" and similar boxes are listed under "Open questions" in the review panel. Click Draft and Claude writes a first draft from your profile, your answers and the job posting on the page, within the box's character or word limit. You read it, insert it, and edit it; drafts are never filled in with everything else, and they're never counted as done. "Shorter", "More specific" and a direct / warm / formal tone rework the draft. Each draft lists the profile facts it's based on, so you can check them. Cover letters and "additional information" boxes are left alone.
- Inline field card: after a fill, focusing a field shows a small card under it with where the value came from and an undo button. Open questions get the draft controls there. The card never takes focus from the field.
- New look: an icon set, a redesigned settings page (setup steps, a readable profile summary with the JSON editor tucked under "Edit details", drag-and-drop CV upload, a privacy section) and a redesigned popup with a tally of what was filled. Fonts are bundled with the extension; nothing is loaded from other sites.
- Benchmark: `npm run bench:drafts` drafts 5 question/persona pairs (including a career changer and a form inside an iframe) through the real panel and card, and scores each 0-3: within the limit, names something from the posting, and no claim about the candidate that an independent check can't find in their records. Average 2.80 (target 2.5).

- Forms in other languages. "Add" buttons are recognised in French, German, Spanish, Italian, Dutch, Portuguese and more ("Ajouter un autre", "Weitere hinzufügen", "Añadir otro"), section names too ("Expérience professionnelle", "Formation", "Berufserfahrung"), and their Next / Save / Delete / upload buttons are never clicked. Searchable dropdowns are answered in the form's language ("Informatique" for Computer Science on a French form), with up to three alternative search terms tried in turn.
- Workday search prompts that only search when you press Enter ("Domaine d'études", "Field of Study") are now filled.
- Benchmark: a French Workday "Mon expérience" form (6% before, 100% after).

### Fixed
- The first click in the review panel was sometimes lost: answer memory redrew the whole panel when focus left a field, swapping out the button being clicked.
- An empty step bar showed at the top of the review panel on pages that aren't Workday steps.

### Security
- The Claude Code helper now runs with no tools at all. A PDF CV is sent inside the message instead of being read from disk, so text hidden in a CV can no longer make Claude read other files on your computer.
- Answer memory keeps only what you typed yourself: a value a page's script writes into a field afterwards is never remembered.
- Pages can only ask the extension for what a fill needs; reading your settings, replacing your CV or profile, changing the API key or running other prompts is refused.
- Text boxes you can't see (transparent, a few pixels big, clipped or off-page) are never filled or sent to Claude, field labels are treated as page content rather than instructions, and an answer stuffed with several of your details at once is dropped.
- On shared hosting (github.io, herokuapp.com, vercel.app, netlify.app and similar), a frame from another customer's subdomain no longer counts as the same site.
- Site access is asked for per site: Fill requests the page's own site and the known applicant tracking systems instead of every website. Oracle Cloud and Workday are trusted only on their recruiting hosts.
- Errors from the Claude Code helper are shown in plain words, without local file paths or raw output (details stay in the service worker console).
- Pages are limited to 30 Claude requests a minute per tab (fills and drafts).
- The benchmark's test hooks and API-proxy override are compiled out of the extension build.
- Settings: an Activity list of what was shared and where (CVs read, pages filled, drafts written), local and clearable.
- The manifest no longer pins a fixed extension ID (`key`), as the Chrome Web Store requires. `npm run install-host` works out the unpacked build's ID from its folder and accepts `--id` for other builds. **Upgrading:** Chrome sees the rebuilt extension as a new one, so its saved CV, profile, answers and API key don't carry over; copy your profile from "Edit details" first, then load `dist/` again, run `npm run install-host`, and restart Chrome.
- The review panel and the field card are sealed off from the job site's own scripts (closed shadow roots), and their buttons only respond to your real clicks. A page can no longer press Draft and read the result, switch answer memory to "Always remember", or undo your fills.

## 0.1.0 (2026-11-20)

First release.

### Added
- Chrome extension (Manifest V3) that fills job application forms from a CV: reads PDF, DOCX or text CVs into an editable profile with Claude, then fills forms on click.
- Two ways to reach Claude: your Claude subscription through a local Claude Code helper (default), or an Anthropic API key.
- Rule-based filling for common fields, with Claude matching for everything else; CV attached to resume upload fields.
- Extra answers you provide for questions a CV can't answer (work authorization, sponsorship, salary, notice period).
- Fill-accuracy benchmark: 3 synthetic CVs, 8 training and 3 holdout ATS-style forms, response caching.

### Safety
- Never submits a form.
- Leaves demographic/EEO questions, cover letters and referral questions blank unless you've provided an answer.
- Fills only the top frame, same-site frames and known ATS frames; third-party widgets never receive data.

### Fixed (from the autoresearch loop, 96.28% → 100% on training forms, 100% on holdout)
- A bare "Company"/"Employer" label no longer gets the current employer in repeated job blocks.
- Unchecked checkboxes ("I currently work here") are now filled.
- Links are no longer repeated into generic "Other website" fields.
