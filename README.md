# Career Scanner

Career Scanner collects public job postings and tracks what changed. Run it locally, then use the JSON output for an LLM morning briefing or a web dashboard.

## Get started

Install Node.js 26.13.1. No dependency installation is needed. From the project directory, copy the examples to the ignored `private/` folder. Before running the scanner, replace the fictional companies and enable the entries you want to scan.

```powershell
New-Item -ItemType Directory -Force private
Copy-Item examples/config.example.json private/config.json
Copy-Item examples/companies.example.json private/companies.json
Copy-Item examples/criteria.example.json private/criteria.json
```

Run `npm start` from the project directory. The example configuration writes to `private/output/`. Change `outputDir` in `private/config.json` to use another folder.

| File | Contents |
| --- | --- |
| `jobs.json` | Stored postings, plain-text descriptions, links and current status |
| `changes.json` | New, changed, removed and reactivated postings from the latest run |
| `scan-report.json` | Scan status, counts and errors per company |

## Add companies with an LLM

Give a browsing-capable LLM the official career URLs, the generic company example, and the adapter reference below. Use a tool with local workspace access to update `private/companies.json` directly, or ask for JSON entries you can review and paste.

```text
Add the companies listed below to private/companies.json. Use
examples/companies.example.json and the README adapter reference.

Check each official careers page and verify which public job board it uses.
Use the adapter fields that match that board. Match existing entries by
company domain and preserve their IDs. Keep all other entries intact.

Test each proposed entry with a separate config and output directory.
Check the company, total count, all pages, job IDs, titles, links, and
descriptions. Verify any empty board separately. Enable an entry only
after a complete scan. If you cannot verify it, leave it disabled and
explain the blocker. Keep the company list and scan results local.

Career page URLs:
- [paste official careers URL here]
```

**Workday:** Bot protection often blocks public job searches or detail requests, even at low request rates. Treat Workday as generally unsuitable for unattended scans. Enable an individual board only after a complete test scan.

## Schedule a morning briefing

Schedule the local scan with Windows Task Scheduler or cron, for example at 06:30. Run your LLM analysis after the scan publishes its report. With separate schedules, a 07:00 analysis can check for fresh output and retry if the new scan is still running or syncing.

Give the analysis the three output files and your search preferences. `examples/criteria.example.json` is a fully optional template for keywords, locations, and workplace preferences. If you want to make use of it, save your values in `private/criteria.json`. The scanner uses the configuration and company list. The downstream workflow uses the criteria to rank active jobs, explain matches, and summarize changes. It can write a morning briefing or update a web dashboard.

Check that `completedAt` belongs to the expected run and that all three files have the same `scanId`. Flag incomplete company results so the briefing can distinguish older stored jobs from fresh observations.

## Keep your data private

Keep actual company lists, search criteria, scan outputs, and private dashboard data out of Git. Use generic examples and synthetic test data in the repository. When using a hosted model or dashboard, choose which data to share and who can access the result.

Run `npm run setup:hooks` once per clone and `npm run check:git` before committing or pushing. Personal mode compares staged content with local company data, paths, and criteria. Enable it with `git config --local career-scanner.privacyMode personal`. Contributors without private files can use `npm run check:git -- --generic`.

## Reference

### Configuration

Keep company IDs unique and stable. Entries use `id`, `name`, `domain`, `careerPageUrl`, `ats`, and the fields required by the adapter. Legacy entries with a provider slug can receive a derived ID and default to enabled. The scanner can import a previous local Ashby snapshot when companies match by name.

`outputDir` can be absolute or relative to the configuration directory. The scanner creates it. Settings also include `concurrency` (default 3), `timeoutMs` (default 30000), and `retries` (default 2). Override the configuration directory with `--config-dir` or `CAREER_SCANNER_CONFIG_DIR`. To load an optional private environment file, use `node --env-file=private/.env src/scanner.mjs`.

### Adapters

