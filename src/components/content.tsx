import Link from "next/link";
import type { ReactNode } from "react";
import { LEGAL_DRAFT_NOTICE } from "@/lib/company";

/**
 * Shared building blocks for the public content pages (about, pricing, legal,
 * help, status, ...). Keeping the layout here means every new page inherits the
 * same hero, heading hierarchy and mobile behaviour as the marketing site.
 */

export function PageHero({
  eyebrow,
  title,
  lead,
  children,
}: {
  eyebrow?: string;
  title: string;
  lead?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="container">
      <header className="page-hero">
        {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
        <h1>{title}</h1>
        {lead ? <p className="lead">{lead}</p> : null}
        {children}
      </header>
    </div>
  );
}

export type LegalSection = {
  id: string;
  heading: string;
  body: ReactNode;
};

/**
 * Renders a long-form policy/legal document with an on-page table of contents
 * and a prominent "draft — pending review" banner. The banner is intentional:
 * unreviewed policies must never read as final. Replace `draft={false}` only
 * after the legal review checklist is signed off.
 */
export function LegalDoc({
  title,
  category,
  updated,
  intro,
  sections,
  draft = true,
}: {
  title: string;
  category: string;
  updated: string;
  intro: ReactNode;
  sections: LegalSection[];
  draft?: boolean;
}) {
  return (
    <>
      <PageHero eyebrow={category} title={title} lead={intro} />

      <div className="container" style={{ padding: "36px 24px 80px" }}>
        <div className="docs">
          <aside className="docs-nav">
            <span className="muted small" style={{ padding: "0 11px 8px" }}>
              ON THIS PAGE
            </span>
            {sections.map((s) => (
              <a key={s.id} href={`#${s.id}`}>
                {s.heading}
              </a>
            ))}
          </aside>

          <article className="prose">
            <p className="updated">Last updated: {updated}</p>

            {draft ? (
              <div className="review-banner">
                <b>Draft — pending professional review.</b> {LEGAL_DRAFT_NOTICE}
              </div>
            ) : null}

            {sections.map((s) => (
              <section id={s.id} key={s.id}>
                <h2>{s.heading}</h2>
                {s.body}
              </section>
            ))}

            <p style={{ marginTop: 40 }}>
              <Link href="/contact">Contact us</Link> with any question about this
              document.
            </p>
          </article>
        </div>
      </div>
    </>
  );
}
