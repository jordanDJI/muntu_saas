"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { supabase } from "../lib/api";
import { LangSelector, useLanguage, type Lang } from "../contexts/LanguageContext";
import CookieBanner from "../components/CookieBanner";
import { serializeJsonLd } from "../lib/jsonLd";
import { getLang, translations } from "../lib/i18n";

const FAQ_KEYS = [
  ["lp_faq1_q", "lp_faq1_a"],
  ["lp_faq2_q", "lp_faq2_a"],
  ["lp_faq3_q", "lp_faq3_a"],
  ["lp_faq4_q", "lp_faq4_a"],
  ["lp_faq5_q", "lp_faq5_a"],
  ["lp_faq6_q", "lp_faq6_a"],
] as const;

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

type Testimonial = { id: string; name: string; role?: string; text: string; initials?: string; bg_color: string; text_color: string; sort_order: number };

// Témoignages affichés tant qu'aucun n'est publié depuis l'admin. Rôle et texte
// sont dans les traductions (lp_default_testis), dans le même ordre.
const DEFAULT_TESTIMONIALS: Omit<Testimonial, "role" | "text">[] = [
  { id: "1", name: "Josiane Yollande", initials: "JY", bg_color: "rgba(13,75,88,.4)",     text_color: "var(--l-teal-xl)", sort_order: 1 },
  { id: "2", name: "Thierry Bales",    initials: "TB", bg_color: "rgba(170,189,216,.15)", text_color: "var(--l-blue)",    sort_order: 2 },
  { id: "3", name: "Samy Glo",         initials: "SG", bg_color: "rgba(221,170,64,.15)",  text_color: "var(--l-gold)",    sort_order: 3 },
];

// Écrit à la main plutôt qu'avec Intl : la page est rendue côté serveur (Node)
// puis hydratée, et le navigateur n'a pas toujours les mêmes données ICU (type
// d'espace insécable) — un écart de caractère casse l'hydratation.
function formatPrice(n: number, lang: Lang) {
  const [int, dec] = n.toFixed(2).split(".");
  if (lang === "en") return `€${int}.${dec}`;
  if (lang === "nl") return `€\u00a0${int},${dec}`;
  return `${int},${dec}\u00a0€`;
}

// Dans une traduction, « **texte** » est affiché en gras.
function withBold(s: string) {
  return s.split("**").map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));
}

