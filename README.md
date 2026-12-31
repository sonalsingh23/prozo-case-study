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

The full batch can be downloaded as CSV.

## Approach

The scanner photos in the provided dataset usually contain two sources of truth:

1. A high-contrast overlay printed on the frame (`AWB No`, `Length`, `Weight`, `Dimension`, `L*W*H`, and similar variants).
2. The courier label on the parcel itself.

The frontend is plain HTML, CSS, and JavaScript. It is not React or Next.js. The backend is Express.

The pipeline is:

1. Accept a bulk JPG/PNG upload and create a background job in PostgreSQL.
2. Inspect the frame with local image heuristics to flag empty, partial, or multi-parcel scenes.
3. OCR the overlay and label with Tesseract.js. Tesseract is needed because the photos contain text, and the brief requires a free local path with no paid vision API.
4. Parse the many overlay formats seen in the sample set, including millimetre values, concatenated `L0318XH0044XW0314`, and `LxBxH`.
5. Prefer an honest flag over a guessed AWB when the frame is empty, partial, or unreadable.

Processing continues if the user leaves the page. Jobs are stored in the database, so results can be reopened later.

## Run locally

You need Node.js 20+ and PostgreSQL.

```bash
# 1. Create the database
createdb pronzo-shpment   # or: psql -c 'CREATE DATABASE "pronzo-shpment";'

# 2. Configure the backend
cd backend
cp .env.example .env
# edit DATABASE_URL if your Postgres user/password differ

# 3. Install, migrate, start
npm install
npx prisma generate
npx prisma migrate deploy
npm start
```

Open [http://localhost:3001](http://localhost:3001).

The first OCR run downloads the English Tesseract language file. After that, everything stays local. If you deploy this app, the host must run Node.js and PostgreSQL, keep a writable uploads folder, and allow Tesseract.js to load its language data. A static host alone is not enough, because OCR and job processing run on the Node server.

## Using the app

1. Drop one or more JPG/PNG parcel photos.
2. Click **Start extraction**. The upload returns immediately.
3. Watch progress, or leave and come back. The last batch is remembered in the browser.
4. Download the CSV when the batch finishes.

Bad input is rejected with a clear message: empty upload, non-image files, corrupt images, or files over 20 MB.

## Test data and sample output

Sample images live in `test_data/case-study-1/`.

A representative run and its CSV are in `outputs/case-study-1/`.

## Known limitations

- Overlay OCR is strong on the yellow/white scanner text in this dataset, and weaker on faint, green-on-clutter, or heavily rotated labels.
- Parcel counting uses local brightness/texture heuristics, not a trained detector. Crowded colour scenes can still be mis-flagged.
- A hand covering the physical label is still marked `SUCCESS` when the scanner overlay remains readable. If both the overlay and label are unreadable, the image is flagged.
- Tesseract can confuse `0/O` and drop decimal points. The parser corrects some of these cases, not all of them.
- This is a local demo app. It is not authenticated and should not be exposed on the public internet as-is.

## What I would improve with more time

- Train or fine-tune a small parcel detector for empty / multi / partial frames.
- Add barcode decoding as a second source for AWB numbers.
- Show the original photo beside each extracted row so an operator can correct a flag quickly.
- Move OCR onto a worker pool so large batches finish faster.

