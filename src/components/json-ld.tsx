/**
 * Renders a schema.org JSON-LD block.
 *
 * The payload is always our own static data (never user input), and "<" is
 * escaped so the surrounding <script> tag can never be broken out of.
 */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replace(/</g, "\\u003c"),
      }}
    />
  );
}
