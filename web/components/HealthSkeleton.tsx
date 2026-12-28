export function HealthSkeleton() {
  return (
    <div className="panel" data-testid="health-skeleton" aria-busy="true">
      <div className="bone title" />
      <div className="bone" />
      <div className="bone short" />
    </div>
  );
}
