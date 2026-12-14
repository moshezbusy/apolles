// What the admin's search form sends back after a refusal, so nothing typed is lost.
export type AdminSearchValues = {
  destinationId: string;
  propertyId: string;
  destinationLabel: string;
  checkin: string;
  checkout: string;
  adults: string;
  childAges: string; // as typed, e.g. "4, 9"
  countryCode: string;
  nationality: string;
};

export type AdminSearchFormState = { status: "error"; message: string; values: AdminSearchValues } | null;
