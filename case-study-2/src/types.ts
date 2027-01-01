export type Verdict = "MATCHED" | "NAME_MISMATCH" | "AMOUNT_MISMATCH" | "MISSING" | "UNVERIFIABLE" | "AMBIGUOUS_IDENTIFIER";

export type RunStatus = "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";

export type WagesheetEmployee = {
  rowNumber: number;
  name: string;
  uan: string;
  ipNumber: string;
  agency: string;
  state: string;
  esicAmount: number | null;
  pfAmount: number | null;
};

export type PfMember = {
  uan: string;
  nameEcr: string;
  nameUan: string;
  eeShare: number | null;
  epfWages: number | null;
  page: number;
};

export type EsicMember = {
  ipNumber: string;
  name: string;
  ipContribution: number | null;
  wages: number | null;
  page: number;
};

export type ParseWarning = {
  source: "wagesheet" | "pf" | "esic";
  message: string;
};

export type ReconciliationCheck = {
  label: string;
  expected: number | null;
  actual: number | null;
  ok: boolean;
};

export type AuthorityResult = {
  verdict: Verdict;
  reason: string;
  identifier: string;
  wagesheetName: string;
  ecrName: string;
  deducted: number | null;
  deposited: number | null;
  difference: number | null;
};

export type EmployeeVerification = {
  name: string;
  uan: string;
  ipNumber: string;
  agency: string;
  state: string;
  pf: AuthorityResult;
  esic: AuthorityResult;
};

export type SummaryCounts = {
  matched: number;
  nameMismatch: number;
  amountMismatch: number;
  missing: number;
  unverifiable: number;
  ambiguousIdentifier: number;
};

export type VerificationResult = {
  employees: EmployeeVerification[];
  extraPf: PfMember[];
  extraEsic: EsicMember[];
  pfSummary: SummaryCounts;
  esicSummary: SummaryCounts;
  warnings: ParseWarning[];
  pfReconciliation: ReconciliationCheck[];
  esicReconciliation: ReconciliationCheck[];
  pfMeta: { establishment: string; wageMonth: string; memberCount: number };
  esicMeta: { employerCode: string; wageMonth: string; memberCount: number };
};

export type RunRecord = {
  id: string;
  name: string;
  status: RunStatus;
  progress: number;
  stage: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  files: {
    wagesheet: string;
    pfEcr: string;
    esicEcr: string;
  };
  result: VerificationResult | null;
};
