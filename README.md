# Application Filler

A Chrome extension that fills job application forms from your CV. You upload your CV once; Claude turns it into a profile you can edit. On an application page, click **Fill this application**. The extension fills what it can and you review and submit; it never submits anything itself.

- Fills names, contact details, links, location, work history, education, and your answers to screening questions (work authorization, sponsorship, salary, notice period).
- Answers "years of experience with X" questions honestly from the roles on your CV that name the skill (rounded down, never padded), with your own numbers taking priority.
- Student-ready: reads projects, coursework, honors, activities, GPA and expected graduation date from your CV for new-grad and internship forms. You choose whether your GPA is shared.
- Fills every role and school on Workday-style "My Experience" pages, adding blocks as needed and correcting values the site's own CV parser got wrong. Fill once per step; it never clicks Save and Continue for you.
- Learns answers you give on forms and reuses them next time, even when the question is worded differently. By default it asks first.
- Shows a review panel after each fill: where each value came from, what to double-check, what still needs you, with undo.
- A small card under the field you're in (like a password manager's) says where its value came from, with undo.
- A list under the field, like a password manager's: on applicant tracking systems (and sites you turn on), recognised fields get a small icon, and clicking into a blank field lists what you've saved for it: your addresses, emails, phone numbers, name variants and past answers to similar questions, CV first. Picking an address fills the whole address (line, postal code, city, region, country) with one undo; picking a name fills first and last name. Search, **Fill whole form**, and **Draft an answer** for open questions are in the list. No Claude call for any of it. Add other addresses, emails, phones and names under **Saved details** in Settings; turn the list off for a site from the popup.
- Drafts answers to open questions ("Why do you want to work here?", "Why are you a good fit?") when you ask, from your CV and the job posting on the page. You read the draft, insert it, and edit it; drafts are never filled in on their own. Shorter, more specific, and direct / warm / formal tones are one click away.
- Attaches your CV to resume upload fields.
- Works on forms in other languages (French, German, Spanish, Italian, Dutch, Portuguese, …): finds their "Add" buttons and searches dropdowns in the form's language.
- Handles common applicant tracking systems (Greenhouse, Lever, Workday-style forms, React-controlled inputs, same-site and ATS iframes).
- Leaves demographic/EEO questions, cover letters, "additional information" and "how did you hear about us" blank unless you've provided an answer.
- Only fills the page itself, same-site frames and known ATS frames, so chat widgets and ads never receive your data.

## Requirements

