# Repository privacy

This repository is intended for public distribution. Store real configuration in the ignored `private/` directory and keep all personal data outside tracked content. Commit only generic configuration examples.

- Never commit actual company lists, ATS mappings, credentials, personal criteria, personal paths, collected jobs or scan results. Keep this information out of source, tests, documentation, comments, fixtures, Git history, commit messages, pull requests and issues.
- Use synthetic test fixtures. Extend `.gitignore` when introducing a new private or generated file type.
- Stage intended public files explicitly. Never use `git add -f` for ignored private files.
- Run `npm run check:git` and review the staged content before every commit and push. Never bypass or disable privacy checks. Stop and report suspected exposure without repeating sensitive values.
- Never rewrite history or make the repository public without explicit owner approval.
