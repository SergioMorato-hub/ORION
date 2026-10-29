export const FINANCE_CATEGORIES = [
  "Alimentación",
  "Transporte",
  "Vivienda",
  "Servicios",
  "Salud",
  "Ocio",
  "Compras",
  "Ingresos",
  "Transferencias",
  "Otros",
] as const;

export type FinanceCategory = (typeof FINANCE_CATEGORIES)[number];
export type CategoryRule = { normalizedConcept: string; category: string };

const CATEGORY_PATTERNS: Array<{ category: FinanceCategory; patterns: RegExp[] }> = [
  { category: "Alimentación", patterns: [/\bmercadona\b/, /\bcarrefour\b/, /\blidl\b/, /\baldi\b/, /\bdia\b/, /\beroski\b/, /\bconsum\b/, /\bsupermercad\w*\b/, /\bpanader\w*\b/] },
  { category: "Transporte", patterns: [/\buber\b/, /\bcabify\b/, /\btaxi\b/, /\brenfe\b/, /\bmetro\b/, /\bemt\b/, /\brepsol\b/, /\bcepsa\b/, /\bgasolin\w*\b/, /\bparking\b/, /\baparcamiento\b/] },
  { category: "Vivienda", patterns: [/\balquiler\b/, /\bhipoteca\b/, /\bcomunidad\b/, /\binmobiliaria\b/] },
  { category: "Servicios", patterns: [/\bmovistar\b/, /\bvodafone\b/, /\borange\b/, /\btelefonica\b/, /\bendesa\b/, /\biberdrola\b/, /\bnaturgy\b/, /\bspotify\b/, /\bnetflix\b/, /\bicloud\b/] },
  { category: "Salud", patterns: [/\bfarmacia\b/, /\bclinica\b/, /\bhospital\b/, /\bmedic\w*\b/, /\bdent\w*\b/] },
  { category: "Ocio", patterns: [/\bcine\b/, /\bteatro\b/, /\brestaurante\b/, /\bbar\b/, /\bsteam\b/, /\bplaystation\b/, /\bnintendo\b/] },
  { category: "Compras", patterns: [/\bamazon\b/, /\bel corte ingles\b/, /\bzara\b/, /\bikea\b/, /\bdecathlon\b/] },
  { category: "Ingresos", patterns: [/\bnomina\b/, /\bsalario\b/, /\bpayroll\b/] },
  { category: "Transferencias", patterns: [/\btransferencia\b/, /\btraspaso\b/, /\bbizum\b/] },
];

export function normalizeFinanceConcept(concept: string): string {
  return concept
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .replace(/\b(?:compra|pago|tarjeta|operacion|comercio|contactless|pos|espana|es)\b/g, " ")
    .replace(/\b\d+\b/g, " ")
    .replace(/[^a-z]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function classifyFinanceConcept(
  concept: string,
  rules: CategoryRule[] = [],
): { category: string | null; confidence: number; source: "learned" | "pattern" | "unknown" } {
  const normalizedConcept = normalizeFinanceConcept(concept);
  const learnedRule = rules.find((rule) =>
    rule.normalizedConcept === normalizedConcept && FINANCE_CATEGORIES.includes(rule.category as FinanceCategory),
  );
  if (learnedRule) return { category: learnedRule.category, confidence: 1, source: "learned" };

  const normalized = ` ${normalizedConcept} `;
  const match = CATEGORY_PATTERNS.find(({ patterns }) =>
    patterns.some((pattern) => pattern.test(normalized)),
  );
  if (match) return { category: match.category, confidence: 0.92, source: "pattern" };
  return { category: null, confidence: 0, source: "unknown" };
}
