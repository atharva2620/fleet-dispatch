import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function Button({
  children,
  tone = "primary",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "ghost" }) {
  return (
    <button className={tone === "ghost" ? "btn ghost" : "btn"} {...props}>
      {children}
    </button>
  );
}

export function Field({
  label,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label>
      {label}
      <input {...props} />
    </label>
  );
}

export function Chip({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className={`chip ${tone}`}>{children}</span>;
}

export function Table({ headers, rows }: { headers: string[]; rows: ReactNode[][] }) {
  return (
    <table className="table">
      <thead>
        <tr>
          {headers.map((header) => (
            <th key={header}>{header}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index}>
            {row.map((cell, cellIndex) => (
              <td key={cellIndex}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Pager({
  page,
  totalPages,
  total,
  onPage,
  testId = "pager",
}: {
  page: number;
  totalPages: number;
  total: number;
  onPage: (page: number) => void;
  testId?: string;
}) {
  const pages = Array.from({ length: totalPages }, (_, index) => index + 1).filter(
    (item) => item === 1 || item === totalPages || Math.abs(item - page) <= 1,
  );
  return (
    <div className="pager" data-testid={testId}>
      <p className="muted">
        Page {page} of {totalPages} · {total} total
      </p>
      <div className="pager-pages">
        <button type="button" className="ghost" data-testid={`${testId}-prev`} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </button>
        {pages.map((item, index) => (
          <span key={item}>
            {index > 0 && pages[index - 1] !== item - 1 ? <span className="muted">…</span> : null}
            <button
              type="button"
              className={item === page ? "primary" : "ghost"}
              data-testid={`${testId}-page-${item}`}
              onClick={() => onPage(item)}
            >
              {item}
            </button>
          </span>
        ))}
        <button
          type="button"
          className="ghost"
          data-testid={`${testId}-next`}
          disabled={page >= totalPages}
          onClick={() => onPage(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}

export function Toast({ message }: { message: string }) {
  return (
    <div className="toast" data-testid="toast">
      {message}
    </div>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="panel" data-testid="skeleton" aria-busy="true">
      <div className="bone title" />
      {Array.from({ length: lines }).map((_, index) => (
        <div key={index} className={index === lines - 1 ? "bone short" : "bone"} />
      ))}
    </div>
  );
}

export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <section className="panel" data-testid="empty-state">
      <h2>{title}</h2>
      <p className="muted">{body}</p>
    </section>
  );
}

export function ErrorState({ title, body, onRetry }: { title: string; body: string; onRetry?: () => void }) {
  return (
    <section className="panel" data-testid="error-state">
      <h2>{title}</h2>
      <p className="muted">{body}</p>
      {onRetry ? (
        <Button type="button" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </section>
  );
}
