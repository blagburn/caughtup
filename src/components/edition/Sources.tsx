import type { SourceView } from "@/lib/edition-view";

/** Every source on its own line, linking to the exact payload href. */
export function Sources({ sources }: { sources: SourceView[] }) {
  if (sources.length === 0) return null;
  return (
    <ul className="ed-sources">
      {sources.map((source, index) => (
        <li key={`${index}-${source.href}`}>
          <a href={source.href} target="_blank" rel="noopener noreferrer">
            {source.label}
          </a>
        </li>
      ))}
    </ul>
  );
}
