// Deletes rows in batches: `find` gives at most `batchSize` ids of rows to remove, `remove`
// deletes them (repeating its own condition, so a row that changed in between stays). At most
// `maxBatches` batches a run (50 by default); what is left goes with the next run. Used by the
// daily cleanup and the supplier log cleanup, so no cleanup is ever one long, heavy delete.
export async function deleteInBatches(
  batchSize: number,
  find: (take: number) => Promise<string[]>,
  remove: (ids: string[]) => Promise<{ count: number }>,
  maxBatches = 50,
): Promise<number> {
  let deleted = 0;
  for (let batch = 0; batch < maxBatches; batch++) {
    const ids = await find(batchSize);
    if (ids.length === 0) break;
    deleted += (await remove(ids)).count;
    if (ids.length < batchSize) break;
  }
  return deleted;
}
