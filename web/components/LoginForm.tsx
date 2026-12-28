"use client";

import Link from "next/link";

import { useEffect, useState } from "react";
import { BrandMark } from "@/components/Brand";
import { usePreferences } from "@/components/Preferences";

const ZONES = ["Baner", "Hadapsar", "Hinjewadi", "Kharadi", "Kothrud", "Shivajinagar"];

export function LoginForm() {
  const { tx } = usePreferences();
  const [openFaq, setOpenFaq] = useState("faq1");
  const [intro, setIntro] = useState<"hold" | "reveal" | "done">("hold");

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      const frame = requestAnimationFrame(() => setIntro("done"));
      return () => cancelAnimationFrame(frame);
    }
    const reveal = window.setTimeout(() => setIntro("reveal"), 1500);
    const done = window.setTimeout(() => setIntro("done"), 2300);
    return () => {
      window.clearTimeout(reveal);
      window.clearTimeout(done);
    };
  }, []);

  return (
    <div className={`landing landing-${intro}`} data-testid="login-screen">
      {intro !== "done" ? (
        <div className="landing-intro" aria-hidden="true">
          <BrandMark size={64} />
          <p>{tx("landIntro")}</p>
          <span className="landing-intro-line" />
        </div>
      ) : null}

      <header className="landing-top">
        <Link className="landing-brand" href="/">
          <BrandMark size={26} />
          <strong>{tx("product")}</strong>
        </Link>
        <nav className="landing-nav" aria-label={tx("product")}>
          <a href="#desk">{tx("landNavServices")}</a>
          <a href="#how">{tx("landNavHow")}</a>
          <a href="#drivers">{tx("landNavDrivers")}</a>
        </nav>
        <div className="landing-top-actions">
          <a className="landing-text-link" href="/signin">
            {tx("signIn")}
          </a>
          <a className="landing-signin" href="/signup">
            {tx("signUp")}
          </a>
        </div>
      </header>

      <section className="landing-hero" id="top">
        <BrandMark size={72} />
        <p className="landing-kicker">{tx("landHeroKicker")}</p>
        <h1>
          {tx("landHeroLine1")}
          <em>{tx("landHeroLine2")}</em>
        </h1>
        <p className="landing-lead">{tx("landHeroLead")}</p>
        <p className="landing-city">
          <span>{tx("landCity")}</span>
          <strong data-testid="city-label">{tx("city")}</strong>
        </p>
        <div className="landing-hero-actions">
          <a className="landing-signin" href="/signin">
            {tx("landEstimate")}
          </a>
          <a className="landing-ghost" href="#how">
            {tx("landSeeHow")}
          </a>
        </div>
        <div className="landing-hero-meta">
          <span>{tx("landHeroLeft")}</span>
          <span>{tx("landHeroRight")}</span>
        </div>
      </section>

      <section className="landing-belief" id="desk">
        <p className="landing-kicker">{tx("landBeliefKicker")}</p>
        <h2>
          {tx("landBeliefTitle")}
          <em>{tx("landBeliefLine")}</em>
        </h2>
        <p>{tx("landBeliefBody")}</p>
      </section>

      <section className="landing-section" id="how">
        <p className="landing-kicker">{tx("landNavHow")}</p>
        <h2>
          {tx("landHow")}
          <em>{tx("landHowLine")}</em>
        </h2>
        <ol className="landing-steps">
          <li>
            <span>01</span>
            <div>
              <strong>{tx("landStep1Title")}</strong>
              <p>{tx("landStep1")}</p>
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <strong>{tx("landStep2Title")}</strong>
              <p>{tx("landStep2")}</p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <strong>{tx("landStep3Title")}</strong>
              <p>{tx("landStep3")}</p>
            </div>
          </li>
        </ol>
      </section>

      <section className="landing-section landing-board" id="drivers">
        <p className="landing-kicker">{tx("landPreviewLive")}</p>
        <h2>{tx("landServices")}</h2>
        <div className="landing-preview">
          <div className="landing-preview-head">
            <strong>{tx("landPreviewLive")}</strong>
            <span>{tx("city")}</span>
          </div>
          <div className="landing-preview-stats">
            <article>
              <span>{tx("landPreviewOpen")}</span>
              <strong>10</strong>
            </article>
            <article>
              <span>{tx("landPreviewFree")}</span>
              <strong>50</strong>
            </article>
            <article>
              <span>{tx("landPreviewLate")}</span>
              <strong>4</strong>
            </article>
          </div>
          <div className="landing-preview-zones">
            {ZONES.map((zone) => (
              <span key={zone}>{zone}</span>
            ))}
          </div>
          <div className="landing-preview-orders">
            <article className="landing-preview-order">
              <p>PN-2112 · Amar Battery, Hadapsar</p>
              <strong>Spare two-wheeler battery</strong>
              <em>Waiting for a driver</em>
            </article>
            <article className="landing-preview-order">
              <p>PN-2110 · Sahyadri Hospital, Bibwewadi</p>
              <strong>Lab samples, keep cool</strong>
              <em>Late</em>
            </article>
          </div>
        </div>
        <div className="landing-cards">
          <article className="landing-card">
            <p>{tx("landServiceDesk")}</p>
            <h3>{tx("landServiceDeskBody")}</h3>
          </article>
          <article className="landing-card">
            <p>{tx("landServiceMap")}</p>
            <h3>{tx("landServiceMapBody")}</h3>
          </article>
          <article className="landing-card">
            <p>{tx("landServiceDriver")}</p>
            <h3>{tx("landServiceDriverBody")}</h3>
          </article>
          <article className="landing-card">
            <p>{tx("landServiceCopilot")}</p>
            <h3>{tx("landServiceCopilotBody")}</h3>
          </article>
        </div>
      </section>

      <section className="landing-stats">
        <div>
          <article>
            <strong>50</strong>
            <span>{tx("landStatDrivers")}</span>
          </article>
          <article>
            <strong>6</strong>
            <span>{tx("landStatZones")}</span>
          </article>
          <article>
            <strong>12</strong>
            <span>{tx("landStatOrders")}</span>
          </article>
          <article>
            <strong>{tx("city")}</strong>
            <span>{tx("landStatCity")}</span>
          </article>
        </div>
      </section>

      <section className="landing-section landing-faq" id="questions">
        <p className="landing-kicker">{tx("landFaq")}</p>
        <h2>{tx("landFaqTitle")}</h2>
        {[
          ["faq1", tx("landFaq1"), tx("landFaq1a")],
          ["faq2", tx("landFaq2"), tx("landFaq2a")],
          ["faq3", tx("landFaq3"), tx("landFaq3a")],
        ].map(([id, question, answer]) => (
          <article key={id}>
            <button type="button" onClick={() => setOpenFaq(openFaq === id ? "" : id)}>
              {question}
            </button>
            {openFaq === id ? <p>{answer}</p> : null}
          </article>
        ))}
      </section>

      <footer className="landing-foot">
        <div className="landing-foot-grid">
          <div className="landing-foot-brand">
            <div className="landing-brand">
              <BrandMark size={28} />
              <strong>{tx("product")}</strong>
            </div>
            <p>{tx("landFooter")}</p>
            <a className="landing-signin" href="/signin">
              {tx("landFootSignIn")}
            </a>
          </div>
          <div>
            <h2>{tx("landFootDesk")}</h2>
            <a href="#desk">{tx("landNavServices")}</a>
            <a href="#how">{tx("landNavHow")}</a>
            <a href="#drivers">{tx("landNavDrivers")}</a>
            <a href="/signin">{tx("signIn")}</a>
            <a href="/signup">{tx("signUp")}</a>
          </div>
          <div>
            <h2>{tx("landFootServices")}</h2>
            <a href="#drivers">{tx("landServiceDesk")}</a>
            <a href="#drivers">{tx("landServiceMap")}</a>
            <a href="#drivers">{tx("landServiceDriver")}</a>
            <a href="#drivers">{tx("landServiceCopilot")}</a>
          </div>
          <div>
            <h2>{tx("landFootSupport")}</h2>
            <a href="#questions">{tx("landFaq")}</a>
            <a href="/signin">{tx("loginDispatchHint")}</a>
            <a href="/signin">{tx("loginDriverHint")}</a>
          </div>
          <div>
            <h2>{tx("landFootZones")}</h2>
            {ZONES.map((zone) => (
              <span key={zone}>{zone}</span>
            ))}
          </div>
        </div>
        <div className="landing-foot-office">
          <h2>{tx("landFootOffice")}</h2>
          <p>{tx("landFootOfficeBody")}</p>
          <div className="landing-foot-line">
            <span>{tx("landFootCopy")}</span>
            <span>{tx("landFootLine")}</span>
            <span>{tx("landFootCity")}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
