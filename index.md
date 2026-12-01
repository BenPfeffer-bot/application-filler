---
title: Application Filler privacy policy
---

# Application Filler: Privacy Policy

**Effective date:** 1 December 2026
**Who publishes it:** the maintainer of Application Filler, https://github.com/BenPfeffer-bot/application-filler
**Contact:** lesgamesplay@gmail.com

This policy covers the Application Filler browser extension, whether you install it from Microsoft Edge Add-ons or load the zip from the project's GitHub releases in Chrome or Edge. Both are the same extension and handle data the same way.

## In short

- Application Filler keeps your CV, profile, saved answers and settings **in your browser, on your computer**.
- It has **no server of its own**. Nothing is sent to the developer. There are no analytics, ads or trackers.
- It sends data to **Anthropic** (the company that makes the Claude AI model) **only after you allow it once in Settings, and then only when you ask**: when you read your CV, click Fill, or ask for a draft. It goes under **your own** Anthropic account: your own API key, or Claude Code signed in on your own computer.
- It **never submits** an application. It fills fields for you to check, and you press Submit yourself.
- Your data is **not sold**, not shared for advertising, and not used for anything except filling your own applications.
- **Settings → Privacy → Delete all data** removes everything the extension keeps.

## 1. What the extension stores on your computer

Everything below is kept in the browser's local extension storage, on this computer and in this browser profile only. It is not synced to your other devices. Web pages cannot read it: only the extension's own pages and background process can.

| Data | Why it is kept |
|---|---|
| Your CV file (name, type and contents) | To read it into your profile, and to attach it to an application's CV upload field when you click Fill |
| Your profile, as read from your CV (name, contact details, location, work history, education, skills, links), with any edits you make | To fill application fields |
| Your saved answers: answers you type in Settings, and answers you give on application forms if you allow it (by default it asks you first). Each learned answer records the website it came from | To reuse your own answers on later applications |
| Questions you asked it never to remember | To respect that choice |
| Saved details: extra addresses, emails, phone numbers and name variants you add | To offer them in the field list |
| Your settings: how to reach Claude, whether to share your GPA, how skill years are counted, sites where the field list is on or off | To work the way you chose |
| Your Anthropic API key, only if you choose API-key mode | To call Claude with your own account |
| An activity record: the date, the website (or CV file name), what the extension did and what was sent to Claude. Field-list entries record the field and the kind of value, never the value itself. Only the latest 200 entries are kept | So you can see what was shared and where |

**Never remembered from forms:** passwords, ID, passport, tax and licence numbers, bank and card details, dates of birth, demographic and self-identification answers, and long written answers.

Your API key is stored as plain text in the browser's extension storage, like the rest of this data. It is protected by your computer account and browser profile, not by a separate password.

## 2. What is sent, to whom, and when

The extension sends data only when you take one of these actions:

| Your action | What is sent to Anthropic |
|---|---|
| **Read my CV** (Settings) | Your CV file |
| **Fill** (the toolbar button, or "Fill whole form" in the field list) | Your profile, facts worked out from it (years of experience, years per skill), your saved answers, the form's remaining questions and options, today's date, the page title, and the start of the page's text (up to about 1,500 characters, used to know where the job is and which currency it pays in) |
| **Draft** an answer to an open question | Your profile, your saved answers, the question and its length limit, the page title and the job posting text (up to about 8,000 characters) |
| **Test connection** (subscription mode) | A version check only, with no personal data |

Nothing is sent to Anthropic before you click **Allow sending to Claude** in Settings (or the popup), which first shows what is sent and to whom. Switching between API-key and subscription mode asks again. If you turn on **Don't send anything to Claude**, withdraw your consent, or set up no way to reach Claude, nothing is sent to Anthropic; Fill then uses only simple matching on your computer.

How it reaches Anthropic depends on the mode you choose in Settings:

