import { Plus } from "lucide-react";

/**
 * Expandable FAQ list in the SayTwist sticker style. Uses native
 * <details>, so it works without JavaScript and answers stay in the HTML.
 */
export function FaqAccordion({
  items,
  defaultOpen = 0,
}: {
  items: Array<{ question: string; answer: string }>;
  defaultOpen?: number | null;
}) {
  return (
    <div className="space-y-3">
      {items.map((item, index) => (
        <details
          key={item.question}
          open={index === defaultOpen}
          className="group sticker-border rounded-[1.25rem] border-2 bg-white transition open:shadow-[5px_5px_0_#14b8a6]"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 [&::-webkit-details-marker]:hidden">
            <span className="font-display text-ink text-lg leading-snug font-bold">
              {item.question}
            </span>
            <span
              aria-hidden="true"
              className="text-ink group-open:bg-brand-500 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#ffe079] transition group-open:rotate-45 group-open:text-white"
            >
              <Plus className="h-4 w-4" />
            </span>
          </summary>
          <p className="text-muted-ink px-5 pb-5 text-base leading-7">
            {item.answer}
          </p>
        </details>
      ))}
    </div>
  );
}
