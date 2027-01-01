# Prozo Case Study 2 — Wagesheet vs PF / ESIC ECR

Vendor agencies send a monthly wagesheet plus two filing proofs: a PF ECR and an ESIC ECR. This app checks, employee by employee, that the PF and ESIC deducted on the wagesheet were deposited for the right person and the right amount.

## What it checks

For every wagesheet employee, separately for PF and ESIC:

- `MATCHED` — identifier found, name matches, amount matches
- `NAME_MISMATCH` — identifier found, but the ECR name is a different person
- `AMOUNT_MISMATCH` — identifier and name match, but the amount differs
- `MISSING` — the UAN or IP Number is not in the ECR
- `UNVERIFIABLE` — a required amount or value could not be read, so a safe comparison is not possible
- `AMBIGUOUS_IDENTIFIER` — an identifier appears more than once and cannot be safely assigned to one employee

PF compares wagesheet `PF @ 12%` with the ECR `EE` share. ESIC compares wagesheet `ESIC @ 0.75%` with `IP Contribution`.

The result is downloadable as Excel or CSV, with a reason on every row and summary counts for matched, name mismatch, amount mismatch, missing, unverifiable, and ambiguous identifier outcomes.

## Approach

The identifier is the key. Name is only compared after the UAN or IP Number has matched.

1. Read the wagesheet by header name, not by fixed column position. Title rows above the header are skipped.
2. Read each ECR PDF page by page with PDF.js. Column headers are found by keywords such as `UAN`, `EE`, `IP Number`, and `IP Contribution`. Continuation pages reuse the previous header map. A line parser is used if a header cannot be recognised.
3. Match PF by UAN and ESIC by IP Number.
4. Compare names with documented tolerance rules.
5. Compare amounts with a ₹1 tolerance, because EPFO and ESIC round to the rupee. A missing amount is never treated as a mismatch or a match; it is marked `UNVERIFIABLE`.
6. Duplicate UANs or IP Numbers are flagged as `AMBIGUOUS_IDENTIFIER` rather than silently trusting the first matching row.
6. Write one spreadsheet row per employee.

Processing runs on the server. The upload returns immediately, the page can be closed, and the run can be reopened later.

## Name-matching tolerance

These differences are treated as the same person:

- Case, punctuation, and extra spaces: `Anil Kumar.` = `ANIL KUMAR`
- Word order: `KUMAR ANIL` = `ANIL KUMAR`
- Common spelling variants: `POOJA` = `PUJA`, `MOHD` = `MOHAMMAD`
- Honorifics and relation suffixes: `SMT SUNITA DEVI`, `RAMESH S/O SURESH`
- Joined or split words: `RAMKUMAR` = `RAM KUMAR`
- One extra or missing letter in a word of 5+ letters
- An extra middle or father name: `RAJESH SHARMA` = `RAJESH KUMAR SHARMA`

These differences are treated as a genuine mismatch:

- Same surname, different given name: `DINESH PRASAD` ≠ `DEVENDRA PRASAD`
- Similar given names: `REKHA SHARMA` ≠ `RENU SHARMA`
- A one-letter substitution that is not a known spelling variant: `RAJESH` ≠ `RAKESH`

PF ECRs can carry two names, `Name as per ECR` and `Name as per UAN Repository`. The wagesheet name is accepted if it matches either one.

A single fuzzy score is not used, because `REKHA SHARMA` and `RENU SHARMA` would look close even though they are different people.

## Run locally

You need Node.js 20+.

```bash
cd case-study-2
npm install
npm start
```

Open [http://localhost:3002](http://localhost:3002).

To check the provided sample from the command line:

```bash
npm run verify-sample
```

To generate and check a larger multi-page synthetic set:

```bash
npm run verify-synthetic

# TypeScript validation
npm run typecheck
```

## Using the app

1. Choose the wagesheet, PF ECR, and ESIC ECR, or click **Use provided sample files**.
2. Click **Start verification**. The upload returns immediately.
3. Watch progress, or leave and come back. The last run is remembered in the browser.
4. Download the spreadsheet when the run finishes.

Bad input is rejected with a clear message: a missing file, the wrong file type, a corrupt PDF or Excel file, or a PDF with no readable text.

## Test data and sample output

Sample files live in `test_data/case-study-2/`.

The sample run output is in `outputs/case-study-2/`. A 4-page synthetic PF ECR and 4-page synthetic ESIC ECR with 80 employees are in `test_data/case-study-2/synthetic/`, with outputs in the same outputs folder.

On the provided sample the expected exceptions are:

- PF name mismatch: `DINESH PRASAD` vs ECR `DEVENDRA PRASAD`
- PF amount mismatch: `VIKRAM THAKUR`, deducted ₹1,654, deposited ₹1,354
- PF missing: `SANJAY PASWAN`
- ESIC name mismatch: `REKHA SHARMA` vs ECR `RENU SHARMA`
- ESIC amount mismatch: `NEHA MISHRA`, deducted ₹86, deposited ₹66
- ESIC missing: `SANJAY PASWAN`, `POOJA GUPTA`

## Known limitations

- Scanned image-only PDFs are refused. The parser needs a text layer, which portal ECR downloads normally have.
- Header wording is matched by synonyms. A portal redesign that renames a column may need one synonym added.
- Nicknames such as `BABLU` for `RAJESH` cannot be resolved by rules and will surface as a name mismatch.
- Only the employee share is checked. Employer share, wage ceilings, and NCP days are not.
- This is a local demo app. It is not authenticated.

## What I would improve with more time

- OCR fallback for scanned ECRs
- A reviewer action to accept a borderline name pair and keep an audit trail
- Multi-month batches and trend views for repeat short deposits
- Extra statutory checks: employer share, ESIC wage ceiling, and EPF wage cap
