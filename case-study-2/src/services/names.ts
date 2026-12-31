export type NameMatchKind = "EXACT" | "VARIANT" | "MISMATCH";

export type NameMatch = {
  ok: boolean;
  kind: NameMatchKind;
  detail: string;
};

const HONORIFICS = new Set(["MR", "MRS", "MS", "MISS", "SMT", "SHRI", "SRI", "SH", "DR"]);
const RELATION_MARKERS = new Set(["SO", "S/O", "DO", "D/O", "WO", "W/O", "CO", "C/O"]);
const ABBREVIATIONS: Record<string, string> = {
  MOHD: "MOHAMMAD",
  MD: "MOHAMMAD",
  MOHAMMED: "MOHAMMAD",
  MUHAMMAD: "MOHAMMAD",
  KR: "KUMAR",
  KU: "KUMAR",
};
const COMMON_SURNAMES = new Set([
  "KUMAR",
  "SINGH",
  "SHARMA",
  "DEVI",
  "YADAV",
  "PRASAD",
  "GUPTA",
  "VERMA",
  "MISHRA",
  "KHAN",
  "ALI",
  "BEGUM",
  "KAUR",
  "LAL",
  "DAS",
  "PATEL",
  "REDDY",
  "NAIR",
  "RAO",
]);

function stripRelation(tokens: string[]): string[] {
  const index = tokens.findIndex((token) => RELATION_MARKERS.has(token.replace(/\./g, "")));
  return index === -1 ? tokens : tokens.slice(0, index);
}

export function normalizeName(value: string): string[] {
  const cleaned = value
    .toUpperCase()
    .replace(/[^A-Z\s./]/g, " ")
    .replace(/\./g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return [];

  let tokens = cleaned.split(" ").filter(Boolean);
  while (tokens.length > 1 && HONORIFICS.has(tokens[0] ?? "")) {
    tokens = tokens.slice(1);
  }
  tokens = stripRelation(tokens);
  return tokens.map((token) => ABBREVIATIONS[token] ?? token);
}

function phonetic(token: string): string {
  return token
    .replace(/PH/g, "F")
    .replace(/TH/g, "T")
    .replace(/GH/g, "G")
    .replace(/OO/g, "U")
    .replace(/EE/g, "I")
    .replace(/W/g, "V")
    .replace(/(.)\1+/g, "$1");
}

function isInsertOrDelete(left: string, right: string): boolean {
  if (Math.abs(left.length - right.length) !== 1) return false;
  const [shorter, longer] = left.length < right.length ? [left, right] : [right, left];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i += 1;
      j += 1;
      continue;
    }
    if (skipped) return false;
    skipped = true;
    j += 1;
  }
  return true;
}

export function tokensEquivalent(left: string, right: string): boolean {
  if (left === right) return true;
  if (phonetic(left) === phonetic(right)) return true;
  if (left.length >= 5 && right.length >= 5 && isInsertOrDelete(left, right)) return true;
  return false;
}

function joinedEquals(left: string[], right: string[]): boolean {
  return tokensEquivalent(left.join(""), right.join(""));
}

function consumeMatch(token: string, pool: string[]): boolean {
  const index = pool.findIndex((candidate) => tokensEquivalent(token, candidate));
  if (index === -1) return false;
  pool.splice(index, 1);
  return true;
}

function allTokensCovered(needles: string[], haystack: string[]): boolean {
  const pool = [...haystack];
  return needles.every((token) => consumeMatch(token, pool));
}

export function compareNames(leftRaw: string, rightRaw: string): NameMatch {
  const left = normalizeName(leftRaw);
  const right = normalizeName(rightRaw);

  if (left.length === 0 || right.length === 0) {
    return { ok: false, kind: "MISMATCH", detail: "One of the names is blank." };
  }

  if (left.join(" ") === right.join(" ")) {
    return { ok: true, kind: "EXACT", detail: "Names match after ignoring case and punctuation." };
  }

  if (joinedEquals(left, right)) {
    return { ok: true, kind: "VARIANT", detail: "Names match after joining or splitting words." };
  }

  const leftSorted = [...left].sort();
  const rightSorted = [...right].sort();
  if (
    leftSorted.length === rightSorted.length &&
    allTokensCovered(leftSorted, rightSorted)
  ) {
    return { ok: true, kind: "VARIANT", detail: "Names match after allowing word order or spelling variants." };
  }

  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  if (shorter.length === 1 && COMMON_SURNAMES.has(shorter[0] ?? "")) {
    return {
      ok: false,
      kind: "MISMATCH",
      detail: `Only a common surname is present (${shorter[0]}), which is not enough to confirm the person.`,
    };
  }

  if (allTokensCovered(shorter, longer)) {
    return {
      ok: true,
      kind: "VARIANT",
      detail: "Names match after allowing an extra middle or father name.",
    };
  }

  return {
    ok: false,
    kind: "MISMATCH",
    detail: `"${leftRaw.trim()}" and "${rightRaw.trim()}" look like different people.`,
  };
}

export function bestNameMatch(wagesheetName: string, ecrNames: string[]): NameMatch & { matchedName: string } {
  const candidates = ecrNames.map((name) => name.trim()).filter(Boolean);
  if (candidates.length === 0) {
    return { ok: false, kind: "MISMATCH", detail: "ECR name is blank.", matchedName: "" };
  }

  let best: (NameMatch & { matchedName: string }) | null = null;
  for (const candidate of candidates) {
    const result = compareNames(wagesheetName, candidate);
    const scored = { ...result, matchedName: candidate };
    if (!best) {
      best = scored;
      continue;
    }
    if (scored.ok && !best.ok) best = scored;
    else if (scored.ok && best.ok && scored.kind === "EXACT" && best.kind !== "EXACT") best = scored;
  }
  return best ?? { ok: false, kind: "MISMATCH", detail: "ECR name is blank.", matchedName: "" };
}
