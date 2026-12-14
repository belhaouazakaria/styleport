import { GrowthReviewActions } from "@/components/admin/growth-review-actions";
import type { TranslatorActivationSnapshot } from "@/lib/growth/approvals/contracts";

/** Owner review for a Growth-created draft translator (approve = make it live). */
export function TranslatorActivationReviewCard({
  review,
  snapshot,
  status,
}: {
  review: { id: string; snapshotChecksum: string; expiresAt: Date };
  snapshot: TranslatorActivationSnapshot;
  status: string;
}) {
  return (
    <article className="space-y-4 rounded-2xl border bg-white p-6">
      <div className="flex flex-wrap justify-between gap-3">
        <p className="text-xs font-bold tracking-widest uppercase">
          New translator · {status}
        </p>
        <span className="rounded-full bg-[#f2efe6] px-3 py-1 text-xs font-bold">
          {snapshot.readiness === "READY" ? "Ready to publish" : "Needs editing"}
        </span>
      </div>
      <h2 className="font-display text-2xl font-bold">{snapshot.name}</h2>
      <p className="text-muted-ink text-sm leading-6">{snapshot.shortDescription}</p>
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-ink">Category</dt>
          <dd className="mt-1 font-bold">{snapshot.category || "None"}</dd>
        </div>
        <div>
          <dt className="text-muted-ink">Modes</dt>
          <dd className="mt-1 font-bold">{snapshot.modes.join(", ") || "None"}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-ink">SEO</dt>
          <dd className="mt-1">
            <span className="font-bold">{snapshot.seoTitle}</span>
            <br />
            {snapshot.seoDescription}
          </dd>
        </div>
        <div>
          <dt className="text-muted-ink">Example input</dt>
          <dd className="mt-1">{snapshot.exampleOriginal}</dd>
        </div>
        <div>
          <dt className="text-muted-ink">Example output</dt>
          <dd className="mt-1">{snapshot.exampleTransformed}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-ink">Prompt preview</dt>
          <dd className="mt-1">{snapshot.promptPreview}</dd>
        </div>
      </dl>
      <p className="text-sm">
        <a href={snapshot.adminUrl} target="_blank" rel="noreferrer" className="underline">
          Edit in admin
        </a>
        {" · "}
        <a href={snapshot.publicUrl} target="_blank" rel="noreferrer" className="underline">
          Public page after activation
        </a>
      </p>
      <p className="text-muted-ink text-xs">
        Approving makes this translator live. Rejecting keeps it as a draft.
        No paid request is started by this decision. Review expires{" "}
        {review.expiresAt.toISOString()}.
      </p>
      {status === "PENDING" ? (
        <GrowthReviewActions
          requestId={review.id}
          snapshotChecksum={review.snapshotChecksum}
          label="Approve and publish translator"
        />
      ) : (
        <p className="text-sm font-bold">This review is closed.</p>
      )}
    </article>
  );
}
