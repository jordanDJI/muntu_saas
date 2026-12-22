"use client";
import { useEffect, useState, useCallback } from "react";
import { supabase } from "../../../lib/api";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

const K = {
  teal: "#0D4B58", tealL: "#1A6E82", tealXL: "#2A8FA5",
  gold: "#DDAA40",
  card: "#0D1B25", card2: "#0A1520",
  border: "rgba(170,189,216,0.10)",
  text: "#EEF2F5", muted: "#8BA5B0",
  danger: "#E06060", success: "#4ACA7A",
};

async function adminFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}`, ...(options.headers ?? {}) },
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.detail || `HTTP ${res.status}`); }
  return res.json();
}

// Les huit premières = univers du plan éditorial (catégories posées par l'agent de contenu,
// docs/seo/content-agent-prompt.md étape 7) ; les suivantes restent pour les articles existants.
const BLOG_CATEGORIES = [
  "Acquisition clients", "Comparatifs", "Organisation", "Agents IA", "Facturation", "Pilotage",
  "Relation client", "RGPD & sécurité", "Prix & ROI", "Outils", "Témoignages", "Actualités",
];
const BLOG_METIERS = ["Santé", "Artisans & services", "Beauté", "Coaching", "Finance", "Restaurant", "Commerce"];

type BlogPost = {
  id: string; slug: string; title: string; description?: string;
  category?: string; metier?: string; body_html?: string;
  reading_minutes: number; status: string; published_at?: string; updated_at?: string;
  lang?: string; translation_group_id?: string; translated_from?: string;
  linkedin_post_urn?: string | null; linkedin_shared_at?: string | null;
  // Publication programmée (migration 090)
  scheduled_at?: string | null; linkedin_pending_commentary?: string | null; linkedin_share_error?: string | null;
};

// Programmation : saisie et affichage toujours à l'heure de Paris, quel que soit le fuseau
// de l'ordinateur. L'heure part sans fuseau ; le backend la lit à l'heure de Paris.
const PARIS_TZ = "Europe/Paris";

/** ISO (UTC) → valeur d'un champ datetime-local, à l'heure de Paris. */
function toParisInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: PARIS_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** « mar. 24/12 à 08:30 » (heure de Paris). */
function fmtParis(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString("fr-FR", { timeZone: PARIS_TZ, weekday: "short", day: "2-digit", month: "2-digit" });
  const time = d.toLocaleTimeString("fr-FR", { timeZone: PARIS_TZ, hour: "2-digit", minute: "2-digit" });
  return `${day} à ${time}`;
}

/** Même affichage pour une heure saisie (« AAAA-MM-JJTHH:MM », déjà à l'heure de Paris) :
 *  lue comme UTC et formatée en UTC pour ne pas dépendre du fuseau de l'ordinateur. */
function fmtParisInput(value: string): string {
  const d = new Date(`${value}:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString("fr-FR", { timeZone: "UTC", weekday: "short", day: "2-digit", month: "2-digit" });
  const time = d.toLocaleTimeString("fr-FR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
  return `${day} à ${time}`;
}

/** Demain 8 h 30 (heure de Paris) : valeur proposée quand on choisit « Programmé ». */
function defaultScheduleInput(): string {
  return `${toParisInput(new Date(Date.now() + 86_400_000).toISOString()).slice(0, 10)}T08:30`;
}

// Partage sur la page LinkedIn de Klientys (migration 087) : articles FR publiés,
// une seule fois, déclenché à la main — jamais par l'agent de contenu.
type LinkedInStatus = {
  configured: boolean; connected: boolean; redirect_uri?: string;
  days_left?: number | null; expired?: boolean; auto_refresh?: boolean; connected_by?: string | null;
};

const linkedinPostUrl = (urn: string) => `https://www.linkedin.com/feed/update/${urn}/`;

function defaultCommentary(title?: string, description?: string) {
  return [title?.trim(), description?.trim(), "À lire sur le blog Klientys :"].filter(Boolean).join("\n\n");
}

type ArticleContent = { title: string; description?: string | null; body_html?: string | null };

/** Trois textes de post proposés par Gemini à partir de l'article ; un clic en reprend un
 *  dans la zone de texte, où il reste modifiable. Rien n'est publié sans validation. */
