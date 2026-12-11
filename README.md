# Career Scanner

Career Scanner collects public job postings, normalizes them, and keeps a local history of listing changes. It uses Node.js built-ins and JSON files.

## Setup

Install Node.js 26.13.1. No dependency installation is needed. From the project directory, copy the examples into the ignored `private/` directory.

```powershell
New-Item -ItemType Directory -Force private
Copy-Item examples/config.example.json private/config.json
Copy-Item examples/companies.example.json private/companies.json
Copy-Item examples/criteria.example.json private/criteria.json
npm start
npm test
```

Set `outputDir` in `private/config.json` to an absolute path or a path relative to the private configuration directory. The scanner creates the directory. Use a folder synchronized by Google Drive for Desktop if desired. Set `concurrency` (default 3), `timeoutMs` (default 30000) and `retries` (default 2) to tune requests. Use `--config-dir` or the optional `CAREER_SCANNER_CONFIG_DIR` environment variable to override the default. The shell can set the variable directly. Node can also load an optional private environment file via `node --env-file=private/.env src/scanner.mjs`.

The criteria example is for an external job search consumer. The scanner reads only the settings file and the company list.

Replace the fictional entries in `companies.json` with local company records. Set a stable unique `id`, a `name`, a `domain`, a `careerPageUrl`, an `ats`, the provider's `slug`, and `enabled: true`. Keep the ID stable when changing labels. Legacy name/ATS/slug records receive a derived ID and default to enabled. On first run, the scanner imports the earlier local Ashby snapshot when it can match a company by name.

| ATS | Board identifier and options |
| --- | --- |
| Ashby | Board slug from the Ashby jobs URL |
| Greenhouse | Board token from the Greenhouse jobs URL |
| Lever | Site name, with optional `region: "eu"` for EU boards |
| Personio | Personio subdomain, optional `region: "com"` or `"de"`, and optional two-letter `language`. An explicit HTTPS XML `endpoint` can replace the slug. |
| Phenom | Site reference as `slug` and an official regional careers URL in `providerPortal` or `careerPageUrl` |
| SmartRecruiters | Company identifier used in the public Posting API |
| Workable | Public account slug and optional exact `boardName` |
| Workday | Public `myworkdayjobs.com` board URL in `providerPortal` or `careerPageUrl` |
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

Adapters are covered by synthetic tests. Workday uses serially paced requests and requires a complete, stable listing and matching detail records. A portal that rate-limits the public listing or details remains unsuitable for unattended scans until a complete scan succeeds. Comeet reads descriptions embedded in the public hosted careers page. A changed page format fails the scan and preserves the previous snapshot.

Phenom checks the result total, job identifiers and full detail responses before publishing a snapshot. Empty results require independent verification because an incorrect site reference can return an empty list. A search exceeding the provider's 10,000-result window is treated as incomplete.

Dayforce uses the anonymous session issued by its public candidate portal. Oracle Recruiting verifies the site and listed total before loading details. rexx checks the feed against the visible posting links, and Taleo checks the list against the public career page's displayed count. These adapters require matching details before updating the snapshot.

For a confirmed Oracle board that reports exactly one more job than it publishes, set `oracleAllowOneMissing: true` on that company. The ascending and descending searches must return the same IDs and titles. A separate `oracleSkipUnpublishedDescriptions: true` setting skips matching public detail records whose description fields are explicitly empty. Missing fields or failed requests still fail the scan. Both settings update validated jobs and preserve absent records. The scan report flags any gap and sets the company's `complete` field to false.

An HTML board selects its listing with `section: {tag, attribute, value}`, uses `item: {tag, attribute, value, urlAttribute}` to read job links under `linkPrefix`, and reads JobPosting data on the detail page. A site with descriptions in plain HTML can set `detailSection: {tag, attribute, value}`. For sites without a site-name tag, `application: {baseUrl, postingParam, applicationParam}` independently checks the posting ID against the published application link. Use `singleCount` to validate a single page against its displayed total, or `countClass` to validate paginated ranges. HTML toggle boards require a one-to-one match between the published role buttons and their description panels. The SuccessFactors adapter verifies the published range and total across pages and resolves duplicate responsive markup by posting ID.

## Outputs and change detection

Each file includes `schemaVersion`, `scanId`, `startedAt`, and `completedAt`.

- `jobs.json` holds normalized postings with stable IDs, descriptions, source details, content hashes, lifecycle dates and statuses. Unknown scalar values are generally `null`. Unknown workplace type is `"unknown"`.
- `changes.json` contains arrays of full job records for `new`, `changed`, `removed` and `reactivated` events.
- `scan-report.json` contains run totals, unchanged counts, and each company's status, snapshot completeness and errors.

By default, complete company snapshots update the dataset. A complete empty board can remove all its previously active jobs. A failed or partial scan preserves the affected company's stored jobs. On an unchanged observation, only the last-observed timestamp advances. Removed records remain available and can be reactivated. Companies absent from the configuration or disabled retain their stored records.

Job IDs include the company ID, ATS and the provider's posting ID. Keep the company ID stable when changing ATS. The new ATS starts a separate job namespace and earlier records are retained. The scanner cannot infer equivalence across ATS providers. A published media-only description can have HTML and a null text value.

Transient HTTP errors and rate limits receive limited retries. A Retry-After exceeding two minutes ends the company scan so other work can continue. A partial or failed scan returns a nonzero exit code and still writes a report when output is available.

The scanner locks its output directory, prepares all three files, replaces them individually and publishes the report last. Read the report before and after the other files and accept the set only when all scan IDs match. Synchronization may briefly deliver different versions of the files. If a run crashes, check for a running scanner and review staged files and backups in `.scanner-lock` before clearing that directory and rerunning.

## Extending the scanner

Add an adapter under `src/adapters/` and register it in `src/scanner.mjs`. An adapter receives a company record, the shared request function, and a callback for mapped jobs. Collect each posting once and throw on unexpected shape, missing details or incomplete pagination. Add synthetic fixtures with Node's test runner. When adding a public source file, update the path list in `scripts/check-git-index.mjs`.

## Privacy and limitations

Keep real configuration and job search criteria under the ignored `private/` directory. Git also ignores generated output filenames. Run `npm run setup:hooks` once per clone, and run `npm run check:git` before committing or pushing. Contributors without private files can use `npm run check:git -- --generic`. Generic mode examines staged paths, example values and recognizable sensitive content.

On a personal checkout, set `git config --local career-scanner.privacyMode personal`. The check then requires valid local company domains and settings, even if the private directory has been moved or deleted. It compares staged content with local company domains, ATS mappings, paths and search criteria. Review staged source for context before committing. Hooks can be bypassed and pattern checks have limits. The scanner uses public feeds and requires no API keys. Treat stored HTML as untrusted when rendering it.

Field coverage depends on the provider and what the employer publishes. Workplace fields do not establish country-specific remote eligibility. Missing description data can make a scan incomplete. Ashby direct-link-only entries are excluded. Personio requires an enabled XML feed, and its creation timestamp is retained as source metadata. A SmartRecruiters board that returns a valid empty result is indistinguishable from an unknown identifier that returns the same response, so validate board identifiers before use. Paginated feeds can change during a scan.

License: MIT. Confirm the copyright holder before public release.
