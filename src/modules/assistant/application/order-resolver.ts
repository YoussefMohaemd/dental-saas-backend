import { normalizeArabic } from '../../../shared/application/text/arabic-normalize';
import {
  matchesBilingualEntityName,
  matchesBilingualText,
} from '../../../shared/application/text/bilingual-search';

export interface OrderListItem {
  id: string;
  orderNumber: string;
  patientName?: string;
  doctorName?: string;
  clinicName?: string;
  status?: string;
  dueDate?: string;
}

type RankTier = 'order-number' | 'exact-name' | 'token' | 'transliteration' | 'substring';

interface RankInput {
  query?: string | undefined;
  patientName?: string | undefined;
  doctorName?: string | undefined;
  clinicName?: string | undefined;
  exactPatientName?: boolean | undefined;
}

interface RankedOrderCandidates {
  tier: RankTier;
  items: OrderListItem[];
}

export function rankOrderCandidates(
  input: RankInput,
  orders: OrderListItem[],
): RankedOrderCandidates {
  const query = normalizeArabic(input.query ?? input.patientName ?? '').trim();
  const queryTokenCount = query.split(' ').filter(Boolean).length;
  if (!query) {
    return { tier: 'substring', items: [] };
  }

  if (input.exactPatientName) {
    return {
      tier: 'exact-name',
      items: applyContextFilters(
        orders.filter((order) =>
          matchesBilingualEntityName(query, order.patientName ?? ''),
        ),
        input,
      ),
    };
  }

  const tiers: Array<{ tier: RankTier; matches: OrderListItem[] }> = [
    {
      tier: 'order-number',
      matches: orders.filter((order) => matchesBilingualEntityName(query, order.orderNumber)),
    },
    {
      tier: 'exact-name',
      matches:
        queryTokenCount > 1
          ? orders.filter((order) => normalizeArabic(order.patientName ?? '') === query)
          : [],
    },
    {
      tier: 'token',
      matches: orders.filter((order) => hasWholeWordTokenMatch(query, order.patientName)),
    },
    {
      tier: 'transliteration',
      matches: orders.filter(
        (order) =>
          matchesBilingualEntityName(query, order.patientName ?? '') &&
          normalizeArabic(order.patientName ?? '') !== query &&
          !hasWholeWordTokenMatch(query, order.patientName),
      ),
    },
    {
      tier: 'substring',
      matches: orders.filter((order) => matchesBilingualText(query, order.patientName ?? '')),
    },
  ];

  for (const tier of tiers) {
    if (tier.matches.length === 0) {
      continue;
    }
    return {
      tier: tier.tier,
      items: applyContextFilters(tier.matches, input),
    };
  }

  return { tier: 'substring', items: [] };
}

function applyContextFilters(orders: OrderListItem[], input: RankInput): OrderListItem[] {
  return orders.filter((order) => {
    if (input.doctorName && !matchesBilingualEntityName(input.doctorName, order.doctorName ?? '')) {
      return false;
    }
    if (input.clinicName && !matchesBilingualEntityName(input.clinicName, order.clinicName ?? '')) {
      return false;
    }
    return true;
  });
}

function hasWholeWordTokenMatch(query: string, candidate: string | undefined): boolean {
  const normalizedQuery = normalizeArabic(query);
  if (!normalizedQuery) {
    return false;
  }
  const queryTokens = normalizedQuery.split(' ').filter(Boolean);
  if (queryTokens.length === 0) {
    return false;
  }

  const candidateTokens = normalizeArabic(candidate ?? '').split(' ').filter(Boolean);
  if (candidateTokens.length === 0) {
    return false;
  }

  return queryTokens.every((queryToken) => candidateTokens.some((candidateToken) => candidateToken === queryToken));
}
