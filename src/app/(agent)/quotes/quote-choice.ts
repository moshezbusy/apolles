// What a choice in the "Add to quote" menu sends (add-to-quote.tsx): the fields of the rate's own
// form (the search, the hotel, the rate and the bed chosen in that row) with the chosen quote.
// The form's own data is left as it is. Pure, so it is tested without a browser.
export function withQuote(rateForm: FormData, quoteId: string): FormData {
  const data = new FormData();
  for (const [name, value] of rateForm.entries()) if (name !== "quoteId") data.append(name, value);
  data.set("quoteId", quoteId);
  return data;
}
