import { PROFILE_CHECKED, PROFILE_WRITTEN } from "@/lib/profileBasis";

export function ProfileBasis() {
  return (
    <dl
      aria-label="확인한 정보와 본인이 적은 정보"
      className="space-y-2 rounded-surface bg-muted/60 p-4 text-sm leading-relaxed"
    >
      {[
        ["애프터가 확인했어요", PROFILE_CHECKED],
        ["본인이 적었어요", PROFILE_WRITTEN],
      ].map(([term, body]) => (
        <div key={term}>
          <dt className="text-xs text-muted-foreground">{term}</dt>
          <dd className="break-keep">{body}</dd>
        </div>
      ))}
    </dl>
  );
}
