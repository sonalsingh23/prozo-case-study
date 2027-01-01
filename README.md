# Prozo case studies

This repository contains both take-home case studies.

- Case Study 1: parcel images to shipment data. Run it from `backend/` and open [http://localhost:3001](http://localhost:3001). Details are below.
- Case Study 2: wagesheet vs PF / ESIC ECR compliance. See [`case-study-2/README.md`](case-study-2/README.md). Run it from `case-study-2/` and open [http://localhost:3002](http://localhost:3002).

# Prozo Case Study 1 — Parcel Images to Shipment Data

Warehouse operators upload parcel photos. This app reads the shipment details that are visible on each image and writes one structured record per photo. If a clean read is not possible, it returns an honest status flag instead of guessing.

## What it extracts

For every image:

- AWB / tracking number
- Weight
- Length, breadth, height
- Status: `SUCCESS`, `NO_PARCEL`, `MULTIPLE_PARCELS`, `PARTIAL_PARCEL`, `BLOCKED_LABEL`, `UNREADABLE_LABEL`, or `ERROR`

The full batch can be downloaded as CSV after every uploaded image has finished processing. Each photo produces exactly one CSV row.

## Approach

The scanner photos in the provided dataset usually contain two sources of truth:

1. A high-contrast overlay printed on the frame (`AWB No`, `Length`, `Weight`, `Dimension`, `L*W*H`, and similar variants).
2. The courier label on the parcel itself.

The frontend is plain HTML, CSS, and JavaScript. The backend is Express. Uploads are handled by Multer. Jobs, images, and extraction results are stored in PostgreSQL through Prisma.

The pipeline is:

1. Accept a bulk JPG/PNG upload, create a background job, and return immediately with HTTP 202.
2. Inspect the frame with local Sharp brightness and texture heuristics to flag empty, partial, or multi-parcel scenes.
3. OCR the image with Tesseract.js. The first pass scans the full frame, because overlays are not always in the top-left corner. Extra passes cover colour-masked overlay text, the upper label region, and the bottom of the frame. Empty colour masks are skipped.
4. Parse the overlay formats seen in the sample set, including millimetre values, concatenated `L0318XH0044XW0314`, and `LxBxH`.
5. Keep one OCR pass as the source of truth. Fields from different crops are not mixed into a shipment record that never appeared in a single read.
6. Prefer an honest flag over a guessed AWB when the frame is empty, has more than one parcel, or the tracking number cannot be read.

Tesseract.js is used because the photos contain text, and the brief requires a free local path with no paid vision API. Up to two OCR workers run locally. The job queue still processes one image at a time so a large batch does not freeze the page.

Processing continues if the user leaves the page. Jobs are stored in the database, so results can be reopened later. If the server restarts, unfinished jobs resume.

## Run locally

You need Node.js 20+ and PostgreSQL.

```bash
# 1. Create the database
createdb pronzo-shpment   # or: psql -c 'CREATE DATABASE "pronzo-shpment";'

# 2. Configure the backend
cd backend
cp .env.example .env
# edit DATABASE_URL if your Postgres user, password, or database name differ

# 3. Install, migrate, start
npm install
npx prisma generate
npx prisma migrate deploy
npm start
```

Open [http://localhost:3001](http://localhost:3001).

The first OCR run downloads the English Tesseract language file. After that, everything stays local. If you deploy this app, the host must run Node.js and PostgreSQL, keep a writable uploads folder, and allow Tesseract.js to load its language data. A static host alone is not enough, because OCR and job processing run on the Node server.

## Using the app

1. Drop one or more JPG, JPEG, or PNG parcel photos. A batch can contain up to 400 files.
2. Click **Start extraction**. The upload returns immediately.
3. Watch progress, or leave and come back. The last batch is remembered in the browser.
4. Download the CSV when the job status is `COMPLETED` and every image has been processed.

Bad input is rejected with a clear message: empty upload, non-image files, corrupt images, files over 20 MB, or too many files in one upload. CSV download is refused while a job is still running, and also if the whole job failed.

## Test data and sample output

Sample images live in `test_data/case-study-1/`. The provided set contains 262 photos.

Saved outputs are in `outputs/case-study-1/`:

- `sample-batch.csv` / `sample-batch.json` — small mixed batch, including a corrupt file
- `larger-batch.csv` / `larger-batch.json` — 48-image batch
- `full-dataset.csv` / `full-dataset.json` — full 262-image run

On the saved full-dataset run the status counts were: `SUCCESS` 187, `NO_PARCEL` 46, `PARTIAL_PARCEL` 20, `MULTIPLE_PARCELS` 8, `UNREADABLE_LABEL` 1.

## Tests

From `backend/`:

```bash
npm test                 # parser, vision, and processor tests
npm run test:integration # upload, progress, CSV guard, and mixed-batch HTTP tests
npm run typecheck
npm run test:dataset     # full 262-image OCR regression; this takes several minutes
```

## Known limitations

- Overlay OCR is strong on the yellow/white scanner text in this dataset, and weaker on faint, green-on-clutter, or heavily rotated labels.
- Parcel counting uses local brightness/texture heuristics, not a trained detector. Crowded colour scenes can still be mis-flagged. Dark or full-frame parcels can also be marked `NO_PARCEL`.
- A hand covering the physical label is still marked `SUCCESS` when the scanner overlay remains readable. If both the overlay and label are unreadable, the image is flagged.
- Tesseract can confuse `0/O` and drop decimal points. The parser corrects some of these cases, not all of them. A `SUCCESS` row can still contain a wrong AWB if OCR misread a digit.
- The job queue processes images one by one. A 262-image batch stays usable in the browser, but it is not instant.
- This is a local demo app. It is not authenticated and should not be exposed on the public internet as-is.

## What I would improve with more time

- Train or fine-tune a small parcel detector for empty / multi / partial frames.
- Add barcode decoding as a second source for AWB numbers.
- Show the original photo beside each extracted row so an operator can correct a flag quickly.
- Process several images in parallel in the live job queue, not only in the dataset regression runner.
