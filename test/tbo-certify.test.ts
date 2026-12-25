import { describe, expect, it } from 'vitest';
import type { AuditEntry } from '../src/audit/audit.js';
import { tboName } from '../src/adapters/tbo/tbo-adapter.js';
import { CASES, caseFiles, guestsFor, pickOffers } from '../src/tools/tbo-certify.js';
import type { RateOffer } from '../src/core/types.js';

const entry = (operation: string, extra: Partial<AuditEntry> = {}): AuditEntry => ({
  at: '2026-12-25T10:00:00Z', requestId: 'r', supplierId: 'tbo', operation, attempt: 1, method: 'POST', url: 'https://api.tbotechnology.in/HotelAPI/X',
  requestHeaders: { authorization: '***' }, requestBody: `{"op":"${operation}"}`, status: 200, responseBody: '{"Status":{"Code":200}}', durationMs: 1, ...extra,
});

describe('TBO certification package', () => {
  it("covers TBO's cases with different dates and nationalities", () => {
    const occupancy = CASES.map((c) => c.rooms.map((r) => `${r.adults}+${r.childrenAges.length}`).join('|'));
    expect(occupancy).toEqual(['1+0', '1+1', '2+2', '1+0|1+0', '1+1|1+0', '1+2|2+0', '2+0']);
    expect(new Set(CASES.map((c) => c.daysAhead)).size).toBe(CASES.length);
    expect(new Set(CASES.map((c) => c.nationality)).size).toBeGreaterThan(3);
  });

  it('guests match the occupancy, with names and titles TBO takes', () => {
    for (const c of CASES) {
      guestsFor(c.rooms).forEach((room, i) => {
        expect(room.filter((g) => g.type === 'ADULT')).toHaveLength(c.rooms[i]!.adults);
        expect(room.filter((g) => g.type === 'CHILD').map((g) => g.age)).toEqual(c.rooms[i]!.childrenAges);
        for (const g of room) { expect(tboName(g.firstName)).toBe(g.firstName); expect(['Mr', 'Ms', 'Mrs']).toContain(g.title); }
      });
    }
  });

  it('files are the four steps in order, bodies only (no headers)', () => {
    const files = caseFiles([entry('getBooking'), entry('book'), entry('checkRate'), entry('search')]);
    expect(files.map((f) => f.name)).toEqual([
      '01-Search-RQ.json', '02-Search-RS.json', '03-PreBook-RQ.json', '04-PreBook-RS.json', '05-Book-RQ.json', '06-Book-RS.json', '07-BookingDetail-RQ.json', '08-BookingDetail-RS.json',
    ]);
    expect(files.map((f) => f.text).join()).not.toMatch(/authorization/i);
  });

  it('refuses a call to another host and a cut answer', () => {
    expect(() => caseFiles([entry('book', { url: 'https://apiwr.tboholidays.com/HotelAPI/Book' })])).toThrow(/staging/);
    expect(() => caseFiles([entry('search', { truncated: ['responseBody'] })])).toThrow(/cut/);
  });

  it('picks only test rates of TBO, with supplements when the case needs them', () => {
    const o = (minor: number, extra: Partial<RateOffer> = {}) => ({ supplierId: 'tbo', environment: 'test', total: { minor, currency: 'USD' }, cancellation: { refundable: true, penalties: [] }, ...extra }) as unknown as RateOffer;
    const live = o(1, { environment: 'production' });
    const cheap = o(100);
    const withTax = o(200, { payAtHotel: [{ minor: 4000, currency: 'AED' }] });
    expect(pickOffers([live, withTax, cheap], false)).toEqual([cheap, withTax]);
    expect(pickOffers([live, withTax, cheap], true)).toEqual([withTax]);
  });
});
