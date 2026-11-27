import { describe, expect, it } from 'vitest';

import { rankOrderCandidates, type OrderListItem } from './order-resolver';

const orders: OrderListItem[] = [
  {
    id: 'order-seif',
    orderNumber: 'AI-463200',
    patientName: 'Seif',
    doctorName: 'Omar Khalil',
    clinicName: 'Main Clinic',
    status: 'New',
    dueDate: '2026-11-20T00:00:00.000Z',
  },
  {
    id: 'order-youssef-1',
    orderNumber: 'AI-463233',
    patientName: 'Youssef',
    doctorName: 'Omar Khalil',
    clinicName: 'Main Clinic',
    status: 'Review',
    dueDate: '2026-11-22T00:00:00.000Z',
  },
  {
    id: 'order-youssef-2',
    orderNumber: 'AI-463244',
    patientName: 'Amina Youssef',
    doctorName: 'Youssef Nabil',
    clinicName: 'Branch Clinic',
    status: 'Production',
    dueDate: '2026-11-24T00:00:00.000Z',
  },
];

describe('rankOrderCandidates', () => {
  it('matches سيف to Seif using transliteration tier', () => {
    const ranked = rankOrderCandidates({ query: 'سيف' }, orders);

    expect(ranked.tier).toBe('transliteration');
    expect(ranked.items.map((item) => item.id)).toEqual(['order-seif']);
  });

  it('matches sief to Seif and does not return Youssef rows', () => {
    const ranked = rankOrderCandidates({ query: 'sief' }, orders);

    expect(ranked.tier).toBe('transliteration');
    expect(ranked.items.map((item) => item.id)).toEqual(['order-seif']);
  });

  it('matches exact order number as the highest-priority tier', () => {
    const ranked = rankOrderCandidates({ query: 'AI-463233' }, orders);

    expect(ranked.tier).toBe('order-number');
    expect(ranked.items.map((item) => item.id)).toEqual(['order-youssef-1']);
  });

  it('returns both Youssef patients under token tier', () => {
    const ranked = rankOrderCandidates({ query: 'youssef' }, orders);

    expect(ranked.tier).toBe('token');
    expect(ranked.items.map((item) => item.id)).toEqual([
      'order-youssef-1',
      'order-youssef-2',
    ]);
  });

  it('applies doctor filter inside the winning tier', () => {
    const ranked = rankOrderCandidates(
      { query: 'youssef', doctorName: 'Omar Khalil' },
      orders,
    );

    expect(ranked.tier).toBe('token');
    expect(ranked.items.map((item) => item.id)).toEqual(['order-youssef-1']);
  });

  it('falls back to substring when stronger tiers are empty', () => {
    const ranked = rankOrderCandidates({ query: 'mina you' }, orders);

    expect(ranked.tier).toBe('substring');
    expect(ranked.items.map((item) => item.id)).toEqual(['order-youssef-2']);
  });
});
