export function CaughtUpFooter({ nextEditionTime }: { nextEditionTime: string | null }) {
  const line = nextEditionTime
    ? `That's everything worth your time. The next edition lands at ${nextEditionTime}.`
    : "That's everything worth your time.";
  return (
    <footer className="ed-foot">
      <p className="ed-foot-title">You&apos;re caught up.</p>
      <p className="ed-foot-line">{line}</p>
    </footer>
  );
}
