/** Keep loading quiet. No timer, shimmer, profile text or network requests. */
export function ScreenSkeleton({ profile = false }: { profile?: boolean }) {
  return (
    <div role="status" className="mt-4 space-y-4">
      <span className="sr-only">불러오는 중입니다…</span>
      <div aria-hidden="true" className="h-6 w-2/3 rounded-control bg-muted" />
      <div aria-hidden="true" className="h-4 w-1/2 rounded-control bg-muted" />
      <div
        aria-hidden="true"
        className={
          profile
            ? "aspect-square w-3/4 rounded-surface bg-muted"
            : "mx-auto h-36 w-3/5 rounded-surface bg-muted"
        }
      />
      <div aria-hidden="true" className="h-16 rounded-surface bg-muted" />
    </div>
  );
}
