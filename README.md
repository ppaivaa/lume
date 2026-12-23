# Lume

Lume alerts you to three things, every morning:

- **New papers** in your research topics (the ones you choose and, if you like, the main areas of your profile).
- **Citations** of your work, showing the citing paper and which of your papers it cites.
- **Conferences and workshops** in your field, with their submission deadlines.

It runs on iPhone and Mac as an app (an installable web app), with push notifications. A daily GitHub Actions job does the search and sends the alerts, so there is no server and nothing to pay. The app is in English, with Portuguese available in Settings.

**Open:** https://ppaivaa.github.io/lume/

## Install

- **iPhone or iPad:** open the address in **Safari**, tap Share › **Add to Home Screen**, and open Lume from its icon. Notifications only work this way.
- **Mac:** in **Safari**, File › **Add to Dock**.

## Set up (once)

The app is public and empty; your settings, results and daily job live in a private repository of yours.

1. **App:** a copy of this repository named `lume`, with Settings › Pages › *Deploy from a branch* › `main` and `/ (root)`. Skip this if you use an app that is already online: then create the private repository in the next step and write its name in Settings › GitHub.
2. **Private repository:** create one named `lume-data`, **private**. Put in it `template/.github/workflows/update.yml` (at the same path without `template/`), `conferences.json`, a `config.json` with `{}` and a `library.json` with `{"sections":[],"items":[]}`. If the app is not in your account, add the Actions variable `LUME_APP` with its repository (`owner/lume`).
3. **OpenAlex key** (free, recommended): sign up at https://openalex.org/signup, copy the key from https://openalex.org/settings/api-key and save it in `lume-data`, Settings › Secrets and variables › Actions, as `OPENALEX_API_KEY`.
4. **Token for the app:** GitHub › Settings › Developer settings › Personal access tokens › **Fine-grained tokens** › Generate new token.
   - Repository access: **Only select repositories** › `lume-data`.
   - Permissions › Repository permissions › **Contents: Read and write** and **Actions: Read and write**.
5. In Lume, open **Settings**: enter your **ORCID** and tap **Analyse**. Lume suggests topics and conference keywords from your own papers; tap the ones to keep and add your own. Paste the token and tap **Save and check now**. The first check takes 1 to 2 minutes.
6. Still in Settings, tap **Turn on notifications**. Do this on each device (iPhone and Mac).

The first check only records what already exists, so you are not flooded with alerts. After that, you only hear about what is new.

## How it works

Settings, results and devices are in the private repository; the rest is here.

| Part | Files |
|---|---|
| App (iPhone and Mac) | `index.html`, `sw.js`, `manifest.webmanifest` |
| Your settings | `config.json` (edited by the app) |
| Results | `data/feed.json` (written by the daily job) |
| Devices with notifications | `data/devices/*.json`, encrypted |
| More results | `data/citers.json`, `data/contexts.json`, `data/months/`, `data/lume.ics` (written by the daily job) |
| Daily job | `template/.github/workflows/update.yml` (runs in the private repository), `scripts/update.mjs` and `scripts/extras-job.mjs` |

