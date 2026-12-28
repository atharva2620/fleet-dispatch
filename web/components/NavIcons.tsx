export function NavIcon({
  name,
}: {
  name:
    | "dashboard"
    | "orders"
    | "tracking"
    | "fleet"
    | "recommendations"
    | "operations"
    | "users"
    | "copilot"
    | "voice"
    | "events"
    | "audit"
    | "driver"
    | "settings";
}) {
  const common = {
    viewBox: "0 0 24 24",
    width: 18,
    height: 18,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  if (name === "dashboard") {
    return (
      <svg {...common}>
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
      </svg>
    );
  }
  if (name === "orders") {
    return (
      <svg {...common}>
        <path d="M7 4.5h10a1.5 1.5 0 0 1 1.5 1.5v13l-3-1.6-3 1.6-3-1.6-3 1.6V6A1.5 1.5 0 0 1 7 4.5Z" />
        <path d="M9 9h6M9 12.5h6" />
      </svg>
    );
  }
  if (name === "tracking") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3.5v2.2M12 18.3V20.5M3.5 12h2.2M18.3 12H20.5" />
        <circle cx="12" cy="12" r="7.2" />
      </svg>
    );
  }
  if (name === "fleet") {
    return (
      <svg {...common}>
        <path d="M3.5 15.5V9.8A1.8 1.8 0 0 1 5.3 8h8.2l3.4 3.4H19a1.5 1.5 0 0 1 1.5 1.5v2.6" />
        <circle cx="7.2" cy="16.8" r="1.7" />
        <circle cx="16.6" cy="16.8" r="1.7" />
        <path d="M3.5 15.5h1.8M9 15.5h5.8M18.4 15.5H20.5" />
      </svg>
    );
  }
  if (name === "users") {
    return (
      <svg {...common}>
        <circle cx="9" cy="8.5" r="2.4" />
        <path d="M4.8 17.2c.5-2.4 2.2-3.6 4.2-3.6s3.7 1.2 4.2 3.6" />
        <circle cx="16.2" cy="9.2" r="2" />
        <path d="M15.2 13.8c1.7.3 3 1.4 3.5 3.4" />
      </svg>
    );
  }
  if (name === "copilot" || name === "recommendations") {
    return (
      <svg {...common}>
        <path d="M12 3.8 13.7 9h5.5l-4.4 3.3 1.7 5.2L12 14.4 7.5 17.5l1.7-5.2L4.8 9h5.5L12 3.8Z" />
      </svg>
    );
  }
  if (name === "voice") {
    return (
      <svg {...common}>
        <rect x="9" y="4" width="6" height="10" rx="3" />
        <path d="M7 11a5 5 0 0 0 10 0M12 16v4" />
      </svg>
    );
  }
  if (name === "events" || name === "audit") {
    return (
      <svg {...common}>
        <path d="M7 5h10v14H7z" />
        <path d="M9.5 9h5M9.5 12.5h5M9.5 16h3" />
      </svg>
    );
  }
  if (name === "driver") {
    return (
      <svg {...common}>
        <circle cx="12" cy="8" r="2.6" />
        <path d="M6.5 18c.7-3 2.6-4.5 5.5-4.5s4.8 1.5 5.5 4.5" />
      </svg>
    );
  }
  if (name === "settings") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 4.5v2M12 17.5v2M4.5 12h2M17.5 12h2M6.4 6.4l1.4 1.4M16.2 16.2l1.4 1.4M17.6 6.4l-1.4 1.4M7.8 16.2l-1.4 1.4" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M5 7h14M5 12h14M5 17h9" />
    </svg>
  );
}