- Google Chrome (or Chromium, Brave, Edge)
- Node.js 20+ and npm
- One way to reach Claude:
  - **An Anthropic API key (default):** billed to API credits in the Claude Console.
  - **Your Claude subscription (unofficial):** [Claude Code](https://claude.com/claude-code) installed and logged in on this computer. Requests count against your plan's usage limits; no API credits. See the note below before you choose it.

## Install from a release

No build needed. Works in Google Chrome and Microsoft Edge (and other Chromium browsers) on Windows, macOS and Linux.

Using Edge? A Microsoft Edge Add-ons listing is on its way; until then, use the release below.

1. **Download** `application-filler-<version>.zip` from the [latest release](https://github.com/BenPfeffer-bot/application-filler/releases/latest) (under **Assets**).
2. **Unzip it into a folder you will keep**, for example `Documents/application-filler-extension`. The browser runs the extension from that folder, so don't delete or move it afterwards (see "Moving the folder" below).
3. **Load it:**
   - **Chrome:** open `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked**, and choose the unzipped folder (the one that contains `manifest.json`).
   - **Edge:** open `edge://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the same kind of folder.
4. Click the puzzle-piece icon and pin **Application Filler**, then open its **Extension options** to connect to Claude and add your CV.

**About Developer mode.** Developer mode lets the browser run an extension that you loaded yourself instead of one installed from a store. Only load folders you trust, such as the zip from this page, and leave Developer mode on while you use the extension. Your browser may show reminders about developer-mode extensions; that is expected.

**No automatic updates.** An extension loaded this way never updates itself. To update: download the new zip, replace the files **in the same folder**, then click the **Reload** button on Application Filler's card in `chrome://extensions` or `edge://extensions`. Keeping the same folder keeps your saved CV, profile and answers. Removing the extension deletes them.

**Moving the folder.** The browser gives an unpacked extension an ID based on its folder's location. If you move the folder, load it again from the new place (your saved data stays with the old copy until you remove it), and re-run the helper installer below if you use your Claude subscription.

### Optional: use your Claude subscription (macOS and Linux)

You can skip this and use an Anthropic API key instead (Settings → **Anthropic API key**), which is the recommended way.

**Unofficial mode.** Anthropic's [Claude Code terms](https://code.claude.com/docs/en/legal-and-compliance) ask apps that use Claude to authenticate with an API key, and don't permit routing requests through subscription plans on users' behalf. This mode runs the official Claude Code program under your own login, on your own computer, for your own use only, and the extension never sees your login. It is not endorsed by Anthropic and may stop working, or put your Claude account at risk, if Anthropic enforces those terms. Use it at your own risk; the API key is the supported way.

The subscription mode needs a small helper on your computer, installed with one Terminal command. You need:

- macOS or Linux (not Windows),
- [Node.js](https://nodejs.org) 20 or later,
- [Claude Code](https://claude.com/claude-code) installed and logged in on this computer,
- this project's source code: download **Source code (zip)** from the same release and unzip it, or `git clone https://github.com/BenPfeffer-bot/application-filler.git`. Keep this folder too: the helper runs from it.

Then, in Terminal (no `npm install` needed):

```sh
cd /path/to/application-filler                                   # the source code folder
npm run install-host -- --unpacked /path/to/application-filler-extension    # the folder you loaded in the browser
```

If you installed the extension from Microsoft Edge Add-ons instead, give its ID (shown on `edge://extensions`):

```sh
npm run install-host -- --extension-id <extension id>
```

Restart the browser, open the extension's options, choose **My Claude subscription**, and click **Test connection**. Run the installer again if you move either folder.

To remove the helper, delete `com.applicationfiller.claude.json` from the `NativeMessagingHosts` folder of each browser (on macOS, under `~/Library/Application Support/Google/Chrome/` and `~/Library/Application Support/Microsoft Edge/`; on Linux, under `~/.config/google-chrome/` and `~/.config/microsoft-edge/`).

## Install

```sh
npm install
npm run build          # builds the extension into dist/
npm run install-host -- --unpacked dist   # subscription mode only: registers the local Claude Code helper with Chrome and Edge
```

The helper only accepts requests from the extension IDs you give it. An unpacked extension's ID comes from the folder you load it from, so pass that folder with `--unpacked <folder>` (`dist/` here, or wherever you unzipped a release), and **run the installer again if you move the folder**. For a store build, such as one from Microsoft Edge Add-ons, add its ID: `npm run install-host -- --extension-id <extension id>`.

Then in Chrome:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `dist/` folder.
3. Restart Chrome once if you ran `install-host`.
4. Open the extension's options. Choose **Anthropic API key** (the default) and save your key, or **My Claude subscription**, then click **Test connection**. Read what is sent to Claude, and to whom, and click **Allow sending to Claude**: nothing is sent before that. To use the extension without Claude, turn on **Don't send anything to Claude** instead; Fill then fills simple fields only, and you type your profile in yourself.
5. Upload your CV (PDF, DOCX or text), check the extracted profile, and fill in the extra answers.

On an application page, click the extension icon, then **Fill this application**. The first time on a site, Chrome asks for access to that site and to the common applicant tracking systems (needed when the form is embedded from one); decline and only the page itself is filled. Review every field before you submit.

## How the subscription mode works

A Chrome extension can't start programs, so `npm run install-host` registers a small [native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) helper (`native-host/`). When the extension needs Claude, Chrome starts the helper, which runs `claude -p` with all tools disabled (a PDF CV is sent inside the request, never read from disk) and with `ANTHROPIC_API_KEY` removed, so the request uses your Claude Code login. This is for your own use on your own computer; don't use it to share your subscription with other people.

## Privacy

- Your profile, CV and answers are stored only in this browser (`chrome.storage.local`).
- Answer memory never stores ID numbers, passwords, bank or card details, dates of birth, or answers to demographic questions.
- They're sent to Claude when you read a CV, fill a page, or ask for a draft, and nowhere else, and only after you allowed it in Settings (or the popup). **Don't send anything to Claude** in Settings stops all of it. A draft request also sends the question and the visible job posting text of the page (up to about 8,000 characters).
- The Claude Code helper runs Claude with every tool turned off: it can't read, write or run anything on your computer. Your CV goes inside the request.
- The review panel and field card are closed to the job site's scripts and only react to your own clicks.
- Settings has an **Activity** list of what was shared and where (CVs read, pages filled, drafts written), kept only in this browser and clearable.
- There is no Application Filler server and no analytics. Fonts and icons ship with the extension.
- Full privacy policy: https://benpfeffer-bot.github.io/application-filler/
- The extension has no access to any website at install. It asks for a site, and for the common applicant tracking systems, when you click Fill or turn the field list on for that site in the popup; turning the list off gives the access back. Without that access, Fill still fills the page itself. On sites where the list runs, it holds no profile data in the page: each click into a blank field asks for that one field's values.

## Development

```sh
npm run guard          # typecheck + unit tests + build
npm run bench          # fill accuracy on the training forms (prints one number)
npm run bench:holdout  # accuracy on forms the improvement loop never sees
npm run bench:oracle   # scorer sanity check, must print 100.00
npm run bench:memory   # answer memory: learn on one form, reuse on another
npm run bench:undo     # every field restored by "Undo all", panel shown
npm run bench:drafts   # open-answer drafts scored 0-3 (limit, job-specific, grounded)
npm run bench:suggest  # the card under a focused field offers and fills the CV value; silent when the site is off
node scripts/make-icons.mjs  # re-render public/icons/*.png after editing the SVGs
```

The benchmark loads the built extension into headless Chromium, imports three synthetic CVs (`bench/fixtures/cvs/`) and fills ATS-style forms (`bench/fixtures/forms/`). Claude responses are cached in `bench/.cache-host/`, so unchanged code scores identically and costs nothing. Use `--backend api` (with `ANTHROPIC_API_KEY` in `.env`) to benchmark the API-key backend instead.

## Project layout

| Path | What |
|---|---|
| `src/core/` | Pure logic: profile schema, field extraction, rules, LLM matching, filling, frame policy |
| `src/llm/` | Claude backends: subscription (native helper) and API key |
| `src/background.ts`, `src/content.ts` | Extension service worker and injected fill script |
| `src/popup/`, `src/options/`, `src/ui/` | Extension UI: popup, settings, review panel, inline field card |
| `public/` | Icons and bundled fonts (SIL OFL, licenses included) |
| `native-host/` | Native messaging helper and installer |
| `bench/` | Fill-accuracy benchmark |
| `tests/` | Unit tests (vitest + jsdom) |

## Licence

Licence: MIT. See [LICENSE](LICENSE).