| ATS | Board identifier and options |
| --- | --- |
| Ashby | Board slug from the Ashby jobs URL |
| Greenhouse | Board token from the Greenhouse jobs URL |
| Lever | Site name, with optional `region: "eu"` for EU boards |
| Personio | Personio subdomain, optional `region: "com"` or `"de"`, and optional two-letter `language`. An explicit HTTPS XML `endpoint` can replace the slug. |
| Phenom | Site reference as `slug` and an official regional careers URL in `providerPortal` or `careerPageUrl` |
| SmartRecruiters | Company identifier used in the public Posting API |
| Workable | Public account slug and optional exact `boardName` |
| Workday | Public `myworkdayjobs.com` board URL in `providerPortal` or `careerPageUrl`. Bot protection often prevents a complete scan. |
| Eightfold | Public `eightfold.ai/careers` URL with its tenant `domain` query parameter matching the company `domain`. Search filters in the URL are preserved. |
| Recruitee | Company subdomain and optional exact `boardName`, using the public formatted XML offers feed |
| Atom | HTTPS `endpoint` for a complete vacancy feed and its exact channel title as `boardName` |
| Comeet | Public hosted careers page URL and exact company name as `boardName` |
| Dayforce | Public hosted candidate portal URL in `providerPortal` or `careerPageUrl` |
| d.vinci | Public career page in `careerPageUrl`, its same-origin JSON vacancy list in `endpoint`, and the hosted publication portal in `providerPortal`. Add official subsidiary portal URLs in `publicationPortals` when needed. |
| Oracle Recruiting | Public Oracle Candidate Experience site URL in `providerPortal` or `careerPageUrl`, with optional `oracleAllowOneMissing` |
| rexx | Official listing URL and its advertised Atom feed as HTTPS `endpoint` |
| Taleo | Public career section URL and its numeric portal identifier as `slug` |
| HTML board | Public listing URL and an `htmlBoard` object selecting the list, job links and detail format |
| HTML toggles | Public careers page and `togglesSection` naming its job section ID |
| SAP SuccessFactors | Official German-language public search URL in `providerPortal` or `careerPageUrl` |

For a confirmed Oracle board that reports exactly one more job than it publishes, set `oracleAllowOneMissing: true` on that company. The ascending and descending searches must return the same IDs and titles. A separate `oracleSkipUnpublishedDescriptions: true` setting skips matching public detail records whose description fields are explicitly empty. Missing fields or failed requests still fail the scan. Both settings update validated jobs and preserve absent records. The scan report flags any gap and sets the company's `complete` field to false.

An HTML board selects its listing with `section: {tag, attribute, value}`, uses `item: {tag, attribute, value, urlAttribute}` to read job links under `linkPrefix`, and reads JobPosting data on the detail page. A site with descriptions in plain HTML can set `detailSection: {tag, attribute, value}`. For sites without a site-name tag, `application: {baseUrl, postingParam, applicationParam}` independently checks the posting ID against the published application link. Use `singleCount` to validate a single page against its displayed total, or `countClass` to validate paginated ranges. HTML toggle boards require a one-to-one match between the published role buttons and their description panels. The SuccessFactors adapter verifies the published range and total across pages and resolves duplicate responsive markup by posting ID.

### Scan behavior

By default, complete company snapshots update the dataset. A complete empty board can remove all its previously active jobs. A failed or partial scan preserves the affected company's stored jobs. On an unchanged observation, only the last-observed timestamp advances. Removed records remain available and can be reactivated. Companies absent from the configuration or disabled retain their stored records.

Job IDs include the company ID, ATS and the provider's posting ID. Keep the company ID stable when changing ATS. The new ATS starts a separate job namespace and earlier records are retained. The scanner cannot infer equivalence across ATS providers. Descriptions are stored as plain text in `descriptionText`. Media-only descriptions can have a null text value.

Transient HTTP errors and rate limits receive limited retries. A Retry-After exceeding two minutes ends the company scan so other work can continue. A partial or failed scan returns a nonzero exit code and still writes a report when output is available.

The scanner locks its output directory, prepares all three files, replaces them individually and publishes the report last. Read the report before and after the other files and accept the set only when all scan IDs match. Synchronization may briefly deliver different versions of the files. If a run crashes, check for a running scanner and review staged files and backups in `.scanner-lock` before clearing that directory and rerunning.

Each output includes `schemaVersion`, `scanId`, `startedAt`, and `completedAt`. Workplace labels alone cannot establish country-specific remote eligibility. Ashby excludes direct-link-only entries. Verify empty results independently when a provider can return an empty board for an invalid identifier.

### Contributing

Run `npm test` to exercise the scanner with synthetic data. To add an adapter, register it in `src/scanner.mjs` and add its file to the allowlist in `scripts/check-git-index.mjs`. Collect each posting once and fail on incomplete pages or missing details.

### Git identity before publishing

Git records author and committer names and email addresses in each commit. Before sharing a repository, review both fields across its history with `git log --all --format=fuller`. For future commits, set `git config --local user.email` to your GitHub-provided noreply address and set `git config --local user.name` to the name you intend to publish. [GitHub email settings](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)

If existing commits contain private identity details, coordinate a history rewrite with the repository owner and anyone using the affected branches. Replace both author and committer metadata, verify the rewritten history and file contents, and update the affected remote refs using `git push --force-with-lease` for the rewritten branches. Commit IDs change, and existing clones or cached copies can retain the original metadata.

License: MIT.
