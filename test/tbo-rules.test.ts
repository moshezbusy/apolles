import { describe, expect, it } from 'vitest';
import { TboAdapter, plainText, tboName } from '../src/adapters/tbo/tbo-adapter.js';
import { checkEnvironmentHost } from '../src/config/validate-config.js';
import { HttpTransport } from '../src/http/transport.js';
import type { SupplierError } from '../src/core/errors.js';

// The points TBO's certification team checks (their review sheet of September 2026).

function make(responses: unknown[]) {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  let i = 0;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(responses[Math.min(i++, responses.length - 1)]), { status: 200 });
  }) as unknown as typeof fetch;
  const adapter = new TboAdapter({
    id: 'tbo', baseUrl: 'https://api.tbotechnology.in/HotelAPI', environment: 'test', certified: false,
    transport: new HttpTransport({ supplierId: 'tbo', fetchImpl, baseDelayMs: 1 }),
    agencyEmail: 'ops@agency.example', agencyPhone: '+972 3-000-0000', log: () => undefined,
  });
  return { adapter, sent };
}

const NONE = { Status: { Code: 201, Description: 'No Available rooms' } };
const base = { checkIn: '2027-05-15', checkOut: '2027-05-17', currency: 'USD', nationality: 'IL', supplierHotelCodes: ['1078234'] };
const ctx = { requestId: 'r' };
const code = async (p: Promise<unknown>) => ((await p.catch((e: unknown) => e)) as SupplierError).code;

describe('TBO search rules', () => {
  it('asks for every room option and for the cancellation policies', async () => {
    const { adapter, sent } = make([NONE]);
    await adapter.search({ ...base, rooms: [{ adults: 1, childrenAges: [] }] }, ctx);
    expect(sent[0]!.body).toMatchObject({ IsDetailedResponse: true, Filters: { Refundable: false, NoOfRooms: 0, MealType: 'All' } });
  });

  it('never sends more than 6 rooms, 6 adults or 4 children a room', async () => {
    for (const rooms of [
      Array.from({ length: 7 }, () => ({ adults: 1, childrenAges: [] })),
      [{ adults: 7, childrenAges: [] }],
      [{ adults: 1, childrenAges: [1, 2, 3, 4, 5] }],
    ]) {
      const { adapter, sent } = make([NONE]);
      expect(await code(adapter.search({ ...base, rooms }, ctx))).toBe('VALIDATION');
      expect(sent).toHaveLength(0);
    }
  });

  it('keeps everything the agent must read before booking, as plain text, once', async () => {
    const { adapter } = make([{
      Status: { Code: 200 },
      HotelResult: [{
        HotelCode: '1078234', Currency: 'USD',
        Rooms: [{
          Name: ['Family Room'], BookingCode: 'BC', TotalFare: 660.42, MealType: 'Room_Only', IsRefundable: true, Inclusion: 'Room Only',
          RoomPromotion: ['Book now and save', 'Book now and save'],
          Supplements: [[{ Index: 1, Type: 'AtProperty', Description: 'mandatory_tax', Price: 40, Currency: 'AED' }]],
          CancelPolicies: [{ FromDate: '01-01-2027 00:00:00', ChargeType: 'Fixed', CancellationCharge: 0 }, { FromDate: '10-05-2027 00:00:00', ChargeType: 'Fixed', CancellationCharge: 178.24 }],
          RateConditions: ['CheckIn Instructions: &lt;ul&gt;&lt;li&gt;Bring ID&lt;/li&gt;&lt;li&gt;You&#39;ll pay a deposit&lt;/li&gt;&lt;/ul&gt; ', ''],
        }],
      }],
    }]);
    const [offer] = await adapter.search({ ...base, rooms: [{ adults: 2, childrenAges: [] }] }, ctx);
    expect(offer!.remarks).toEqual([
      'Room Only', 'Book now and save', 'Pay at hotel: mandatory tax 40 AED', "CheckIn Instructions: Bring ID. You'll pay a deposit",
    ]);
    expect(offer!.payAtHotel).toEqual([{ minor: 4000, currency: 'AED' }]);
    expect(offer!.cancellation.penalties).toHaveLength(1);
  });
});

describe('TBO guest names', () => {
  it('2 to 25 letters, accents folded, apostrophes and hyphens removed', () => {
    expect(tboName('José')).toBe('Jose');
    expect(tboName("O'Neil")).toBe('ONeil');
    expect(tboName('Abu-Kleib')).toBe('Abu Kleib');
    expect(tboName('  Shira   Rachel ')).toBe('Shira Rachel');
    expect(tboName('L')).toBeUndefined();
    expect(tboName('A'.repeat(26))).toBeUndefined();
    expect(tboName('משה')).toBeUndefined();
    expect(tboName('John2')).toBeUndefined();
  });

  it('a name TBO cannot take is refused before anything is sent', async () => {
    const { adapter, sent } = make([{ Status: { Code: 200 }, ConfirmationNumber: 'X' }]);
    const req = {
      clientReference: 'APL-ABC12345', offer: { supplierData: { bookingCode: 'BC1', totalFare: '10' }, total: { minor: 1000, currency: 'USD' } } as never,
      holder: { firstName: 'Dana', lastName: 'Levi' }, payment: { type: 'AGENCY_CREDIT' as const },
      guests: [[{ firstName: 'משה', lastName: 'Levi', type: 'ADULT' as const }]],
    };
    expect(await code(adapter.book(req, ctx))).toBe('VALIDATION');
    expect(sent).toHaveLength(0);
  });
});

describe('TBO booking lookup', () => {
  it('always asks by our own reference, as TBO requires', async () => {
    const { adapter, sent } = make([{ Status: { Code: 200 }, BookingDetail: { BookingStatus: 'Confirmed', ConfirmationNumber: 'FNPUGV' } }]);
    await adapter.getBooking({ clientReference: 'APL-ABC12345', supplierBookingRef: 'FNPUGV' }, ctx);
    expect(sent[0]!.body).toEqual({ BookingReferenceId: 'APL-ABC12345', PaymentMode: 'Limit' });
  });

  it('reads VoucherStatus, and says nothing when TBO sends none', async () => {
    for (const [VoucherStatus, vouchered] of [[true, true], [false, false], [undefined, undefined]] as const) {
      const { adapter } = make([{ Status: { Code: 200 }, BookingDetail: { BookingStatus: 'Confirmed', ConfirmationNumber: 'X', VoucherStatus } }]);
      expect((await adapter.getBooking({ clientReference: 'APL-ABC12345' }, ctx))?.vouchered).toBe(vouchered);
    }
  });
  it('asks for a check 120 s after every booking', () => {
    expect(make([NONE]).adapter.capabilities.verifyBookingAfterMs).toBe(120_000);
  });
});

describe('TBO hosts', () => {
  it('test settings can never point at the live system, nor production at the staging one', () => {
    expect(() => checkEnvironmentHost('tbo', 'test', 'https://apiwr.tboholidays.com/HotelAPI')).toThrow(/production host/);
    expect(() => checkEnvironmentHost('tbo', 'test', 'https://api.tbotechnology.in/HotelAPI')).not.toThrow();
    expect(() => checkEnvironmentHost('tbo', 'production', 'https://api.tbotechnology.in/HotelAPI')).toThrow(/test host/);
  });
});

it('plainText reads double-encoded supplier HTML as text', () => {
  expect(plainText('&lt;p&gt;A &amp;amp; B&lt;/p&gt;&lt;script&gt;x&lt;/script&gt;')).toBe('A & B');
  expect(plainText('&lt;ul&gt;  &lt;/ul&gt; ')).toBe('');
});