export default function LandingPage() {
  const router = useRouter();
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null);
  const [navScrolled, setNavScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [tenantCount, setTenantCount] = useState<number | null>(null);
  const [apiTestimonials, setApiTestimonials] = useState<Testimonial[] | null>(null);
  // Parrainage : un visiteur arrivé par le badge d'un site client ou par un lien
  // de parrainage (?ref=slug) garde son code jusqu'à l'inscription.
  const [signupHref, setSignupHref] = useState("/onboarding");
  const { t, lang } = useLanguage();

  const testimonials: Testimonial[] = apiTestimonials
    ?? DEFAULT_TESTIMONIALS.map((d, i) => ({ ...d, ...t.lp_default_testis[i] }));
  const price = (n: number) => formatPrice(n, lang);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get("ref");
    if (!ref) return;
    const next = new URLSearchParams({ ref });
    const via = params.get("via");
    if (via) next.set("via", via);
    setSignupHref(`/onboarding?${next.toString()}`);
  }, []);

  // Supabase redirige les erreurs OTP vers le Site URL (klientys.co/#error=...)
  // On intercepte le hash et on renvoie vers /login avec un message lisible
  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (!hash.includes("error=")) return;
    const params = new URLSearchParams(hash.slice(1));
    const code = params.get("error_code") ?? "";
    // getLang() et non `t` : cet effet s'exécute avant que le LanguageProvider
    // n'ait appliqué la langue du visiteur (son effet passe après celui-ci).
    const tl = translations[getLang()];
    const desc = params.get("error_description") ?? tl.lp_auth_invalid;
    const msg = code === "otp_expired"
      ? tl.lp_auth_expired
      : decodeURIComponent(desc.replace(/\+/g, " "));
    window.history.replaceState(null, "", "/");
    router.replace(`/login?auth_error=${encodeURIComponent(msg)}`);
  }, [router]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setLoggedIn(!!session));
  }, []);

  useEffect(() => {
    fetch(`${API_URL}/api/v1/public/stats`)
      .then((r) => r.json())
      .then((d) => setTenantCount(d.tenant_count ?? null))
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch(`${API_URL}/api/v1/public/testimonials`)
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { if (Array.isArray(d) && d.length > 0) setApiTestimonials(d); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onScroll = () => setNavScrolled(window.scrollY > 20);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Relancé quand les témoignages arrivent de l'API : ils remplacent les cartes
  // par défaut (clés différentes, donc nouveaux éléments) qui, sans ça, ne
  // seraient jamais observées et resteraient à opacity 0.
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("on"); observer.unobserve(e.target); } }),
      { threshold: 0.12 }
    );
    document.querySelectorAll("[data-r]:not(.on)").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [apiTestimonials]);

  useEffect(() => {
    const barsEl = document.getElementById("hero-bars");
    if (!barsEl) return;
    barsEl.querySelectorAll(".lbar").forEach((b) => ((b as HTMLElement).style.height = "0"));
    const bro = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        const heights = [45, 62, 38, 80, 55, 92, 70];
        barsEl.querySelectorAll(".lbar").forEach((b, i) =>
          setTimeout(() => ((b as HTMLElement).style.height = heights[i] + "%"), i * 80)
        );
        bro.disconnect();
      }
    }, { threshold: 0.3 });
    bro.observe(barsEl);
    return () => bro.disconnect();
  }, []);

  useEffect(() => {
    if (mobileMenuOpen) document.body.style.overflow = "hidden";
    else document.body.style.overflow = "";
    return () => { document.body.style.overflow = ""; };
  }, [mobileMenuOpen]);

  const closeMobile = () => setMobileMenuOpen(false);

  const trackLead = () => {
    if (typeof window === "undefined") return;
    if ((window as any).fbq)  (window as any).fbq("track", "Lead");
    if ((window as any).gtag) (window as any).gtag("event", "generate_lead");
  };

  return (
    <div className="l-page">

      {/* ── MOBILE MENU ── */}
      <div className={`l-mobile-menu${mobileMenuOpen ? " open" : ""}`}>
        <button className="l-mobile-menu-close" onClick={closeMobile} aria-label={t.lp_close}>×</button>
        <a href="#features" onClick={closeMobile}>{t.lp_nav_feat}</a>
        <a href="#how" onClick={closeMobile}>{t.lp_nav_how}</a>
        <a href="#pricing" onClick={closeMobile}>{t.lp_nav_pricing}</a>
        <a href="#faq" onClick={closeMobile}>FAQ</a>
        <div className="l-mobile-menu-cta">
          {loggedIn ? (
            <Link href="/dashboard" className="l-btn l-btn-primary" style={{ justifyContent: "center" }} onClick={closeMobile}>{t.nav_dashboard}</Link>
          ) : (
            <>
              <Link href={signupHref} className="l-btn l-btn-primary" style={{ justifyContent: "center" }} onClick={() => { closeMobile(); trackLead(); }}>{t.lp_nav_start}</Link>
              <Link href="/login" className="l-btn l-btn-ghost" style={{ justifyContent: "center" }} onClick={closeMobile}>{t.lp_nav_login}</Link>
            </>
          )}
        </div>
      </div>

      {/* ── NAV ── */}
      <nav className={`l-nav${navScrolled ? " scrolled" : ""}`}>
        <div className="l-nav-inner">
          <Link href="/" className="l-nav-logo">
            <Image src="/logo.png" alt="Klientys" width={120} height={30} priority />
            Klientys
          </Link>
          <ul className="l-nav-links">
            <li><a href="#features">{t.lp_nav_feat}</a></li>
            <li><a href="#how">{t.lp_nav_how}</a></li>
            <li><a href="#pricing">{t.lp_nav_pricing}</a></li>
            <li><a href="#faq">FAQ</a></li>
          </ul>
          <div className="l-nav-cta">
            <LangSelector />
            {loggedIn ? (
              <Link href="/dashboard" className="l-btn l-btn-primary" style={{ padding: "9px 20px", fontSize: "14px" }}>{t.nav_dashboard}</Link>
            ) : (
              <>
                <Link href="/login" className="l-btn l-btn-ghost" style={{ padding: "9px 20px", fontSize: "14px" }}>{t.lp_nav_login}</Link>
                <Link href={signupHref} className="l-btn l-btn-primary" style={{ padding: "9px 20px", fontSize: "14px" }} onClick={trackLead}>{t.lp_nav_start}</Link>
              </>
            )}
            <button className="l-nav-hamburger" onClick={() => setMobileMenuOpen(true)} aria-label={t.lp_menu}>
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <path d="M2 4h14M2 9h14M2 14h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
              </svg>
              {t.nav_mobile_open}
            </button>
          </div>
        </div>
      </nav>

      {/* ── HERO ── */}
      <section className="l-hero">
        <div className="l-hero-bg" />
        <div className="l-hero-grid" />
        <div className="l-hero-content">
          <div className="l-hero-badge">✦ <span>{t.lp_badge_hl}</span> {t.lp_badge_rest}</div>
          <h1>{t.lp_h1}<br /><span className="l-gradient-text">{t.lp_h1b}</span></h1>
          <p className="l-hero-sub">{t.lp_sub}</p>
          <div className="l-hero-ctas">
            <Link href={signupHref} className="l-btn l-btn-primary l-btn-lg" onClick={trackLead}>
              {t.lp_cta}
            </Link>
            <Link href="/login" className="l-btn l-btn-ghost l-btn-lg">{t.lp_cta2}</Link>
          </div>
          <div className="l-hero-trust">
            {t.lp_hero_trust.map((item, i) => (
              <span key={item} style={{ display: "contents" }}>
                {i > 0 && <span className="l-hero-trust-dot">·</span>}
                <span>✓ {item}</span>
              </span>
            ))}
          </div>
          <div className="l-hero-stats">
            <div className="l-hero-stat"><strong>{tenantCount !== null ? `${tenantCount}+` : "500+"}</strong><span>{t.lp_stat1}</span></div>
            <div className="l-hero-stat"><strong>15 min</strong><span>{t.lp_stat2}</span></div>
            <div className="l-hero-stat"><strong>3×</strong><span>{t.lp_stat3}</span></div>
            <div className="l-hero-stat"><strong>97%</strong><span>{t.lp_stat4}</span></div>
          </div>
        </div>

        <div className="l-hero-visual">
          <div style={{ position: "relative" }}>
            <div className="l-float-card l-float-1">
              <div className="l-float-label">{t.lp_mock_new_appts}</div>
              <div className="l-float-val">↑ +12</div>
              <div style={{ fontSize: "11px", color: "var(--l-text-3)", marginTop: "2px" }}>{t.lp_mock_this_week}</div>
            </div>
            <div className="l-float-card l-float-2">
              <div className="l-float-label">{t.lp_mock_new_lead}</div>
              <div style={{ fontSize: "13px", color: "var(--l-text)", marginTop: "2px" }}>🩺 Marie Dupont</div>
              <div style={{ fontSize: "11px", color: "var(--l-text-3)" }}>{t.lp_mock_ago}</div>
            </div>
            <div className="l-dash-frame">
              <div className="l-dash-bar">
                <div className="l-dash-dot" style={{ background: "#FF5F57" }} />
                <div className="l-dash-dot" style={{ background: "#FEBC2E" }} />
                <div className="l-dash-dot" style={{ background: "#28C840" }} />
                <div style={{ flex: 1, height: "18px", background: "rgba(255,255,255,.06)", borderRadius: "4px", marginLeft: "8px" }} />
              </div>
              <div className="l-dash-body">
                <div className="l-dash-sidebar">
                  {t.lp_mock_nav.map((item, i) => (
                    <div key={item} className={`l-dash-nav-item${i === 0 ? " active" : ""}`}>{item}</div>
                  ))}
                </div>
                <div className="l-dash-main">
                  <div className="l-dash-cards">
                    <div className="l-dash-card">
                      <div className="l-dash-card-label">{t.lp_mock_visitors}</div>
                      <div className="l-dash-card-value">{t.lp_mock_visitors_n}</div>
                      <div className="l-dash-card-delta">{t.lp_mock_visitors_delta}</div>
                    </div>
                    <div className="l-dash-card">
                      <div className="l-dash-card-label">{t.lp_mock_leads}</div>
                      <div className="l-dash-card-value">34</div>
                      <div className="l-dash-card-delta">{t.lp_mock_leads_delta}</div>
                    </div>
                    <div className="l-dash-card">
                      <div className="l-dash-card-label">{t.lp_mock_appts}</div>
                      <div className="l-dash-card-value">21</div>
                      <div className="l-dash-card-delta">{t.lp_mock_appts_delta}</div>
                    </div>
                  </div>
                  <div className="l-dash-chart">
                    <div className="l-dash-chart-title">{t.lp_mock_chart}</div>
                    <div className="l-bars" id="hero-bars">
                      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                        <div key={i} className="lbar" />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── PROFESSIONS ── */}
      <div className="l-logos-section">
        <div className="l-container">
          <div className="l-logos-label">{t.lp_for_pros}</div>
          <div className="l-logos-row">
            {t.lp_professions.map((p) => (
              <span key={p} className="l-logo-item">{p}</span>
            ))}
          </div>
        </div>
      </div>

      {/* ── FEATURES ── */}
      <section className="l-features" id="features">
        <div className="l-container">
          <div className="l-section-tag" data-r=""><div className="l-tag">✦ {t.lp_feat_tag}</div></div>
          <h2 className="l-section-h2" data-r="" data-d="1">{t.lp_feat_h2a}<br /><span className="l-gradient-text">{t.lp_feat_h2b}</span></h2>
          <p className="l-section-sub" data-r="" data-d="2">{t.lp_feat_sub}</p>
          <div className="l-features-grid">

            <div className="l-feat-card gold" data-r="" data-d="1">
              <div className="l-feat-icon">⚡</div>
              <h3>{t.lp_feat1_t}</h3>
              <p>{t.lp_feat1_d}</p>
              <ul className="l-feat-list">
                {t.lp_feat1_list.map((li) => <li key={li}>{li}</li>)}
              </ul>
            </div>

            <div className="l-feat-card blue" data-r="" data-d="2">
              <div className="l-feat-icon">📅</div>
              <h3>{t.lp_feat2_t}</h3>
              <p>{t.lp_feat2_d}</p>
              <ul className="l-feat-list">
                {t.lp_feat2_list.map((li) => <li key={li}>{li}</li>)}
              </ul>
            </div>

            <div className="l-feat-card teal" data-r="" data-d="3">
              <div className="l-feat-icon">🤖</div>
              <h3>{t.lp_feat3_t}</h3>
              <p>{t.lp_feat3_d}</p>
              <ul className="l-feat-list">
                {t.lp_feat3_list.map((li) => <li key={li}>{li}</li>)}
              </ul>
            </div>

            <div className="l-feat-card purple" data-r="" data-d="4">
              <div className="l-feat-icon">🧾</div>
              <h3>{t.lp_feat4_t}</h3>
              <p>{t.lp_feat4_d}</p>
              <ul className="l-feat-list">
                {t.lp_feat4_list.map((li) => <li key={li}>{li}</li>)}
              </ul>
            </div>

          </div>
        </div>
      </section>

      {/* ── HOW IT WORKS ── */}
      <section className="l-how" id="how">
        <div className="l-container">
          <div className="l-section-tag" data-r=""><div className="l-tag">✦ {t.lp_how_tag}</div></div>
          <h2 className="l-section-h2" data-r="" data-d="1">{t.lp_how_h2a}<br /><span className="l-gradient-text">{t.lp_how_h2b}</span></h2>
          <div className="l-steps">
            <div className="l-step" data-r="" data-d="1">
              <div className="l-step-num">1</div>
              <h3>{t.lp_step1_t}</h3>
              <p>{t.lp_step1_d}</p>
            </div>
            <div className="l-step" data-r="" data-d="2">
              <div className="l-step-num">2</div>
              <h3>{t.lp_step2_t}</h3>
              <p>{t.lp_step2_d}</p>
            </div>
            <div className="l-step" data-r="" data-d="3">
              <div className="l-step-num">3</div>
              <h3>{t.lp_step3_t}</h3>
              <p>{t.lp_step3_d}</p>
            </div>
          </div>
        </div>
      </section>

      {/* ── STATS ── */}
      <section className="l-stats">
        <div className="l-container">
          <div className="l-stats-grid" data-r="">
            <div className="l-stat-item">
              <div className="l-stat-num l-gradient-text">{tenantCount !== null ? `${tenantCount}+` : "500+"}</div>
              <div className="l-stat-label" style={{ whiteSpace: "pre-line" }}>{t.lp_sstat1}</div>
            </div>
            <div className="l-stat-item">
              <div className="l-stat-num l-gradient-text">15 min</div>
              <div className="l-stat-label" style={{ whiteSpace: "pre-line" }}>{t.lp_sstat2}</div>
            </div>
            <div className="l-stat-item">
              <div className="l-stat-num l-gradient-text">3×</div>
              <div className="l-stat-label" style={{ whiteSpace: "pre-line" }}>{t.lp_sstat3}</div>
            </div>
            <div className="l-stat-item">
              <div className="l-stat-num l-gradient-text">97%</div>
              <div className="l-stat-label" style={{ whiteSpace: "pre-line" }}>{t.lp_sstat4}</div>
            </div>
          </div>
        </div>
      </section>

      {/* ── TESTIMONIALS (moved before pricing) ── */}
      <section className="l-testimonials">
        <div className="l-container">
          <div className="l-section-tag" data-r=""><div className="l-tag">✦ {t.lp_testi_tag}</div></div>
          <h2 className="l-section-h2" data-r="" data-d="1">{t.lp_testi_h2a}<span className="l-gradient-text">{t.lp_testi_h2b}</span></h2>
          <div className="l-testi-grid" style={{ marginTop: "48px" }}>
            {testimonials.map((testi, i) => (
              <div key={testi.id} className="l-testi-card" data-r="" data-d={String(i + 1)}>
                <div className="l-testi-stars">★★★★★</div>
                <p className="l-testi-text">&quot;{testi.text}&quot;</p>
                <div className="l-testi-author">
                  <div className="l-testi-avatar" style={{ background: testi.bg_color, color: testi.text_color }}>
                    {testi.initials || testi.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <div className="l-testi-name">{testi.name}</div>
                    <div className="l-testi-role">{testi.role}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── TRUST BAR ── */}
      <div className="l-trust-bar">
        <div className="l-trust-item"><span className="l-trust-icon">🔒</span>{t.lp_trust_stripe}</div>
        <div className="l-trust-item"><span className="l-trust-icon">🇪🇺</span>{t.lp_trust_gdpr}</div>
        <div className="l-trust-item"><span className="l-trust-icon">✕</span>{t.lp_trust_cancel}</div>
        <div className="l-trust-item"><span className="l-trust-icon">💬</span>{t.lp_trust_support}</div>
      </div>

      {/* ── PRICING ── */}
      <section className="l-pricing" id="pricing">
        <div className="l-container">
          <div className="l-section-tag" data-r=""><div className="l-tag">✦ {t.lp_price_tag}</div></div>
          <h2 className="l-section-h2" data-r="" data-d="1">{t.lp_price_h2a}<br /><span className="l-gradient-text">{t.lp_price_h2b}</span></h2>
          <p className="l-section-sub" data-r="" data-d="2">{t.lp_price_sub}</p>
          <div className="l-pricing-grid">

            <div className="l-price-card" data-r="" data-d="1">
              <div className="l-price-plan">{t.lp_plan1_n}</div>
              <div className="l-price-amount">
                <span style={{ fontSize: "38px", fontWeight: 700, letterSpacing: "-.02em" }}>{price(29.9)}</span>
                <span style={{ fontSize: "14px", color: "var(--l-text-3)", marginLeft: "4px" }}>{t.lp_per_month}</span>
              </div>
              <p className="l-price-desc">{t.lp_plan1_d}</p>
              <div className="l-price-divider" />
              <ul className="l-price-features">
                {t.lp_plan1_list.map((li) => <li key={li}>{withBold(li)}</li>)}
              </ul>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
                <Link href={signupHref} className="l-btn l-btn-ghost" style={{ width: "100%", justifyContent: "center", whiteSpace: "nowrap" }} onClick={trackLead}>{t.lp_waitlist}</Link>
                <span style={{ fontSize: "12px", visibility: "hidden" }}>placeholder</span>
              </div>
            </div>

            <div className="l-price-card featured" data-r="" data-d="2">
              <div className="l-price-badge">{t.lp_popular}</div>
              <div className="l-price-plan">{t.lp_plan2_n}</div>
              <div className="l-price-amount">
                <span style={{ fontSize: "38px", fontWeight: 700, color: "var(--l-gold)", letterSpacing: "-.02em" }}>{price(59.9)}</span>
                <span style={{ fontSize: "14px", color: "var(--l-text-3)", marginLeft: "4px" }}>{t.lp_per_month}</span>
              </div>
              <p className="l-price-desc">{t.lp_plan2_d}</p>
              <div className="l-price-divider" />
              <ul className="l-price-features">
                {t.lp_plan2_list.map((li) => <li key={li}>{withBold(li)}</li>)}
              </ul>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
                <Link href={signupHref} className="l-btn l-btn-primary l-btn-featured" style={{ width: "100%", justifyContent: "center", whiteSpace: "nowrap" }} onClick={trackLead}>{t.lp_waitlist_arr}</Link>
                <span style={{ fontSize: "12px", color: "var(--l-text-3)" }}>{t.lp_price_trial_note}</span>
              </div>
            </div>

            <div className="l-price-card" data-r="" data-d="3">
              <div className="l-price-plan">{t.lp_plan3_n}</div>
              <div className="l-price-amount">
                <span style={{ fontSize: "38px", fontWeight: 700, letterSpacing: "-.02em" }}>{price(99.9)}</span>
                <span style={{ fontSize: "14px", color: "var(--l-text-3)", marginLeft: "4px" }}>{t.lp_per_month}</span>
              </div>
              <p className="l-price-desc">{t.lp_plan3_d}</p>
              <div className="l-price-divider" />
              <ul className="l-price-features">
                {t.lp_plan3_list.map((li) => <li key={li}>{withBold(li)}</li>)}
              </ul>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
                <Link href={signupHref} className="l-btn l-btn-ghost" style={{ width: "100%", justifyContent: "center", whiteSpace: "nowrap" }} onClick={trackLead}>{t.lp_waitlist}</Link>
                <span style={{ fontSize: "12px", visibility: "hidden" }}>placeholder</span>
              </div>
            </div>

          </div>
          <p style={{ textAlign: "center", fontSize: "13px", color: "var(--l-text-3)", marginTop: "24px" }}>
            {t.lp_price_footer}
          </p>
        </div>
      </section>

      {/* ── FAQ ── */}
      <section className="l-faq" id="faq">
        <div className="l-container">
          <div className="l-section-tag" data-r=""><div className="l-tag">✦ {t.lp_faq_tag}</div></div>
          <h2 className="l-section-h2" data-r="" data-d="1">{t.lp_faq_h2a}<br /><span className="l-gradient-text">{t.lp_faq_h2b}</span></h2>
          <div className="l-faq-list">
            {FAQ_KEYS.map(([qKey, aKey], i) => (
              <div key={i} data-r="" data-d={String(Math.min(i + 1, 4))}>
                <div className={`l-faq-item${openFaq === i ? " open" : ""}`}>
                  <div className="l-faq-q" onClick={() => setOpenFaq(openFaq === i ? null : i)}>
                    <span>{t[qKey]}</span>
                    <span className="l-faq-chevron">
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                        <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                    </span>
                  </div>
                  <div className="l-faq-a">
                    <div className="l-faq-a-inner">{t[aKey]}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── FINAL CTA ── */}
      <section className="l-cta-section">
        <div className="l-container">
          <div data-r="">
            <h2>{t.lp_final_h2a}<br /><span className="l-gradient-text">{t.lp_final_h2b}</span></h2>
            <p style={{ whiteSpace: "pre-line" }}>{t.lp_final_sub}</p>
            <div className="l-cta-group">
              <Link href={signupHref} className="l-btn l-btn-primary l-btn-lg" onClick={trackLead}>{t.lp_final_cta}</Link>
              <Link href="/login" className="l-btn l-btn-ghost l-btn-lg">{t.lp_cta2}</Link>
            </div>
            <p className="l-cta-note">{t.lp_final_note}</p>
          </div>
        </div>
      </section>

      {/* ── FOOTER ── */}
      <footer className="l-footer">
        <div className="l-footer-inner">
          <div className="l-footer-top">
            <div>
              <Link href="/" className="l-footer-logo">
                <Image src="/logo.png" alt="Klientys" width={112} height={28} />
                Klientys
              </Link>
              <p className="l-footer-desc">{t.lp_footer_desc}</p>
            </div>
            <div className="l-footer-col">
              <h4>{t.lp_footer_prod}</h4>
              <a href="#features">{t.lp_nav_feat}</a>
              <a href="#pricing">{t.lp_nav_pricing}</a>
              <a href="#how">{t.lp_nav_how}</a>
              <a href="#faq">FAQ</a>
            </div>
            <div className="l-footer-col">
              <h4>{t.lp_footer_access}</h4>
              <Link href="/login">{t.lp_nav_login}</Link>
              <Link href={signupHref}>{t.lp_footer_create}</Link>
              <Link href="/blog">Blog</Link>
              <Link href="/outils/demande-locale">{t.lp_footer_tool}</Link>
            </div>
            <div className="l-footer-col">
              <h4>{t.lp_footer_contact_h}</h4>
              <a href="mailto:support@klientys.co">support@klientys.co</a>
            </div>
            <div className="l-footer-col">
              <h4>{t.lp_footer_legal}</h4>
              <Link href="/legal/cgu">{t.lp_footer_cgu}</Link>
              <Link href="/legal/privacy">{t.lp_footer_privacy}</Link>
              <Link href="/legal/mentions">{t.lp_footer_mentions}</Link>
            </div>
          </div>
          <div className="l-footer-bottom">
            <span>© {new Date().getFullYear()} Klientys. {t.land_footer_rights}</span>
            <LangSelector />
          </div>
        </div>
      </footer>

      {/* ── FAQPage schema.org ── */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd({
            "@context": "https://schema.org",
            "@type": "FAQPage",
            // Mêmes questions que la FAQ affichée, dans la langue affichée.
            mainEntity: FAQ_KEYS.map(([qKey, aKey]) => ({
              "@type": "Question",
              name: t[qKey],
              acceptedAnswer: { "@type": "Answer", text: t[aKey] },
            })),
          }),
        }}
      />

      {/* ── STICKY MOBILE CTA ── */}
      <div className="l-sticky-cta">
        <Link href={signupHref} className="l-btn l-btn-primary" style={{ flex: 1, justifyContent: "center" }} onClick={trackLead}>{t.lp_nav_start}</Link>
        <Link href="/login" className="l-btn l-btn-ghost" style={{ padding: "12px 20px" }}>{t.lp_nav_login}</Link>
      </div>

      <CookieBanner privacyUrl="/legal/privacy" lang={lang} />

    </div>
  );
}
