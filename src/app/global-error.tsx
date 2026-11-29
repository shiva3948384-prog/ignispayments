"use client";

// Root-level error boundary.
//
// `src/app/error.tsx` catches failures inside the app's route segments, but an
// error thrown by the root layout itself can only be caught by `global-error`.
// Because it replaces the root layout, it must render its own <html>/<body> and
// cannot rely on the global stylesheet — so the few styles needed are inline.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#ffffff",
          color: "#1c1235",
          fontFamily:
            "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
          padding: 24,
        }}
      >
        <div style={{ maxWidth: 480, textAlign: "center" }}>
          <h1 style={{ fontSize: 28, letterSpacing: "-0.02em", margin: "0 0 12px" }}>
            Something went wrong
          </h1>
          <p style={{ color: "#6a6285", lineHeight: 1.6, margin: "0 0 24px" }}>
            The application hit an unexpected problem while loading. Please try
            again.
          </p>
          <button
            onClick={() => reset()}
            style={{
              background: "#7c3aed",
              color: "#ffffff",
              border: "none",
              borderRadius: 10,
              padding: "12px 22px",
              fontSize: 15,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
          {error.digest ? (
            <p style={{ color: "#9a92b5", fontSize: 12, marginTop: 18 }}>
              ref: {error.digest}
            </p>
          ) : null}
        </div>
      </body>
    </html>
  );
}
