import { describe, expect, it } from 'vitest';
import { MockSupplierAdapter } from '../src/adapters/mock/mock-adapter.js';
import type { SupplierBookingResult } from '../src/core/supplier.js';
import { InMemoryMappingStore } from '../src/mapping/mapping.js';
import { SupplierRegistry } from '../src/service/registry.js';
import { SupplierService } from '../src/service/supplier-service.js';
import { InMemoryBookingStore } from '../src/store/booking-store.js';
import { InMemoryOfferCache } from '../src/store/offer-cache.js';

// A supplier (TBO) that wants a BookingDetail 120 s after every booking, also a confirmed one.
async function booked(answer: (() => SupplierBookingResult | null) | undefined, verify = true) {
  let now = new Date('2026-12-25T10:00:00Z');
  const lookups: string[] = [];
  const alerts: string[] = [];
  const mock = new MockSupplierAdapter('s', [{ code: 'H1', name: 'H', nightly: '100.00', currency: 'USD' }]);
  if (verify) (mock.capabilities as { verifyBookingAfterMs?: number }).verifyBookingAfterMs = 120_000;
  mock.getBooking = async (ref) => { lookups.push(ref.clientReference); if (!answer) throw new Error('network'); return answer(); };
  const registry = new SupplierRegistry();
  registry.register(mock);
  const service = new SupplierService(registry, new InMemoryMappingStore([{ supplierId: 's', hotels: { 'APL-1': 'H1' } }]), new InMemoryBookingStore(), new InMemoryOfferCache(() => now.getTime()), {
    now: () => now, log: () => undefined, alerts: { send: (a) => { alerts.push(a.event); } },
  });
  const s = await service.search({ checkIn: '2027-03-01', checkOut: '2027-03-02', rooms: [{ adults: 1, childrenAges: [] }], hotelIds: ['APL-1'], currency: 'USD' });
  const q = await service.quote(s.offers[0]!.offerId);
  const b = await service.book({
    clientReference: 'VERIFY-0001', quoteId: q.quoteId, approvedTotal: q.offer.total,
    holder: { firstName: 'Ann', lastName: 'Bee' }, guests: [[{ firstName: 'Ann', lastName: 'Bee', type: 'ADULT' }]], payment: { type: 'AGENCY_CREDIT' },
  });
  expect(b.status).toBe('CONFIRMED');
  const after = async (ms: number) => { now = new Date(now.getTime() + ms); await service.reconcilePending(); return service.getBooking('VERIFY-0001'); };
  return { after, lookups, alerts, service };
}

describe('a check with the supplier after every booking', () => {
  it('waits, asks once, and takes the hotel confirmation number', async () => {
    const t = await booked(() => ({ status: 'CONFIRMED', supplierBookingRef: 'X1', hotelConfirmationNumber: 'H-9' }));
    await t.after(60_000);
    expect(t.lookups).toHaveLength(0);
    const b = await t.after(61_000);
    expect(b).toMatchObject({ status: 'CONFIRMED', booked: true, hotelConfirmationNumber: 'H-9' });
    expect(b.reviewReason).toBeUndefined();
    await t.after(600_000);
    expect(t.lookups).toHaveLength(1);
  });

  it('a supplier that shows something else flags the booking for a person and never un-books it', async () => {
    for (const answer of [() => ({ status: 'CANCELLED' as const }), () => ({ status: 'FAILED' as const })]) {
      const t = await booked(answer);
      const b = await t.after(121_000);
      expect(b.status).toBe('CONFIRMED');
      expect(b.reviewReason).toMatch(/check with the supplier/i);
      expect(t.alerts).toContain('BOOKING_NEEDS_REVIEW');
    }
  });

  it('a network fault is never taken as a missing booking', async () => {
    const t = await booked(undefined);
    let b = await t.after(121_000);
    for (let i = 0; i < 15; i++) b = await t.after(61_000);
    expect(b.reviewReason).toBeUndefined();
    expect(t.lookups.length).toBeGreaterThan(10);
  });

  it('"not found" is asked again, then flagged', async () => {
    const t = await booked(() => null);
    let b = await t.after(121_000);
    expect(b.reviewReason).toBeUndefined();
    for (let i = 0; i < 10; i++) b = await t.after(61_000);
    expect(b.status).toBe('CONFIRMED');
    expect(b.reviewReason).toMatch(/check with the supplier/i);
    const asked = t.lookups.length;
    await t.after(61_000);
    expect(t.lookups).toHaveLength(asked);
  });

  it('is off for suppliers that do not ask for it, and stops after a cancel', async () => {
    const off = await booked(() => ({ status: 'CONFIRMED' }), false);
    await off.after(600_000);
    expect(off.lookups).toHaveLength(0);
    const t = await booked(() => ({ status: 'CONFIRMED' }));
    await t.service.cancel('VERIFY-0001');
    await t.after(600_000);
    expect(t.lookups).toHaveLength(0);
  });

  it('confirmed but not vouchered is flagged: the supplier may drop such a booking at its deadline', async () => {
    const t = await booked(() => ({ status: 'CONFIRMED', supplierBookingRef: 'X1', vouchered: false }));
    const b = await t.after(121_000);
    expect(b.status).toBe('CONFIRMED');
    expect(b.reviewReason).toMatch(/voucher/i);
    expect(t.alerts).toContain('BOOKING_NEEDS_REVIEW');
    const ok = await booked(() => ({ status: 'CONFIRMED', supplierBookingRef: 'X1', vouchered: true }));
    expect((await ok.after(121_000)).reviewReason).toBeUndefined();
  });
});
