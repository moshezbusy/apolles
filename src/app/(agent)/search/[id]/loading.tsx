import { card } from "@/components/ui";
import { SearchProgress } from "../search-progress";

// Shown while a results page loads (a new search, a filter, a page of results): staged messages
// on the line above the placeholder cards (owner decision 2026-12-08).
export default function Loading() {
  return (
    <main className="mx-auto w-[min(1260px,calc(100%-40px))] py-6" aria-busy="true">
      <SearchProgress />
      <div className="mt-4 flex flex-col gap-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`${card} h-44 animate-pulse bg-white`} />
        ))}
      </div>
    </main>
  );
}
