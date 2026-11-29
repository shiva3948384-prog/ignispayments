"use client";

// Route-level error boundary. When a server component fails (for example a
// database hiccup on the dashboard), Next renders this instead of a raw 500 —
// the visitor gets a calm retry affordance rather than an error page.
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="container" style={{ maxWidth: 560, margin: "0 auto", padding: "72px 24px", textAlign: "center" }}>
      <h1 style={{ marginBottom: 8 }}>Something went wrong</h1>
      <p style={{ opacity: 0.75, marginBottom: 24 }}>
        The server hit a temporary problem. Please try again in a moment.
      </p>
      <button className="btn btn-primary" onClick={() => reset()}>
        Try again
      </button>
      {error.digest ? (
        <p style={{ opacity: 0.4, fontSize: 12, marginTop: 16 }}>
          ref: {error.digest}
        </p>
      ) : null}
    </div>
  );
}
