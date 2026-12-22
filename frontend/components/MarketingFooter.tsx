"use client";
import Link from "next/link";
import { LangSelector, useLanguage } from "../contexts/LanguageContext";
import { FRAME_T } from "./marketingFrameI18n";

export default function MarketingFooter() {
  const { lang } = useLanguage();
  const f = FRAME_T[lang];
  return (
    <footer className="l-footer" style={{ background: "var(--l-bg)" }}>
      <div className="l-footer-inner">
        <div className="l-footer-top">
          {/* Brand */}
          <div>
            <Link href="/" className="l-footer-logo">
              <img src="/logo.png" alt="Klientys" style={{ height: "28px", width: "auto" }} />
              Klientys
            </Link>
            <p className="l-footer-desc">{f.footerDesc}</p>
          </div>

          {/* Produit */}
          <div className="l-footer-col">
            <h4>{f.product}</h4>
            <Link href="/#features">{f.features}</Link>
            <Link href="/#pricing">{f.pricing}</Link>
            <Link href="/#how">{f.howItWorks}</Link>
            <Link href="/#faq">FAQ</Link>
          </div>

          {/* Métiers */}
          <div className="l-footer-col">
            <h4>{f.trades}</h4>
            <Link href="/site-internet-pour/kinesitherapeute">{f.physio}</Link>
            <Link href="/site-internet-pour/infirmier-liberal">{f.nurse}</Link>
            <Link href="/site-internet-pour/plombier">{f.plumber}</Link>
            <Link href="/site-internet-pour/coach-sportif">{f.sportsCoach}</Link>
            <Link href="/site-internet-pour">{f.allTrades}</Link>
          </div>

          {/* Accès */}
          <div className="l-footer-col">
            <h4>{f.access}</h4>
            <Link href="/login">{f.login}</Link>
            <Link href="/onboarding">{f.createSite}</Link>
            <Link href="/blog">{f.blog}</Link>
            <Link href="/annuaire">{f.directory}</Link>
          </div>

          {/* Légal */}
          <div className="l-footer-col">
            <h4>{f.legal}</h4>
            <Link href="/legal/cgu">{f.terms}</Link>
            <Link href="/legal/privacy">{f.privacy}</Link>
            <Link href="/legal/dpa">{f.dpa}</Link>
            <Link href="/legal/sous-traitants">{f.subprocessors}</Link>
            <Link href="/legal/mentions">{f.legalNotice}</Link>
            <a href="mailto:support@klientys.co">support@klientys.co</a>
          </div>
        </div>

        <div className="l-footer-bottom">
          <span>© {new Date().getFullYear()} Klientys. {f.rights}</span>
          <span style={{ color: "var(--l-text-3)", fontSize: "12px" }}>{f.tagline}</span>
          <LangSelector />
        </div>
      </div>
    </footer>
  );
}
