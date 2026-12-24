export function HubTimingBadge({ timing }: { timing: "immediate" | "next-edition" }) {
  const label = timing === "immediate" ? "Applies immediately" : "Applies on next edition";
  return (
    <span className={`hub-timing-badge hub-timing-badge--${timing}`} data-timing={timing}>
      {label}
    </span>
  );
}