- **API-key mode:** directly from your browser to Anthropic's API at `https://api.anthropic.com`, encrypted over HTTPS, with your own API key and billed to your Anthropic account.
- **Subscription mode (optional helper, unofficial):** not endorsed by Anthropic, whose terms ask apps to use an API key. It goes to a small helper program you install yourself on your own Mac or Linux computer. The browser passes the request to it locally. The helper runs Claude Code on the same computer, which sends it to Anthropic under the Claude account you signed in to Claude Code with. For these requests the helper turns off all of Claude Code's tools, extensions (MCP servers), user settings and saved sessions, refuses requests over 4 MB, and deletes its temporary working folder afterwards. Only the Application Filler extension IDs you allowed when installing the helper can start it.

**On the job site itself:** when you click Fill, the extension types values from your profile and answers into the application form on the page, and may attach your CV to the form's upload field. It never presses Submit, Next or Save, so nothing reaches the employer until you submit the form yourself. The field list (on sites you have given access to) shows your saved values in the extension's own frame, which the page's scripts cannot read, and puts a value into the field only when you pick it. The field list never contacts Anthropic.

**Nothing goes to the developer.** The extension has no developer server and contains no analytics, crash reporting or advertising code.

## 3. Third parties

- **Anthropic, PBC** receives the data listed in section 2, under your own Anthropic account (API key or Claude Code login), to produce the answers. Anthropic's handling is governed by its own terms and privacy policy: https://www.anthropic.com/legal/privacy, https://www.anthropic.com/legal/commercial-terms (API keys), https://www.anthropic.com/legal/consumer-terms (Claude accounts).
- **The job site** you are on receives what is in its form only when you submit it yourself.
- **The store or download site** (Microsoft Edge Add-ons, or GitHub for a release download) handles the installation itself under its own terms; the extension sends them nothing.
- No one else. The developer does not sell, rent, broker or share your data.

## 4. Your controls: see, change, stop and delete

- **See what was sent:** Settings → **Activity** lists each CV read, fill, draft and field-list use, with the site and what was sent to Claude.
- **Stop sending to Anthropic:** sending happens only after you allowed it, and only when you click Read my CV, Fill or Draft. To make sure nothing can be sent, turn on **Don't send anything to Claude** in Settings → Connect to Claude, or click **Withdraw** next to your consent.
- **Change or delete parts:** in Settings you can clear the activity record (**Clear activity**), remove your API key (empty the field and save), remove saved answers and saved details one by one, tell it never to remember a question, replace your CV, and edit your profile.
- **Site access:** the extension has no access to any website when installed. It asks for a site when you click Fill there or turn the field list on for it. Turning the field list off for a site gives that access back. You can also remove access in the browser's extension settings.
- **Delete everything:** Settings → Privacy → **Delete all data**, then confirm. It deletes your API key, CV, profile, answers, saved details, site settings, activity and your consent, and gives back all the site access you allowed. It cannot be undone.
- **Uninstall:** removing the extension from your browser also deletes all of its stored data.
- Data already sent to Anthropic is kept according to Anthropic's policies for your account, not by this extension.

## 5. Permissions and why

| Permission | Why |
|---|---|
| Storage | Keep your CV, profile, answers and settings on your computer |
| Active tab, scripting | When you click Fill, read the form on the current tab and fill it with the extension's own packaged script |
| Native messaging | Talk to the optional subscription helper on your computer. Unused in API-key mode |
| Access to `api.anthropic.com` | Send requests to Claude in API-key mode. The only site the extension can reach at install |
| Optional access to other sites, asked at the moment you click | Fill forms embedded from the same site or from common applicant tracking systems (Greenhouse, Lever, Workday, Ashby, SmartRecruiters and others), and show the field list on sites you choose. If you refuse, Fill still fills the page itself |

## 6. Our commitments

- Data is used only to fill in, and draft answers for, the job applications you choose.
- Data is transferred only to Anthropic, at your request and under your own account, to produce those answers.
- Data is not sold, not used or transferred for advertising, not brokered, and not used to decide creditworthiness or for lending.
- No person reads your data: the developer never receives it.

## 7. Children

Application Filler is meant for adults applying for jobs and is not directed at children.

## 8. Changes

If the extension starts handling data differently, this policy will be updated before that version is released, the change will be described in the release notes on GitHub, and the extension's own Privacy section will say so. The effective date above shows the latest version.

## 9. Contact

Questions or requests: lesgamesplay@gmail.com