- **Papers:** OpenAlex, searching titles and abstracts, published in the last 7 days (adjustable). Your own papers are left out.
- **Citations:** your ORCID leads to your OpenAlex profile. Google Scholar has no public access, so it is not used. Self-citations are marked and do not trigger alerts.
- **Topic suggestions:** the keywords and topics of your papers in OpenAlex, plus the keywords on your ORCID record.
- **Conferences:** four sources, read by the daily job. (1) The main meetings of the field, in `conferences.json`: the job reads the site of each one every week for changed dates and new deadlines, and looks for the next edition once a month; if a site cannot be read, the last known dates stay. (2) World Wide (world-wide.org) and the EuChemS calendar, only what is about computational chemistry, enzymes, protein design or plastics. (3) WikiCFP and (4) ConfIDent, only events whose title belongs to the field or matches a keyword. The same event listed twice appears once. Events → **Add a conference** adds one by its website. Each event can go to Calendar with an alert 7 days before the deadline.
- **Relevance:** every paper gets a 0–100% match with your work, by comparing its title and abstract with those of your own papers, as a whole and with the three most similar ones. 50% means a bit over half as similar to your work as your own papers usually are to each other (`scripts/score.mjs`, shared by the daily job and the app). "More like this" and "Less like this" on a paper tune it; "Not my paper" (Citations → Your papers) drops a paper wrongly attached to your profile. "To read" on Today shows only the closest unread papers. Papers can be sorted by relevance, and alerts can skip papers below a threshold.
- **Related to your work:** new papers (last 30 days) that cite the same literature as your papers do, kept when their text is also close to yours.
- **Graphical abstracts:** for the closest papers, the job reads the picture the publisher page offers for link previews; covers and logos are dropped. Some publishers refuse automated visits, so not every paper has one.
- **Who cited each paper:** Citations → Your papers, tap a paper to see every work that cites it.
- **Reading list:** "Read later" on a paper copies it to the Reading tab, so it stays after the paper leaves the daily feed. You can also search any paper (title, DOI or words, via OpenAlex) and add it. The list is kept in `library.json` in your repository, so all your devices share it (needs the GitHub token on each device).
- **Archive:** archived papers are in Papers → Archived, where you can restore them. Closing Settings saves your changes.
- **Themes:** in Settings → Theme. Editorial (default: paper colours, serif titles), Classic (cards), Bold (large type and high contrast) and four where each topic has its colour: Bold cards (Bold with a coloured tab), Colour (tinted cards), Vivid (solid blocks) and Index (cards with a coloured tab, on black). All have the same buttons in the same places. Each theme can have its own main colour and background; an automatic background goes light or dark with the device. Citations and the reading list take the topic closest to their words (`scripts/topics.mjs`). The fonts in `fonts/` (Source Serif 4, IBM Plex Sans, Atkinson Hyperlegible, Schibsted Grotesk, Rubik) are under the SIL Open Font License.
- **PDF and "why this paper":** a PDF button when OpenAlex knows a free copy (Unpaywall data), and the shared words that make a paper close to your work.
- **Notes, tags and BibTeX:** papers in the reading list can carry a private note (see Privacy) and tags; Reading → Export BibTeX writes the list (or one tag) as a .bib file.
- **Following:** add people or institutions in Settings; their new papers appear whatever the topic. To follow a paper, open it and tap *Alert me when it's cited*: papers that start citing it appear in Papers, with an alert of their own (`scripts/papers.mjs`).
- **References and similar papers:** beside "Cited by" on any paper, from OpenAlex, with a button to save each one to the reading list.
- **Uploads:** Zenodo, Figshare and similar repositories take anything, so what they have appears only with a match of 40% or more. The same paper under two records appears once.
- **Preprints:** your own preprints, and any preprint you mark with *Alert me when it's published*, are checked every day for a journal version.
- **Notifications:** every day, or one weekly digest on the day you choose (citations can still arrive right away).
- **Zotero:** with your Zotero user ID and an API key (zotero.org/settings/keys, write access), any paper can be sent to your library, optionally into one collection.
- **Search and keyboard:** the magnifier (or `/` on a Mac) searches everything already in Lume, including your notes, on the device and offline. On a Mac, `j`/`k` move through a list, `s` saves, `e` archives, `o` opens the paper, `r` refreshes, `1`–`5` switch tabs and `?` shows them all.
- **Who cites you most:** Citations → Most often lists the people and institutions with two or more papers citing yours, over all years, with a Follow button. Self-citations are left out and co-authors are hidden unless you ask for them.
- **Retractions:** every day the job checks your papers, everything they cite and your reading list against the retractions OpenAlex knows (from Retraction Watch), links the notice through Crossref and sends an alert for new ones.
- **Month in review:** `month.html` shows new citations, who made them and the closest papers of a month, ready to share or print. It is made only from the public feed; the reading list and your notes never enter it. An alert with last month's page arrives at the start of each month.
- **How they cite you:** the sentence in which a paper cites yours, from Semantic Scholar and, for open-access papers, from the full text in Europe PMC. Not every paper has one, and both sources are slow, so they fill in over several days. Semantic Scholar often refuses requests without a key; a free one (semanticscholar.org/product/api), saved as the secret `SEMANTIC_SCHOLAR_KEY`, is optional.
- **Versions:** a preprint and its article, or two editions of a journal, are one paper: in your papers, among those who cite you and in the counts.
- **When something needs attention:** Today shows a notice if the daily search stops, papers or citations could not be read, or an alert did not reach a device (`scripts/health.mjs`). With the expiry date of your token in Settings, Lume also reminds you two weeks and three days before.
- **Calendar:** Events → Subscribe adds `data/lume.ics` to any calendar app, with conferences and submission deadlines that update by themselves.
- The job runs every morning, from 05:00 Lisbon time (GitHub often starts scheduled jobs hours late, so there is an attempt every hour and the first one after 05:00 does the search), whenever you change the settings, the first time you open the app after 07:00 if there was no search yet that day, and when you tap **Check for news now**.

## Privacy

The code is public, because free GitHub Pages needs that. Your data is not: settings, reading list, results and the daily job are in your private repository, and open only on devices that have your token. The notification keys are made by the first search and kept there, in `data/keys.json`, so never make that repository public.

The token stays on the device where you paste it. What you read, archive, save and dismiss is shared by your devices through `state.json` in the private repository. Your notes stay on the device where you write them, unless you set a **notes password** in Settings. Then they are encrypted on the device (AES-GCM, key from the password with PBKDF2) before they are saved, and your other devices open them with the same password. Nobody can recover a forgotten password.

The calendar is added as a file instead of a subscription, and the month in review can be printed or saved as PDF but has no link to share, since both would need a public address.

## Tests

```
cd scripts && npm ci && node --test
```
