// Result of uploading a supplier's monthly file. `errors`: the file's problems, by line.
export type ReconciliationFormState = { status: "success" | "error"; message: string; errors?: string[] } | null;