function HookSuggestions({ load, onPick, extra }: {
  load: () => Promise<ArticleContent>;
  onPick: (text: string) => void;
  /** Paramètres en plus : { target: "profil", persona } pour le profil personnel. */
  extra?: Record<string, unknown>;
}) {
  const [state, setState] = useState<{ loading: boolean; posts: string[]; error: string; picked: number | null }>(
    { loading: false, posts: [], error: "", picked: null },
  );

  const propose = async () => {
    setState((s) => ({ ...s, loading: true, error: "" }));
    try {
      const article = await load();
      const res = await adminFetch<{ posts: string[] }>("/api/v1/admin/content/blog/linkedin-hooks", {
        method: "POST",
        body: JSON.stringify({
          title: article.title, description: article.description || null, body_html: article.body_html || null, ...extra,
        }),
      });
      setState({ loading: false, posts: res.posts, error: "", picked: null });
    } catch (e: any) {
      setState((s) => ({ ...s, loading: false, error: e.message }));
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" onClick={propose} disabled={state.loading}
          className="px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-50"
          style={{ background: "rgba(221,170,64,0.12)", color: K.gold, border: "1px solid rgba(221,170,64,0.35)" }}>
          {state.loading ? "Rédaction en cours… (10 à 30 s)" : state.posts.length ? "✨ Proposer 3 autres textes" : "✨ Proposer 3 textes"}
        </button>
        <span className="text-[10px]" style={{ color: "rgba(170,189,216,0.4)" }}>
          Rédigés par l&apos;IA à partir de l&apos;article : relisez avant de publier.
        </span>
      </div>
      {state.error && <p className="text-xs" style={{ color: K.danger }}>{state.error}</p>}
      {state.posts.map((text, i) => (
        <div key={i} className="rounded-lg p-2.5 space-y-1.5"
          style={{ background: K.card2, border: `1px solid ${state.picked === i ? K.gold : K.border}` }}>
          <p className="text-xs whitespace-pre-wrap max-h-40 overflow-y-auto" style={{ color: K.text }}>{text}</p>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px]" style={{ color: "rgba(170,189,216,0.4)" }}>{text.length} caractères</span>
            <button type="button" onClick={() => { onPick(text); setState((s) => ({ ...s, picked: i })); }}
              className="text-xs font-medium" style={{ color: state.picked === i ? K.success : K.tealXL }}>
              {state.picked === i ? "Repris ✓" : "Utiliser ce texte"}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// Posts pour le profil LinkedIn personnel du fondateur : rédigés à la première personne,
// copiés puis publiés à la main (l'API LinkedIn n'écrit que sur la page Klientys).
const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL ?? "https://klientys.co").replace(/\/$/, "");
const PERSONA_KEY = "klientys_linkedin_persona";
const DEFAULT_PERSONA =
  "Product Owner / Product Manager, avec une coloration Data & IA. Fondateur de Klientys, logiciel "
  + "tout-en-un (site internet, réservation, gestion des clients, facturation) pour les TPE et PME de tous secteurs.";

/** Lien de l'article suivi dans GA4 : source linkedin, contenu « profil » (≠ « page »). */
const profileLink = (slug: string) => `${SITE_URL}/blog/${slug}?` + new URLSearchParams({
  utm_source: "linkedin", utm_medium: "social", utm_campaign: slug, utm_content: "profil",
}).toString();

function readPersona(): string {
  try { return localStorage.getItem(PERSONA_KEY) || DEFAULT_PERSONA; } catch { return DEFAULT_PERSONA; }
}

function ProfilePostModal({ post, onClose }: { post: BlogPost; onClose: () => void }) {
  const [persona, setPersona] = useState(readPersona);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState<"" | "text" | "link">("");

  const savePersona = (value: string) => {
    setPersona(value);
    try { localStorage.setItem(PERSONA_KEY, value); } catch { /* navigation privée : non mémorisé */ }
  };

  const copy = async (what: "text" | "link") => {
    try {
      await navigator.clipboard.writeText(what === "text" ? text : profileLink(post.slug));
      setCopied(what);
      setTimeout(() => setCopied(""), 2000);
    } catch { /* presse-papiers refusé : le texte reste sélectionnable dans la zone */ }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.6)" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-lg rounded-xl p-5 space-y-3 max-h-[90vh] overflow-y-auto" style={{ background: K.card, border: `1px solid ${K.border}` }}>
        <h3 className="text-sm font-medium" style={{ color: K.text }}>Post pour votre profil LinkedIn</h3>
        <p className="text-xs" style={{ color: K.muted }}>{post.title}</p>
        <p className="text-[11px] leading-relaxed" style={{ color: "rgba(170,189,216,0.55)" }}>
          Rien n&apos;est publié d&apos;ici : copiez le texte et publiez-le depuis votre profil, de préférence quelques
          jours après le post de la page. Mettez le lien de l&apos;article en commentaire plutôt que dans le post.
        </p>
        <Field label="Votre profil — l'IA s'appuie sur cette description et n'invente rien d'autre">
          <textarea {...inp} rows={3} maxLength={600} value={persona} onChange={(e) => savePersona(e.target.value)} />
        </Field>
        <HookSuggestions
          load={() => adminFetch<BlogPost>(`/api/v1/admin/content/blog/${post.id}`)
            .then((p) => ({ title: p.title, description: p.description, body_html: p.body_html }))}
          extra={{ target: "profil", persona }}
          onPick={setText} />
        <textarea {...inp} rows={8} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Choisissez un texte ci-dessus ou écrivez le vôtre." />
        <div className="flex gap-2 flex-wrap justify-end">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs"
            style={{ color: K.muted, border: `1px solid ${K.border}` }}>Fermer</button>
          <button onClick={() => copy("link")} className="px-3 py-1.5 rounded-lg text-xs"
            style={{ color: K.tealXL, border: `1px solid ${K.border}` }} title="Lien suivi dans GA4 (contenu « profil »)">
            {copied === "link" ? "Lien copié ✓" : "Copier le lien (pour le commentaire)"}
          </button>
          <button onClick={() => copy("text")} disabled={!text.trim()}
            className="px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-50" style={{ background: K.teal, color: "#fff" }}>
            {copied === "text" ? "Texte copié ✓" : "Copier le texte"}
          </button>
          <a href="https://www.linkedin.com/feed/?shareActive=true" target="_blank" rel="noopener noreferrer"
            className="px-3 py-1.5 rounded-lg text-xs font-medium" style={{ background: "#0A66C2", color: "#fff" }}>
            Ouvrir LinkedIn
          </a>
        </div>
      </div>
    </div>
  );
}

const POSTS_PER_PAGE = 20;

const LANG_LABELS: Record<string, string> ={ fr: "🇫🇷 FR", en: "🇬🇧 EN", de: "🇩🇪 DE", nl: "🇳🇱 NL" };

type Testimonial = {
  id: string; name: string; role?: string; text: string;
  initials?: string; bg_color: string; text_color: string;
  sort_order: number; active: boolean;
};

const BLANK_POST: Omit<BlogPost, "id" | "updated_at"> = {
  slug: "", title: "", description: "", category: "", metier: "",
  body_html: "", reading_minutes: 5, status: "draft", published_at: "",
};

const BLANK_TESTI: Omit<Testimonial, "id"> = {
  name: "", role: "", text: "", initials: "",
  bg_color: "rgba(13,75,88,.4)", text_color: "var(--l-teal-xl)",
  sort_order: 0, active: true,
};

const STATUS_BADGE: Record<string, { bg: string; color: string }> = {
  published: { bg: "rgba(74,202,122,0.12)", color: "#4ACA7A" },
  draft:     { bg: "rgba(221,170,64,0.12)", color: "#DDAA40" },
  scheduled: { bg: "rgba(125,184,240,0.14)", color: "#7DB8F0" },
};

const STATUS_LABEL: Record<string, string> = { draft: "Brouillon", published: "Publié", scheduled: "Programmé" };

function slugify(s: string) {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 80);
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-xs block mb-1" style={{ color: K.muted }}>{label}</label>
      {children}
    </div>
  );
}

const inp = {
  className: "w-full rounded-lg px-3 py-2 text-sm focus:outline-none",
  style: { background: K.card2, border: `1px solid rgba(170,189,216,0.15)`, color: K.text },
} as const;

export default function ContentPage() {
  const [tab, setTab] = useState<"blog" | "testimonials">("blog");
  const [toast, setToast] = useState("");
  const [toastOk, setToastOk] = useState(true);
  const [busy, setBusy] = useState(false);

  // ── Blog state ──
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [postTotal, setPostTotal] = useState(0);
  const [postPage, setPostPage] = useState(1);
  const [postStatus, setPostStatus] = useState<"" | "draft" | "published" | "scheduled">("");
  // Heure de mise en ligne en cours de saisie (« AAAA-MM-JJTHH:MM », heure de Paris)
  const [scheduleInput, setScheduleInput] = useState("");
  const [postQuery, setPostQuery] = useState("");
  const [editPost, setEditPost] = useState<Partial<BlogPost> | null>(null);
  const [previewHtml, setPreviewHtml] = useState(false);
  const [originalStatus, setOriginalStatus] = useState<string | null>(null);

  // ── LinkedIn ──
  const [li, setLi] = useState<LinkedInStatus | null>(null);
  const [shareChecked, setShareChecked] = useState(true);
  const [shareText, setShareText] = useState<string | null>(null); // null = texte par défaut
  const [shareModal, setShareModal] = useState<{ post: BlogPost; text: string } | null>(null);
  const [profilePost, setProfilePost] = useState<BlogPost | null>(null);

  // ── Testimonials state ──
  const [testis, setTestis] = useState<Testimonial[]>([]);
  const [editTesti, setEditTesti] = useState<Partial<Testimonial> | null>(null);

  const showToast = (msg: string, ok = true) => {
    setToast(msg); setToastOk(ok); setTimeout(() => setToast(""), 3000);
  };

  // Pagination (20 par page, sans body_html) : l'agent ajoute des articles chaque semaine,
  // tout charger d'un coup — corps HTML compris — finissait par alourdir la page.
  const loadPosts = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ page: String(postPage), page_size: String(POSTS_PER_PAGE) });
      if (postStatus) qs.set("status", postStatus);
      if (postQuery.trim()) qs.set("q", postQuery.trim());
      const res = await adminFetch<{ items: BlogPost[]; total: number }>(`/api/v1/admin/content/blog?${qs.toString()}`);
      setPosts(res.items);
      setPostTotal(res.total);
    } catch {}
  }, [postPage, postStatus, postQuery]);

  const loadTestis = useCallback(async () => {
    try { setTestis(await adminFetch("/api/v1/admin/content/testimonials")); } catch {}
  }, []);

  const loadLinkedIn = useCallback(async () => {
    try { setLi(await adminFetch<LinkedInStatus>("/api/v1/admin/linkedin/status")); } catch { setLi(null); }
  }, []);

  useEffect(() => { loadTestis(); loadLinkedIn(); }, [loadTestis, loadLinkedIn]);

  // Articles : recharge à chaque page / filtre ; la recherche texte attend la fin de la frappe.
  useEffect(() => {
    const id = setTimeout(loadPosts, 250);
    return () => clearTimeout(id);
  }, [loadPosts]);

  const postPages = Math.max(1, Math.ceil(postTotal / POSTS_PER_PAGE));

  // Actions d'un article : dans la dernière colonne sur ordinateur, sous le titre sur mobile.
  const postActions = (p: BlogPost) => (
    <>
      {(p.lang ?? "fr") === "fr" && p.status === "published" && (
        <button onClick={() => translatePost(p.id)} disabled={busy}
          className="text-xs" style={{ color: K.gold }} title="Génère des brouillons EN/DE/NL via Gemini">
          🌐 Traduire
        </button>
      )}
      {(p.lang ?? "fr") === "fr" && p.status === "published" && (
        p.linkedin_post_urn ? (
          <a href={linkedinPostUrl(p.linkedin_post_urn)} target="_blank" rel="noopener noreferrer"
            className="text-xs" style={{ color: K.success }} title="Voir le post sur LinkedIn">in ✓</a>
        ) : liReady && (
          // Après un partage programmé en échec, le texte prévu est repris.
          <button onClick={() => setShareModal({ post: p, text: p.linkedin_pending_commentary || defaultCommentary(p.title, p.description) })}
            disabled={busy} className="text-xs" style={{ color: "#4C9BE8" }} title="Partager sur la page LinkedIn">
            in Partager
          </button>
        )
      )}
      {(p.lang ?? "fr") === "fr" && p.status === "published" && (
        // Pas de connexion LinkedIn requise : le texte est copié, puis publié à la main.
        <button onClick={() => setProfilePost(p)} className="text-xs" style={{ color: K.gold }}
          title="Textes à publier depuis votre profil LinkedIn personnel">
          ✨ Profil
        </button>
      )}
      <button onClick={() => editExisting(p.id)} className="text-xs" style={{ color: K.tealXL }}>Éditer</button>
      <button onClick={() => deletePost(p.id)} disabled={busy} className="text-xs" style={{ color: K.danger }}>Supprimer</button>
    </>
  );

  // Retour de l'autorisation LinkedIn (?linkedin=connected|error)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("linkedin");
    if (!result) return;
    if (result === "connected") showToast("Page LinkedIn connectée ✓");
    else showToast(`Connexion LinkedIn refusée : ${params.get("reason") ?? "erreur inconnue"}`, false);
    window.history.replaceState(null, "", "/admin/content");
  }, []);

  const liReady = !!(li?.connected && !li.expired);

  const connectLinkedIn = async () => {
    try {
      const { url } = await adminFetch<{ url: string }>("/api/v1/admin/linkedin/connect", { method: "POST" });
      window.location.href = url;
    } catch (e: any) { showToast(`Erreur : ${e.message}`, false); }
  };

  const disconnectLinkedIn = async () => {
    if (!confirm("Déconnecter la page LinkedIn ? Les articles ne pourront plus y être partagés.")) return;
    try {
      await adminFetch("/api/v1/admin/linkedin/connection", { method: "DELETE" });
      await loadLinkedIn();
    } catch (e: any) { showToast(`Erreur : ${e.message}`, false); }
  };

  /** Partage un article publié ; un échec ne touche pas à l'article. */
  const shareToLinkedIn = async (id: string, commentary: string): Promise<boolean> => {
    try {
      const res = await adminFetch<{ post_url: string }>(`/api/v1/admin/content/blog/${id}/linkedin-share`, {
        method: "POST", body: JSON.stringify({ commentary }),
      });
      showToast("Partagé sur LinkedIn ✓");
      window.open(res.post_url, "_blank", "noopener");
      return true;
    } catch (e: any) {
      showToast(`Article publié, mais le partage LinkedIn a échoué : ${e.message}`, false);
      return false;
    }
  };

  const openEditor = (p: Partial<BlogPost>) => {
    setEditPost(p);
    setPreviewHtml(false);
    setOriginalStatus(p.id ? p.status ?? null : null);
    setScheduleInput(toParisInput(p.scheduled_at));
    // Article déjà programmé : la case et le texte reprennent ce qui a été enregistré.
    const scheduled = p.status === "scheduled";
    setShareChecked(scheduled ? !!p.linkedin_pending_commentary : true);
    setShareText(scheduled ? p.linkedin_pending_commentary ?? null : null);
  };

  const setStatus = (status: string) => {
    setEditPost((p) => ({ ...p, status }));
    if (status === "scheduled" && !scheduleInput) setScheduleInput(defaultScheduleInput());
  };

  /** La liste ne porte pas le corps HTML : on charge l'article complet avant d'éditer,
   *  sinon « Mettre à jour » enregistrerait un corps vide. */
  const editExisting = async (id: string) => {
    try {
      openEditor(await adminFetch<BlogPost>(`/api/v1/admin/content/blog/${id}`));
    } catch (e: any) { showToast(`Erreur : ${e.message}`, false); }
  };

  // La case n'apparaît qu'à la première publication — immédiate ou programmée — d'un article
  // français jamais partagé. Programmé : le partage part à l'heure de mise en ligne.
  const isScheduled = editPost?.status === "scheduled";
  const offerShare = !!(editPost && liReady && (editPost.lang ?? "fr") === "fr"
    && (editPost.status === "published" || isScheduled) && originalStatus !== "published" && !editPost.linkedin_post_urn);

  // ── Blog handlers ──
  const savePost = async () => {
    if (!editPost?.title || !editPost?.slug) { showToast("Titre et slug requis", false); return; }
    if (isScheduled && !scheduleInput) { showToast("Choisissez la date et l'heure de mise en ligne", false); return; }
    setBusy(true);
    try {
      const method = editPost.id ? "PATCH" : "POST";
      const path = editPost.id ? `/api/v1/admin/content/blog/${editPost.id}` : "/api/v1/admin/content/blog";
      const commentary = shareText ?? defaultCommentary(editPost.title, editPost.description);
      const wantsShare = offerShare && shareChecked && commentary.trim().length > 0;
      // Programmé : le texte est enregistré pour plus tard. Si la case n'est pas affichée
      // (connexion LinkedIn expirée entre-temps), on garde le texte déjà enregistré.
      const scheduledCommentary = offerShare ? (wantsShare ? commentary : null) : editPost.linkedin_pending_commentary ?? null;
      const saved = await adminFetch<BlogPost>(path, { method, body: JSON.stringify({
        slug: editPost.slug, title: editPost.title, description: editPost.description || null,
        category: editPost.category || null, metier: editPost.metier || null,
        body_html: editPost.body_html || null, reading_minutes: editPost.reading_minutes || 5,
        status: editPost.status || "draft",
        // Programmé : la date affichée sera celle de la mise en ligne réelle.
        published_at: isScheduled ? null : editPost.published_at || null,
        lang: editPost.lang || "fr",
        scheduled_at: isScheduled ? scheduleInput : null,
        linkedin_commentary: isScheduled ? scheduledCommentary : null,
      }) });
      showToast(isScheduled
        ? `Programmé pour ${fmtParis(saved?.scheduled_at)}${scheduledCommentary ? " · partage LinkedIn prévu" : ""} ✓`
        : editPost.id ? "Article mis à jour ✓" : "Article créé ✓");
      setEditPost(null);
      if (wantsShare && !isScheduled && saved?.id) await shareToLinkedIn(saved.id, commentary);
      await loadPosts();
    } catch (e: any) { showToast(`Erreur : ${e.message}`, false); }
    finally { setBusy(false); }
  };

  const deletePost = async (id: string) => {
    if (!confirm("Supprimer cet article ?")) return;
    setBusy(true);
    try {
      await adminFetch(`/api/v1/admin/content/blog/${id}`, { method: "DELETE" });
      showToast("Article supprimé"); await loadPosts();
    } catch (e: any) { showToast(`Erreur : ${e.message}`, false); }
    finally { setBusy(false); }
  };

  const translatePost = async (id: string) => {
    setBusy(true);
    try {
      const res = await adminFetch<{ created: BlogPost[]; skipped: string[]; failed?: string[] }>(
        `/api/v1/admin/content/blog/${id}/translate`, { method: "POST", body: JSON.stringify({}) }
      );
      const failed = res.failed ?? [];
      if (res.created.length > 0) {
        const ok = `Traduit en ${res.created.map((p) => p.lang?.toUpperCase()).join(", ")} ✓ (brouillons à valider)`;
        showToast(failed.length > 0 ? `${ok} — échec ${failed.map((l) => l.toUpperCase()).join(", ")}, relancez` : ok, failed.length === 0);
      } else {
        showToast("Déjà traduit dans toutes les langues disponibles");
      }
      await loadPosts();
    } catch (e: any) { showToast(`Erreur de traduction : ${e.message}`, false); }
    finally { setBusy(false); }
  };

  // ── Testimonial handlers ──
  const saveTesti = async () => {
    if (!editTesti?.name || !editTesti?.text) { showToast("Nom et texte requis", false); return; }
    setBusy(true);
    try {
      const method = editTesti.id ? "PATCH" : "POST";
      const path = editTesti.id ? `/api/v1/admin/content/testimonials/${editTesti.id}` : "/api/v1/admin/content/testimonials";
      await adminFetch(path, { method, body: JSON.stringify({
        name: editTesti.name, role: editTesti.role || null, text: editTesti.text,
        initials: editTesti.initials || null, bg_color: editTesti.bg_color || BLANK_TESTI.bg_color,
        text_color: editTesti.text_color || BLANK_TESTI.text_color,
        sort_order: editTesti.sort_order ?? 0, active: editTesti.active ?? true,
      }) });
      showToast(editTesti.id ? "Témoignage mis à jour ✓" : "Témoignage ajouté ✓");
      setEditTesti(null);
      await loadTestis();
    } catch (e: any) { showToast(`Erreur : ${e.message}`, false); }
    finally { setBusy(false); }
  };

  const deleteTesti = async (id: string) => {
    if (!confirm("Supprimer ce témoignage ?")) return;
    setBusy(true);
    try {
      await adminFetch(`/api/v1/admin/content/testimonials/${id}`, { method: "DELETE" });
      showToast("Témoignage supprimé"); await loadTestis();
    } catch (e: any) { showToast(`Erreur : ${e.message}`, false); }
    finally { setBusy(false); }
  };

  return (
    <div className="p-4 md:p-8 max-w-6xl">
      {/* Toast */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 text-sm px-4 py-2 rounded-lg shadow-lg"
          style={{ background: toastOk ? K.teal : "#7A1A1A", color: "#fff", border: `1px solid ${toastOk ? K.tealL : K.danger}` }}>
          {toast}
        </div>
      )}

      <div className="mb-6">
        <h1 className="text-xl font-semibold mb-0.5" style={{ color: K.text }}>Contenu</h1>
        <p className="text-sm" style={{ color: K.muted }}>Blog &amp; témoignages de la landing page — sans toucher au code</p>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 p-1 rounded-lg w-fit" style={{ background: "rgba(170,189,216,0.04)" }}>
        {(["blog", "testimonials"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className="px-4 py-1.5 text-xs rounded-md transition-colors capitalize"
            style={tab === t ? { background: "rgba(13,75,88,0.35)", color: "#7DD8E8" } : { color: K.muted }}>
            {t === "blog" ? `Blog (${postTotal})` : `Témoignages (${testis.length})`}
          </button>
        ))}
      </div>

      {/* ── LinkedIn ── */}
      {tab === "blog" && li && (
        <div className="mb-5 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          style={{
            background: K.card,
            border: `1px solid ${li.connected && (li.expired || (li.days_left ?? 99) <= 7) ? "rgba(221,170,64,0.45)" : K.border}`,
          }}>
          <div className="text-xs min-w-0" style={{ color: K.muted }}>
            <span className="font-semibold" style={{ color: "#4C9BE8" }}>LinkedIn</span>{" · "}
            {!li.configured ? (
              <>Non configuré : ajoutez LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET et LINKEDIN_ORGANIZATION_ID sur le backend.</>
            ) : !li.connected ? (
              <>Page non connectée. URL de redirection à déclarer dans l&apos;app LinkedIn : <code className="break-all">{li.redirect_uri}</code></>
            ) : li.expired ? (
              <span style={{ color: K.gold }}>Connexion expirée : reconnectez la page pour partager les articles.</span>
            ) : (
              <>
                Page connectée{li.connected_by ? ` par ${li.connected_by}` : ""} ·{" "}
                <span style={{ color: (li.days_left ?? 99) <= 7 && !li.auto_refresh ? K.gold : K.muted }}>
                  {li.auto_refresh ? "renouvellement automatique" : `expire dans ${li.days_left} j`}
                </span>
              </>
            )}
          </div>
          {li.configured && (
            <div className="flex gap-2 shrink-0">
              <button onClick={connectLinkedIn} className="px-3 py-1.5 rounded-lg text-xs font-medium"
                style={{ background: "#0A66C2", color: "#fff" }}>
                {li.connected ? "Reconnecter" : "Connecter la page LinkedIn"}
              </button>
              {li.connected && (
                <button onClick={disconnectLinkedIn} className="px-3 py-1.5 rounded-lg text-xs"
                  style={{ color: K.muted, border: `1px solid ${K.border}` }}>
                  Déconnecter
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── BLOG ── */}
      {tab === "blog" && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          {/* Liste */}
          <div className="lg:col-span-3">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-medium" style={{ color: K.muted }}>Articles</span>
              <button onClick={() => openEditor({ ...BLANK_POST })}
                className="px-3 py-1.5 rounded-lg text-xs font-medium"
                style={{ background: K.teal, color: "#fff" }}>
                + Nouvel article
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              {([["", "Tous"], ["draft", "Brouillons"], ["scheduled", "Programmés"], ["published", "Publiés"]] as const).map(([value, label]) => (
                <button key={value} onClick={() => { setPostStatus(value); setPostPage(1); }}
                  className="px-3 py-1 rounded-full text-xs"
                  style={postStatus === value
                    ? { background: "rgba(13,75,88,0.45)", color: "#7DD8E8", border: `1px solid ${K.tealL}` }
                    : { color: K.muted, border: `1px solid ${K.border}` }}>
                  {label}
                </button>
              ))}
              <input {...inp} value={postQuery} placeholder="Titre ou slug…"
                onChange={(e) => { setPostQuery(e.target.value); setPostPage(1); }}
                className={`${inp.className} flex-1 min-w-[140px]`} />
            </div>
            <div className="rounded-xl overflow-x-auto" style={{ background: K.card, border: `1px solid ${K.border}` }}>
              {posts.length === 0 ? (
                <p className="p-8 text-center text-sm" style={{ color: "rgba(170,189,216,0.25)" }}>Aucun article</p>
              ) : (
                <table className="w-full sm:min-w-[520px] text-sm">
                  <thead>
                    <tr className="text-xs" style={{ borderBottom: `1px solid ${K.border}`, color: K.muted }}>
                      <th className="text-left px-4 py-3 font-medium">Titre</th>
                      <th className="text-left px-4 py-3 font-medium hidden sm:table-cell">Catégorie</th>
                      <th className="text-left px-4 py-3 font-medium">Statut</th>
                      <th className="px-4 py-3 hidden sm:table-cell" />
                    </tr>
                  </thead>
                  <tbody>
                    {posts.map((p) => {
                      const b = STATUS_BADGE[p.status] ?? STATUS_BADGE.draft;
                      return (
                        <tr key={p.id} style={{ borderBottom: `1px solid rgba(170,189,216,0.04)` }}>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px]" title={p.lang ?? "fr"}>{LANG_LABELS[p.lang ?? "fr"] ?? p.lang}</span>
                              <p className="text-xs font-medium" style={{ color: K.text }}>{p.title}</p>
                            </div>
                            <p className="text-[10px] font-mono mt-0.5" style={{ color: "rgba(170,189,216,0.3)" }}>{p.slug}</p>
                            {/* Mobile : actions sous le titre (la colonne d'actions sortait de l'écran) */}
                            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 sm:hidden">{postActions(p)}</div>
                          </td>
                          <td className="px-4 py-3 text-xs hidden sm:table-cell" style={{ color: K.muted }}>{p.category ?? "—"}</td>
                          <td className="px-4 py-3">
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full whitespace-nowrap" style={{ background: b.bg, color: b.color }}>
                              {STATUS_LABEL[p.status] ?? "Brouillon"}
                            </span>
                            {p.status === "scheduled" && p.scheduled_at && (
                              <p className="text-[10px] mt-1 whitespace-nowrap" style={{ color: "#7DB8F0" }}>{fmtParis(p.scheduled_at)}</p>
                            )}
                            {p.status === "scheduled" && p.linkedin_pending_commentary && (
                              <p className="text-[10px] mt-0.5 whitespace-nowrap" style={{ color: "#4C9BE8" }}>+ post LinkedIn</p>
                            )}
                            {p.linkedin_share_error && !p.linkedin_post_urn && (
                              <p className="text-[10px] mt-1" style={{ color: K.danger }} title={p.linkedin_share_error}>
                                Partage LinkedIn échoué
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right hidden sm:table-cell">
                            <div className="flex items-center gap-3 justify-end whitespace-nowrap">{postActions(p)}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            {postPages > 1 && (
              <div className="flex items-center justify-center gap-3 mt-3 text-xs" style={{ color: K.muted }}>
                <button disabled={postPage <= 1} onClick={() => setPostPage((p) => p - 1)}
                  className="px-3 py-1 rounded-lg disabled:opacity-30" style={{ border: `1px solid ${K.border}` }}>←</button>
                <span>Page {postPage} / {postPages} · {postTotal} article(s)</span>
                <button disabled={postPage >= postPages} onClick={() => setPostPage((p) => p + 1)}
                  className="px-3 py-1 rounded-lg disabled:opacity-30" style={{ border: `1px solid ${K.border}` }}>→</button>
              </div>
            )}
          </div>

          {/* Formulaire */}
          {editPost && (
            <div className="lg:col-span-2">
              <div className="rounded-xl p-5 space-y-3 sticky top-6" style={{ background: K.card, border: `1px solid ${K.border}` }}>
                <div className="flex items-center justify-between mb-1">
                  <h3 className="text-sm font-medium" style={{ color: K.text }}>
                    {editPost.id ? "Modifier l'article" : "Nouvel article"}
                  </h3>
                  <button onClick={() => setEditPost(null)} style={{ color: K.muted }} className="text-xs">✕</button>
                </div>

                <Field label="Titre *">
                  <input {...inp} value={editPost.title ?? ""} onChange={(e) => {
                    const t = e.target.value;
                    setEditPost((p) => ({ ...p, title: t, slug: p?.id ? p.slug : slugify(t) }));
                  }} placeholder="Titre de l'article" />
                </Field>

                <Field label="Slug (URL) *">
                  <input {...inp} value={editPost.slug ?? ""} onChange={(e) =>
                    setEditPost((p) => ({ ...p, slug: slugify(e.target.value) }))} />
                  <p className="text-[10px] mt-1" style={{ color: "rgba(170,189,216,0.3)" }}>
                    /blog/{editPost.slug || "slug-de-larticle"}
                  </p>
                </Field>

                <Field label="Description (extrait)">
                  <textarea {...inp} rows={2} value={editPost.description ?? ""}
                    onChange={(e) => setEditPost((p) => ({ ...p, description: e.target.value }))}
                    placeholder="Court résumé affiché sur la liste du blog" />
                </Field>

                <div className="grid grid-cols-2 gap-2">
                  <Field label="Catégorie">
                    <select {...inp} value={editPost.category ?? ""} onChange={(e) => setEditPost((p) => ({ ...p, category: e.target.value }))}>
                      <option value="">—</option>
                      {BLOG_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </Field>
                  <Field label="Métier">
                    <select {...inp} value={editPost.metier ?? ""} onChange={(e) => setEditPost((p) => ({ ...p, metier: e.target.value }))}>
                      <option value="">—</option>
                      {BLOG_METIERS.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </Field>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Field label="Temps de lecture (min)">
                    <input {...inp} type="number" min={1} max={60} value={editPost.reading_minutes ?? 5}
                      onChange={(e) => setEditPost((p) => ({ ...p, reading_minutes: Number(e.target.value) }))} />
                  </Field>
                  {isScheduled ? (
                    <Field label="Date de publication">
                      <p className="text-[11px] py-2" style={{ color: "rgba(170,189,216,0.45)" }}>
                        Celle de la mise en ligne
                      </p>
                    </Field>
                  ) : (
                    <Field label="Date de publication">
                      <input {...inp} type="date" value={editPost.published_at ?? ""}
                        onChange={(e) => setEditPost((p) => ({ ...p, published_at: e.target.value }))} />
                    </Field>
                  )}
                </div>

                <Field label="Statut">
                  <div className="flex gap-2">
                    {["draft", "scheduled", "published"].map((s) => {
                      const b = STATUS_BADGE[s];
                      return (
                        <button key={s} onClick={() => setStatus(s)}
                          className="flex-1 py-1.5 rounded-lg text-xs transition-colors"
                          style={editPost.status === s
                            ? { background: b.bg, color: b.color, border: `1px solid ${b.color}55` }
                            : { background: "rgba(170,189,216,0.05)", color: K.muted, border: `1px solid ${K.border}` }}>
                          {STATUS_LABEL[s]}
                        </button>
                      );
                    })}
                  </div>
                </Field>

                {isScheduled && (
                  <Field label="Mise en ligne le (heure de Paris)">
                    <input {...inp} type="datetime-local" value={scheduleInput}
                      min={toParisInput(new Date().toISOString())}
                      onChange={(e) => setScheduleInput(e.target.value)} />
                    <p className="text-[10px] mt-1" style={{ color: "rgba(170,189,216,0.4)" }}>
                      L&apos;article passe en ligne au plus tard 5 minutes après cette heure. Pour annuler, repassez-le en brouillon.
                    </p>
                  </Field>
                )}

                <Field label={
                  <div className="flex items-center justify-between">
                    <span>Contenu HTML</span>
                    <button onClick={() => setPreviewHtml((v) => !v)} className="text-[10px]" style={{ color: K.tealXL }}>
                      {previewHtml ? "Éditer" : "Aperçu"}
                    </button>
                  </div> as any
                }>
                  {previewHtml ? (
                    <div className="rounded-lg p-3 text-sm prose prose-invert max-w-none overflow-auto max-h-64"
                      style={{ background: K.card2, border: `1px solid rgba(170,189,216,0.15)`, color: K.text, lineHeight: 1.7 }}
                      dangerouslySetInnerHTML={{ __html: editPost.body_html ?? "<p style='color:rgba(170,189,216,0.3)'>Aucun contenu</p>" }} />
                  ) : (
                    <textarea {...inp} rows={10}
                      value={editPost.body_html ?? ""}
                      onChange={(e) => setEditPost((p) => ({ ...p, body_html: e.target.value }))}
                      placeholder={"<p>Votre contenu ici...</p>\n<h2>Titre de section</h2>\n<p>Paragraphe...</p>\n<ul><li>Point 1</li></ul>"} />
                  )}
                  <p className="text-[10px] mt-1" style={{ color: "rgba(170,189,216,0.25)" }}>
                    Balises supportées : &lt;h2&gt; &lt;h3&gt; &lt;p&gt; &lt;strong&gt; &lt;em&gt; &lt;ul&gt;&lt;li&gt; &lt;a href&gt;
                  </p>
                </Field>

                {offerShare && (
                  <div className="rounded-lg p-3 space-y-2" style={{ background: "rgba(10,102,194,0.08)", border: "1px solid rgba(10,102,194,0.3)" }}>
                    <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: K.text }}>
                      <input type="checkbox" checked={shareChecked} onChange={(e) => setShareChecked(e.target.checked)} />
                      {isScheduled ? "Partager sur la page LinkedIn à la mise en ligne" : "Partager sur la page LinkedIn à la publication"}
                    </label>
                    {shareChecked && (
                      <>
                        <HookSuggestions
                          // L'éditeur peut contenir des modifications non enregistrées : on envoie l'écran.
                          load={async () => ({ title: editPost.title ?? "", description: editPost.description, body_html: editPost.body_html })}
                          onPick={setShareText} />
                        <textarea {...inp} rows={8} maxLength={2500}
                          value={shareText ?? defaultCommentary(editPost.title, editPost.description)}
                          onChange={(e) => setShareText(e.target.value)} />
                        <p className="text-[10px]" style={{ color: "rgba(170,189,216,0.4)" }}>
                          Le lien de l&apos;article (suivi dans GA4 : source « linkedin ») et son image sont ajoutés automatiquement sous ce texte.
                        </p>
                      </>
                    )}
                  </div>
                )}

                <button onClick={savePost} disabled={busy}
                  className="w-full py-2 rounded-xl text-sm font-medium disabled:opacity-50"
                  style={{ background: K.teal, color: "#fff" }}>
                  {busy ? "Enregistrement…"
                    : isScheduled ? (scheduleInput ? `Programmer pour ${fmtParisInput(scheduleInput)}` : "Programmer")
                    : editPost.id ? "Mettre à jour" : "Créer l'article"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── TÉMOIGNAGES ── */}
      {tab === "testimonials" && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          {/* Liste */}
          <div className="lg:col-span-3">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-medium" style={{ color: K.muted }}>Témoignages landing page</span>
              <button onClick={() => setEditTesti({ ...BLANK_TESTI })}
                className="px-3 py-1.5 rounded-lg text-xs font-medium"
                style={{ background: K.teal, color: "#fff" }}>
                + Ajouter
              </button>
            </div>
            <div className="space-y-2">
              {testis.length === 0 ? (
                <p className="py-8 text-center text-sm" style={{ color: "rgba(170,189,216,0.25)" }}>Aucun témoignage</p>
              ) : testis.map((t) => (
                <div key={t.id} className="rounded-xl p-4" style={{ background: K.card, border: `1px solid ${K.border}` }}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
                        style={{ background: t.bg_color, color: t.text_color }}>
                        {t.initials ?? t.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <p className="text-xs font-medium" style={{ color: K.text }}>{t.name}</p>
                        <p className="text-[10px] mb-1" style={{ color: K.muted }}>{t.role}</p>
                        <p className="text-xs italic leading-relaxed" style={{ color: "rgba(170,189,216,0.6)" }}>
                          "{t.text.slice(0, 120)}{t.text.length > 120 ? "…" : ""}"
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] px-1.5 py-0.5 rounded"
                        style={{ background: t.active ? "rgba(74,202,122,0.1)" : "rgba(224,96,96,0.1)", color: t.active ? K.success : K.danger }}>
                        {t.active ? "Visible" : "Masqué"}
                      </span>
                      <button onClick={() => setEditTesti({ ...t })} className="text-xs" style={{ color: K.tealXL }}>Éditer</button>
                      <button onClick={() => deleteTesti(t.id)} disabled={busy} className="text-xs" style={{ color: K.danger }}>✕</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Formulaire témoignage */}
          {editTesti && (
            <div className="lg:col-span-2">
              <div className="rounded-xl p-5 space-y-3 sticky top-6" style={{ background: K.card, border: `1px solid ${K.border}` }}>
                <div className="flex items-center justify-between mb-1">
                  <h3 className="text-sm font-medium" style={{ color: K.text }}>
                    {editTesti.id ? "Modifier le témoignage" : "Nouveau témoignage"}
                  </h3>
                  <button onClick={() => setEditTesti(null)} style={{ color: K.muted }} className="text-xs">✕</button>
                </div>

                {/* Preview */}
                <div className="rounded-xl p-4" style={{ background: "#07222F", border: "1px solid rgba(170,189,216,0.08)" }}>
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold"
                      style={{ background: editTesti.bg_color || BLANK_TESTI.bg_color, color: editTesti.text_color || BLANK_TESTI.text_color }}>
                      {(editTesti.initials || editTesti.name?.slice(0, 2) || "??").toUpperCase()}
                    </div>
                    <div>
                      <p className="text-xs font-semibold" style={{ color: K.text }}>{editTesti.name || "Nom"}</p>
                      <p className="text-[10px]" style={{ color: K.muted }}>{editTesti.role || "Rôle"}</p>
                    </div>
                  </div>
                  <p className="text-xs mt-2 italic" style={{ color: "rgba(170,189,216,0.6)" }}>
                    "{editTesti.text || "Contenu du témoignage…"}"
                  </p>
                </div>

                <Field label="Nom *">
                  <input {...inp} value={editTesti.name ?? ""} placeholder="Marie Dupont"
                    onChange={(e) => setEditTesti((p) => ({ ...p, name: e.target.value }))} />
                </Field>

                <Field label="Rôle / Métier">
                  <input {...inp} value={editTesti.role ?? ""} placeholder="Kinésithérapeute, Lyon"
                    onChange={(e) => setEditTesti((p) => ({ ...p, role: e.target.value }))} />
                </Field>

                <Field label="Texte du témoignage *">
                  <textarea {...inp} rows={4} value={editTesti.text ?? ""}
                    placeholder="Mon activité a triplé depuis que j'utilise Klientys…"
                    onChange={(e) => setEditTesti((p) => ({ ...p, text: e.target.value }))} />
                </Field>

                <div className="grid grid-cols-2 gap-2">
                  <Field label="Initiales (avatar)">
                    <input {...inp} value={editTesti.initials ?? ""} maxLength={3} placeholder="MD"
                      onChange={(e) => setEditTesti((p) => ({ ...p, initials: e.target.value.toUpperCase() }))} />
                  </Field>
                  <Field label="Ordre d'affichage">
                    <input {...inp} type="number" min={0} value={editTesti.sort_order ?? 0}
                      onChange={(e) => setEditTesti((p) => ({ ...p, sort_order: Number(e.target.value) }))} />
                  </Field>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Field label="Couleur fond avatar">
                    <input {...inp} value={editTesti.bg_color ?? BLANK_TESTI.bg_color}
                      placeholder="rgba(13,75,88,.4)"
                      onChange={(e) => setEditTesti((p) => ({ ...p, bg_color: e.target.value }))} />
                  </Field>
                  <Field label="Couleur texte avatar">
                    <input {...inp} value={editTesti.text_color ?? BLANK_TESTI.text_color}
                      placeholder="var(--l-teal-xl)"
                      onChange={(e) => setEditTesti((p) => ({ ...p, text_color: e.target.value }))} />
                  </Field>
                </div>

                <Field label="Visibilité">
                  <div className="flex gap-2">
                    {[true, false].map((v) => (
                      <button key={String(v)} onClick={() => setEditTesti((p) => ({ ...p, active: v }))}
                        className="flex-1 py-1.5 rounded-lg text-xs transition-colors"
                        style={editTesti.active === v
                          ? { background: v ? "rgba(74,202,122,0.15)" : "rgba(224,96,96,0.12)", color: v ? K.success : K.danger, border: `1px solid ${v ? "rgba(74,202,122,0.3)" : "rgba(224,96,96,0.3)"}` }
                          : { background: "rgba(170,189,216,0.05)", color: K.muted, border: `1px solid ${K.border}` }}>
                        {v ? "Visible" : "Masqué"}
                      </button>
                    ))}
                  </div>
                </Field>

                <button onClick={saveTesti} disabled={busy}
                  className="w-full py-2 rounded-xl text-sm font-medium disabled:opacity-50"
                  style={{ background: K.teal, color: "#fff" }}>
                  {busy ? "Enregistrement…" : editTesti.id ? "Mettre à jour" : "Ajouter"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {profilePost && <ProfilePostModal post={profilePost} onClose={() => setProfilePost(null)} />}

      {/* Partage LinkedIn d'un article déjà publié */}
      {shareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.6)" }}
          onClick={(e) => { if (e.target === e.currentTarget && !busy) setShareModal(null); }}>
          <div className="w-full max-w-lg rounded-xl p-5 space-y-3 max-h-[90vh] overflow-y-auto" style={{ background: K.card, border: `1px solid ${K.border}` }}>
            <h3 className="text-sm font-medium" style={{ color: K.text }}>Partager sur la page LinkedIn</h3>
            <p className="text-xs" style={{ color: K.muted }}>{shareModal.post.title}</p>
            <HookSuggestions
              // La liste ne porte pas le corps de l'article : on le charge à la demande.
              load={() => adminFetch<BlogPost>(`/api/v1/admin/content/blog/${shareModal.post.id}`)
                .then((p) => ({ title: p.title, description: p.description, body_html: p.body_html }))}
              onPick={(text) => setShareModal((m) => (m ? { ...m, text } : m))} />
            <textarea {...inp} rows={8} maxLength={2500} value={shareModal.text}
              onChange={(e) => setShareModal((m) => (m ? { ...m, text: e.target.value } : m))} />
            <p className="text-[10px]" style={{ color: "rgba(170,189,216,0.4)" }}>
              Le lien de l&apos;article (suivi dans GA4 : source « linkedin ») et son image sont ajoutés automatiquement.
              Un article ne se partage qu&apos;une fois.
            </p>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setShareModal(null)} disabled={busy} className="px-3 py-1.5 rounded-lg text-xs"
                style={{ color: K.muted, border: `1px solid ${K.border}` }}>Annuler</button>
              <button disabled={busy || !shareModal.text.trim()} className="px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-50"
                style={{ background: "#0A66C2", color: "#fff" }}
                onClick={async () => {
                  setBusy(true);
                  const ok = await shareToLinkedIn(shareModal.post.id, shareModal.text);
                  setBusy(false);
                  if (ok) { setShareModal(null); await loadPosts(); }
                }}>
                {busy ? "Publication…" : "Publier sur LinkedIn"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
