import asyncio
import logging
import os
import socket
from functools import wraps
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.interval import IntervalTrigger
from datetime import datetime, timedelta, timezone
from app.core.supabase import get_supabase_admin
from app.services.email import send_appointment_reminder, send_crm_reminder_to_contact, send_monthly_report, get_tenant_brand
from app.services.retention import run_retention_purge

scheduler = AsyncIOScheduler(timezone="Europe/Brussels")
logger = logging.getLogger(__name__)


# ── Rappels de rendez-vous 24h avant ─────────────────────────────────────────

async def send_appointment_reminders() -> None:
    """
    Envoie les rappels 24h avant les RDV confirmés.
    Utilise reminder_sent_at pour éviter les doublons si le job tourne plusieurs fois.
    Migration requise : ALTER TABLE appointment ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ;
    """
    supabase = get_supabase_admin()
    now = datetime.now(timezone.utc)
    window_start = (now + timedelta(hours=23)).isoformat()
    window_end = (now + timedelta(hours=25)).isoformat()

    try:
        result = (
            supabase.table("appointment")
            .select("*, contact(first_name, last_name, email), calendar(tenant_id, tenant(name))")
            .eq("status", "confirmed")
            .is_("reminder_sent_at", "null")
            .gte("scheduled_at", window_start)
            .lte("scheduled_at", window_end)
            .execute()
        )
    except Exception as exc:
        logger.error("Reminder query failed (colonne reminder_sent_at manquante ?): %s", exc)
        return

    for appt in result.data or []:
        contact = appt.get("contact") or {}
        email = contact.get("email")
        if not email:
            continue

        cal = appt.get("calendar") or {}
        tenant_name = cal.get("tenant", {}).get("name", "")
        tenant_id = cal.get("tenant_id", "")
        brand = get_tenant_brand(supabase, tenant_id) if tenant_id else {"primary_color": "", "logo_url": "", "logo_option": "text_only"}
        try:
            await asyncio.to_thread(
                send_appointment_reminder,
                contact_email=email,
                contact_name=f"{contact.get('first_name', '')} {contact.get('last_name', '')}".strip(),
                appointment=appt,
                tenant_name=tenant_name,
                primary_color=brand["primary_color"],
                logo_url=brand["logo_url"],
                logo_option=brand["logo_option"],
            )
            supabase.table("appointment").update(
                {"reminder_sent_at": now.isoformat()}
            ).eq("id", appt["id"]).execute()
            logger.info("Reminder sent for appointment %s", appt["id"])
        except Exception as exc:
            logger.error("Reminder email failed for appt %s: %s", appt.get("id"), exc)


# ── Worker de synthèse — Agent 4 ──────────────────────────────────────────────

async def run_synthesis_worker() -> None:
    """
    Pour chaque tenant actif ayant un agent_config 'assistant_tenant',
    vérifie si le schedule est échu et produit une synthèse des conversations récentes.
    """
    from app.services.llm import summarize_conversations

    sb = get_supabase_admin()
    now = datetime.now(timezone.utc)

    configs_res = (
        sb.table("agent_config")
        .select("id, tenant_id, model, synthesis_schedule_minutes")
        .eq("agent_type", "assistant_tenant")
        .eq("status", "active")
        .execute()
    )

    from app.services.llm import set_ai_context

    for config in configs_res.data or []:
        tenant_id = config["tenant_id"]
        set_ai_context(tenant_id, "synthesis")
        schedule_min = config.get("synthesis_schedule_minutes", 180)
        config_id = config["id"]

        last_res = (
            sb.table("agent_synthesis")
            .select("period_end")
            .eq("tenant_id", tenant_id)
            .order("period_end", desc=True)
            .limit(1)
            .execute()
        )

        if last_res.data:
            raw = last_res.data[0]["period_end"]
            last_end = datetime.fromisoformat(raw)
            if last_end.tzinfo is None:
                last_end = last_end.replace(tzinfo=timezone.utc)
            if (now - last_end).total_seconds() < schedule_min * 60:
                continue
            period_start = last_end
        else:
            period_start = now - timedelta(minutes=schedule_min)

        convs_res = (
            sb.table("conversation")
            .select("id, started_at, message(sender_type, content, sent_at)")
            .eq("tenant_id", tenant_id)
            .gte("started_at", period_start.isoformat())
            .lt("started_at", now.isoformat())
            .execute()
        )

        if not convs_res.data:
            continue

        raw_lines = []
        for conv in convs_res.data:
            for msg in conv.get("message", []):
                sender = msg.get("sender_type", "inconnu")
                raw_lines.append(f"[{sender}] {msg.get('content', '')}")

        if not raw_lines:
            continue

        raw_text = "\n".join(raw_lines)
        try:
            summary = await asyncio.to_thread(
                summarize_conversations, raw_text, config.get("model", "gemini-2.5-flash")
            )
        except Exception as exc:
            logger.error("Synthesis LLM error for tenant %s: %s", tenant_id, exc)
            continue

        sb.table("agent_synthesis").insert({
            "tenant_id": tenant_id,
            "agent_config_id": config_id,
            "content": summary,
            "period_start": period_start.isoformat(),
            "period_end": now.isoformat(),
        }).execute()

        logger.info("Synthesis generated for tenant %s (%d messages)", tenant_id, len(raw_lines))


# ── Relances CRM auto-send ────────────────────────────────────────────────────

async def send_crm_auto_reminders() -> None:
    """
    Chaque matin à 8h : envoie les relances CRM dont auto_send=true et due_date=today.
    Utilise sent_at pour éviter les doublons.
    """
    from app.core.config import settings as cfg

    sb = get_supabase_admin()
    today = datetime.now(timezone.utc).date().isoformat()

    try:
        rows = (
            sb.table("contact_reminder")
            .select(
                "id, note, reminder_type, tenant_id, "
                "contact(first_name, last_name, email), "
                "tenant(name, country, slug, site(site_style))"
            )
            .eq("due_date", today)
            .eq("auto_send", True)
            .eq("done", False)
            .is_("sent_at", "null")
            .execute()
        ).data or []
    except Exception as exc:
        logger.error("CRM auto-reminders query failed: %s", exc)
        return

    for row in rows:
        contact = row.get("contact") or {}
        tenant  = row.get("tenant") or {}
        email   = contact.get("email")
        if not email:
            continue

        sites       = tenant.get("site") or []
        site_style  = (sites[0].get("site_style") or {}) if sites else {}
        slug        = tenant.get("slug", "")
        booking_url = f"{cfg.frontend_url}/{slug}" if slug else ""

        try:
            await asyncio.to_thread(
                send_crm_reminder_to_contact,
                contact_email=email,
                contact_first_name=contact.get("first_name", ""),
                tenant_name=tenant.get("name", ""),
                tenant_country=tenant.get("country", "BE"),
                reminder_type=row.get("reminder_type", "custom"),
                note=row.get("note") or "",
                booking_url=booking_url,
                primary_color=site_style.get("primary_color", ""),
                logo_url=site_style.get("logo_url", ""),
                logo_option=site_style.get("logo_option", "text_only"),
            )
            now = datetime.now(timezone.utc).isoformat()
            sb.table("contact_reminder").update({"sent_at": now}).eq("id", row["id"]).execute()
            logger.info("CRM auto-reminder sent for reminder %s", row["id"])
        except Exception as exc:
            logger.error("CRM auto-reminder failed for %s: %s", row.get("id"), exc)


# ── Rappels expiration trial ─────────────────────────────────────────────────

async def send_trial_reminders() -> None:
    """
    Envoie les rappels d'expiration du trial J-7, J-3, J-1.
    Utilise trial_reminder_log pour éviter les doublons.
    Migration requise : 044_trial_reminder_log.sql
    """
    from app.services.email import send_trial_reminder
    from app.core.config import settings as cfg
    from datetime import date

    sb = get_supabase_admin()
    today = datetime.now(timezone.utc).date()
    TRIAL_DAYS = 14
    THRESHOLDS = {7, 3, 1}

    # Fenêtre normale : tenants créés dans les 21 derniers jours
    normal_start = (today - timedelta(days=21)).isoformat() + "T00:00:00+00:00"
    # Fenêtre extended : trial_extended_until dans les 8 prochains jours
    ext_start = today.isoformat() + "T00:00:00+00:00"
    ext_end   = (today + timedelta(days=8)).isoformat() + "T23:59:59+00:00"

    try:
        res_normal = (
            sb.table("tenant")
            .select("id, name, country, created_at, trial_extended_until, suspended_at, membership(role, app_user(email, first_name))")
            .gte("created_at", normal_start)
            .eq("is_active", True)
            .execute()
        )
        res_extended = (
            sb.table("tenant")
            .select("id, name, country, created_at, trial_extended_until, suspended_at, membership(role, app_user(email, first_name))")
            .gte("trial_extended_until", ext_start)
            .lte("trial_extended_until", ext_end)
            .eq("is_active", True)
            .execute()
        )
        all_tenants = {t["id"]: t for t in (res_normal.data or []) + (res_extended.data or [])}
    except Exception as exc:
        logger.error("Trial reminders: tenant query failed: %s", exc)
        return

    for tenant in all_tenants.values():
        if tenant.get("suspended_at"):
            continue

        # Calcul de la date d'expiration du trial
        try:
            created_date = datetime.fromisoformat(
                tenant["created_at"].replace("Z", "+00:00")
            ).astimezone(timezone.utc).date()
        except Exception:
            continue

        ext_raw = tenant.get("trial_extended_until")
        if ext_raw:
            try:
                ext_date = datetime.fromisoformat(
                    ext_raw.replace("Z", "+00:00")
                ).astimezone(timezone.utc).date()
                trial_end = max(created_date + timedelta(days=TRIAL_DAYS), ext_date)
            except Exception:
                trial_end = created_date + timedelta(days=TRIAL_DAYS)
        else:
            trial_end = created_date + timedelta(days=TRIAL_DAYS)

        days_remaining = (trial_end - today).days
        if days_remaining not in THRESHOLDS:
            continue

        tenant_id = tenant["id"]

        # Pas d'abonnement Stripe actif
        try:
            sub = sb.table("subscription").select("id").eq("tenant_id", tenant_id).in_("status", ["active", "trialing"]).maybe_single().execute()
            if sub.data:
                continue
        except Exception:
            continue

        # Déjà envoyé ?
        try:
            already = sb.table("trial_reminder_log").select("id").eq("tenant_id", tenant_id).eq("days_before", days_remaining).maybe_single().execute()
            if already.data:
                continue
        except Exception as exc_ignored:
            logger.warning("Erreur ignorée : %s", exc_ignored, exc_info=True)

        # Owner
        memberships = tenant.get("membership") or []
        owner = None
        for m in memberships:
            if m.get("role") == "owner" and (m.get("app_user") or {}).get("email"):
                owner = m["app_user"]
                break
        if not owner:
            for m in memberships:
                if (m.get("app_user") or {}).get("email"):
                    owner = m["app_user"]
                    break
        if not owner:
            logger.warning("Trial reminder: no owner email for tenant %s", tenant_id)
            continue

        # Résumé d'activité
        contacts_n = leads_n = appts_n = 0
        try:
            contacts_n = sb.table("contact").select("id", count="exact").eq("tenant_id", tenant_id).execute().count or 0
            leads_n    = sb.table("lead").select("id", count="exact").eq("tenant_id", tenant_id).execute().count or 0
            cal = sb.table("calendar").select("id").eq("tenant_id", tenant_id).maybe_single().execute()
            if cal.data:
                appts_n = sb.table("appointment").select("id", count="exact").eq("calendar_id", cal.data["id"]).execute().count or 0
        except Exception as exc:
            logger.warning("Trial reminder: summary query failed for %s: %s", tenant_id, exc)

        try:
            await asyncio.to_thread(
                send_trial_reminder,
                owner_email=owner["email"],
                owner_name=owner.get("first_name", ""),
                tenant_name=tenant["name"],
                country=tenant.get("country", "BE"),
                days_left=days_remaining,
                summary={"contacts": contacts_n, "leads": leads_n, "appointments": appts_n},
                upgrade_url=f"{cfg.frontend_url}/dashboard/settings?section=abonnement",
            )
            sb.table("trial_reminder_log").insert({"tenant_id": tenant_id, "days_before": days_remaining}).execute()
            logger.info("Trial reminder (%dd) sent → tenant %s", days_remaining, tenant_id)
        except Exception as exc:
            logger.error("Trial reminder failed for tenant %s: %s", tenant_id, exc)


# ── Rapports mensuels analytics ──────────────────────────────────────────────

async def send_monthly_reports() -> None:
    """
    1er du mois à 9h — génère et envoie le rapport analytics PDF
    du mois précédent à tous les tenants actifs (non suspendus, non trial_expired).
    """
    import calendar as _cal
    from app.services.pdf import generate_report_pdf
    from app.core.config import settings as cfg

    sb = get_supabase_admin()
    now = datetime.now(timezone.utc)

    # Fenêtre = mois précédent
    first_this = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    last_prev  = first_this - timedelta(seconds=1)
    first_prev = last_prev.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    since = first_prev.isoformat()
    until = last_prev.isoformat()
    month_label = first_prev.strftime("%B %Y")

    # Tenants actifs avec abonnement (active ou trialing) et owner
    try:
        subs = (
            sb.table("subscription")
            .select("tenant_id")
            .in_("status", ["active", "trialing"])
            .execute()
        )
        tenant_ids = [r["tenant_id"] for r in (subs.data or [])]
    except Exception as exc:
        logger.error("monthly_reports: subscription query failed: %s", exc)
        return

    if not tenant_ids:
        logger.info("monthly_reports: aucun tenant actif ce mois")
        return

    try:
        tenants = (
            sb.table("tenant")
            .select("id, name, country, suspended_at, membership(role, app_user(email, first_name))")
            .in_("id", tenant_ids)
            .eq("is_active", True)
            .execute()
        ).data or []
    except Exception as exc:
        logger.error("monthly_reports: tenant query failed: %s", exc)
        return

    for tenant in tenants:
        if tenant.get("suspended_at"):
            continue

        tenant_id   = tenant["id"]
        tenant_name = tenant.get("name", "Mon établissement")
        country     = tenant.get("country", "BE")

        # Owner
        memberships = tenant.get("membership") or []
        owner = None
        for m in memberships:
            if m.get("role") == "owner" and (m.get("app_user") or {}).get("email"):
                owner = m["app_user"]
                break
        if not owner:
            continue

        # Résumé du mois précédent
        try:
            # Import local pour éviter la dépendance circulaire
            from app.api.v1.analytics import _build_summary
            summary = await _build_summary(sb, tenant_id, since, until)
        except Exception as exc:
            logger.error("monthly_reports: summary failed for %s: %s", tenant_id, exc)
            continue

        # Génération PDF
        try:
            pdf_bytes = generate_report_pdf(
                tenant_name=tenant_name,
                period_label=month_label,
                summary=summary,
            )
        except Exception as exc:
            logger.error("monthly_reports: PDF generation failed for %s: %s", tenant_id, exc)
            continue

        # Envoi email
        try:
            dashboard_url = f"{cfg.frontend_url}/dashboard/analytics"
            await asyncio.to_thread(
                send_monthly_report,
                owner_email=owner["email"],
                owner_name=owner.get("first_name", ""),
                tenant_name=tenant_name,
                country=country,
                month_label=month_label,
                summary=summary,
                pdf_bytes=pdf_bytes,
                dashboard_url=dashboard_url,
            )
            logger.info("monthly_report sent → tenant %s (%s)", tenant_id, month_label)
        except Exception as exc:
            logger.error("monthly_reports: email failed for %s: %s", tenant_id, exc)


# ── Purge RGPD (rétention contacts) ──────────────────────────────────────────

async def run_gdpr_retention_purge() -> None:
    """Anonymise chaque jour les contacts dépassant la durée de rétention configurée par leur tenant."""
    try:
        await asyncio.to_thread(run_retention_purge)
    except Exception as exc:
        logger.error("GDPR retention purge failed: %s", exc)


# ── Suivi du dépassement de quota contacts ───────────────────────────────────

async def update_contact_overage_status() -> None:
    """
    Pour chaque tenant actif, pose tenant.contact_overage_since dès que le nombre de contacts
    dépasse max_contacts (déclenche l'avertissement 3 mois), et le remet à null si redescendu
    sous la limite (le compteur repart à zéro en cas de nouveau dépassement futur).
    Aucune action automatique au-delà de 3 mois — seule une intervention admin manuelle (override) peut restreindre.
    """
    from app.services.contact_limits import get_contact_quota

    sb = get_supabase_admin()
    try:
        tenants = sb.table("tenant").select("id, contact_overage_since").eq("is_active", True).execute().data or []
    except Exception as exc:
        logger.error("update_contact_overage_status: tenant query failed: %s", exc)
        return

    for tenant in tenants:
        tenant_id = tenant["id"]
        try:
            quota = await get_contact_quota(tenant_id)
        except Exception as exc:
            logger.warning("update_contact_overage_status: quota failed for %s: %s", tenant_id, exc)
            continue

        if quota["unlimited"]:
            continue

        is_over = quota["current"] > quota["max_contacts"]
        was_over = tenant.get("contact_overage_since") is not None

        if is_over and not was_over:
            sb.table("tenant").update({"contact_overage_since": datetime.now(timezone.utc).isoformat()}).eq("id", tenant_id).execute()
        elif not is_over and was_over:
            sb.table("tenant").update({"contact_overage_since": None}).eq("id", tenant_id).execute()


async def cancel_abandoned_deposit_bookings() -> None:
    """
    Annule les rendez-vous restés en attente de paiement d'acompte.

    Un RDV créé en `pending_payment` (tunnel PayPal du flux Telegram) dont le
    client n'achève jamais le paiement restait dans cet état indéfiniment, et
    continuait d'occuper le créneau : le contrôle anti-double réservation
    compte tout ce qui n'est pas `cancelled`. Résultat, un abandon de panier
    gelait un créneau à vie.

    Le délai est le même que celui appliqué à la lecture par
    booking._assert_slot_bookable, de sorte que le créneau redevienne
    réservable immédiatement et que la ligne soit nettoyée ensuite.
    """
    from app.api.v1.booking import DEPOSIT_PENDING_TTL_MINUTES

    sb = get_supabase_admin()
    cutoff = (datetime.now(timezone.utc) - timedelta(minutes=DEPOSIT_PENDING_TTL_MINUTES)).isoformat()

    try:
        stale = (
            sb.table("appointment")
            .select("id")
            .eq("status", "pending_payment")
            .lt("created_at", cutoff)
            .limit(500)
            .execute()
        )
    except Exception as exc:
        logger.error("purge pending_payment: lecture echouee: %s", exc)
        return

    rows = stale.data or []
    if not rows:
        return

    ids = [r["id"] for r in rows]
    try:
        # deposit_status repasse à "none" : aucun acompte n'a été encaissé sur
        # ces lignes, les laisser en "pending_payment" brouillerait les
        # statistiques de paiement.
        sb.table("appointment").update({
            "status": "cancelled",
            "deposit_status": "none",
        }).in_("id", ids).execute()
        logger.info("purge pending_payment: %d rendez-vous annules", len(ids))
    except Exception as exc:
        logger.error("purge pending_payment: annulation echouee: %s", exc)


async def import_new_companies() -> None:
    """Prospection : créations d'entreprises de la semaine (API Sirene, migration 086)."""
    from app.services import sirene

    if not sirene.is_configured():
        return
    try:
        await sirene.import_recent(days=8)
    except Exception as exc:
        logger.error("Import SIRENE hebdomadaire échoué : %s", exc, exc_info=True)


async def lookup_prospect_contacts() -> None:
    """Prospects SIRENE de plus de 30 jours sans coordonnées : nouvelle recherche (plafond quotidien)."""
    from app.core.config import settings
    from app.services import prospect_contacts

    if not settings.gemini_api_key:
        return
    try:
        done = await prospect_contacts.run_due_lookups(get_supabase_admin())
        if done:
            logger.info("Coordonnées de prospects : %d recherches", done)
    except Exception as exc:
        logger.error("Recherche de coordonnées planifiée échouée : %s", exc, exc_info=True)


async def publish_scheduled_blog_posts() -> None:
    """Met en ligne les articles du blog programmés arrivés à échéance (migration 090)."""
    from app.services import blog_schedule

    try:
        done = await blog_schedule.publish_due_posts()
        if done:
            logger.info("Blog : %d article(s) programmé(s) mis en ligne", done)
    except Exception as exc:
        logger.error("Publication programmée du blog échouée : %s", exc, exc_info=True)


async def check_linkedin_connection() -> None:
    """Rafraîchit le jeton LinkedIn si possible, sinon alerte l'opérateur 7 jours avant l'expiration."""
    from app.core.urls import default_frontend
    from app.services import linkedin

    if not linkedin.is_configured():
        return
    sb = get_supabase_admin()
    try:
        conn = linkedin.get_connection(sb)
    except Exception as exc:  # migration 087 non appliquée
        logger.warning("LinkedIn : connexion illisible : %s", exc)
        return
    if not conn:
        return
    try:
        await linkedin.access_token(sb)  # rafraîchit à J-7 quand LinkedIn fournit un jeton de rafraîchissement
    except linkedin.LinkedInError:
        pass  # expirée : l'alerte ci-dessous s'en charge
    conn = linkedin.get_connection(sb) or conn
    left = linkedin.days_left(conn.get("expires_at"))
    if left is None or left > 7 or conn.get("expiry_notified_at"):
        return
    try:
        from app.services.email import send_linkedin_expiry_admin
        await asyncio.to_thread(
            send_linkedin_expiry_admin, left, f"{default_frontend()}/admin/content",
        )
        sb.table("linkedin_connection").update(
            {"expiry_notified_at": datetime.now(timezone.utc).isoformat()}
        ).eq("id", 1).execute()
    except Exception as exc:
        logger.warning("LinkedIn : alerte d'expiration non envoyée : %s", exc, exc_info=True)


# ── Exécution unique entre instances ──────────────────────────────────────────

_HOLDER = f"{socket.gethostname()}:{os.getpid()}"


def _claim_lease(job: str, seconds: int) -> bool:
    """Réserve l'exécution de `job` pour `seconds` secondes (migration 082).

    Si la fonction SQL est indisponible (migration non appliquée, base
    injoignable), la tâche s'exécute quand même : un doublon vaut mieux qu'un
    rappel jamais envoyé, et c'est le comportement d'avant le verrou.
    """
    try:
        res = get_supabase_admin().rpc(
            "claim_scheduler_lease", {"p_job": job, "p_holder": _HOLDER, "p_seconds": seconds}
        ).execute()
        return bool(res.data)
    except Exception as exc:
        logger.warning("Bail scheduler %s indisponible, exécution sans verrou : %s", job, exc)
        return True


def _single_instance(job: str, lease_seconds: int):
    """N'exécute la tâche que sur l'instance qui obtient le bail.

    Le bail doit être plus court que l'intervalle de la tâche (sinon la suivante
    serait sautée) et plus long que l'écart d'horloge entre instances.
    """
    def decorator(fn):
        @wraps(fn)
        async def wrapper(*args, **kwargs):
            if not _claim_lease(job, lease_seconds):
                logger.info("Tâche %s déjà prise par une autre instance", job)
                return None
            return await fn(*args, **kwargs)
        return wrapper
    return decorator


_HOUR = 3600
_DAY = 24 * _HOUR


# ── Démarrage / arrêt ─────────────────────────────────────────────────────────

def start_scheduler() -> None:
    # Rappels 24h : vérifie toutes les heures (fenêtre 23h-25h pour absorber les décalages)
    scheduler.add_job(
        _single_instance("appointment_reminders", 50 * 60)(send_appointment_reminders),
        IntervalTrigger(hours=1),
        id="appointment_reminders",
        replace_existing=True,
    )
    # Worker de synthèse : vérifie toutes les 30 min
    scheduler.add_job(
        _single_instance("synthesis_worker", 25 * 60)(run_synthesis_worker),
        IntervalTrigger(minutes=30),
        id="synthesis_worker",
        replace_existing=True,
    )
    # Relances CRM auto-send : chaque jour à 8h00 (Europe/Brussels)
    scheduler.add_job(
        _single_instance("crm_auto_reminders", 20 * _HOUR)(send_crm_auto_reminders),
        "cron",
        hour=8,
        minute=0,
        id="crm_auto_reminders",
        replace_existing=True,
    )
    # Rappels expiration trial J-7, J-3, J-1 : chaque jour à 9h00
    scheduler.add_job(
        _single_instance("trial_reminders", 20 * _HOUR)(send_trial_reminders),
        "cron",
        hour=9,
        minute=0,
        id="trial_reminders",
        replace_existing=True,
    )
    # Rapport analytics mensuel : 1er du mois à 9h30
    scheduler.add_job(
        _single_instance("monthly_reports", 20 * _DAY)(send_monthly_reports),
        "cron",
        day=1,
        hour=9,
        minute=30,
        id="monthly_reports",
        replace_existing=True,
    )
    # Purge RGPD : chaque jour à 3h00 (faible trafic)
    scheduler.add_job(
        _single_instance("gdpr_retention_purge", 20 * _HOUR)(run_gdpr_retention_purge),
        "cron",
        hour=3,
        minute=0,
        id="gdpr_retention_purge",
        replace_existing=True,
    )
    # Suivi du dépassement de quota contacts : chaque jour à 3h30
    scheduler.add_job(
        _single_instance("contact_overage_status", 20 * _HOUR)(update_contact_overage_status),
        "cron",
        hour=3,
        minute=30,
        id="contact_overage_status",
        replace_existing=True,
    )
    # Purge des réservations abandonnées au paiement : toutes les 15 min
    scheduler.add_job(
        _single_instance("abandoned_deposit_bookings", 12 * 60)(cancel_abandoned_deposit_bookings),
        IntervalTrigger(minutes=15),
        id="abandoned_deposit_bookings",
        replace_existing=True,
    )
    # Prospection SIRENE : chaque lundi à 6h00 (créations des 8 derniers jours)
    scheduler.add_job(
        _single_instance("sirene_import", 6 * _DAY)(import_new_companies),
        "cron",
        day_of_week="mon",
        hour=6,
        minute=0,
        id="sirene_import",
        replace_existing=True,
    )
    # Coordonnées des prospects SIRENE (recherche différée) : chaque jour à 7h00
    scheduler.add_job(
        _single_instance("prospect_contact_lookup", 20 * _HOUR)(lookup_prospect_contacts),
        "cron",
        hour=7,
        minute=0,
        id="prospect_contact_lookup",
        replace_existing=True,
    )
    # Articles du blog programmés : toutes les 5 min (mise en ligne + partage LinkedIn)
    scheduler.add_job(
        _single_instance("blog_scheduled_publish", 4 * 60)(publish_scheduled_blog_posts),
        IntervalTrigger(minutes=5),
        id="blog_scheduled_publish",
        replace_existing=True,
    )
    # Connexion LinkedIn (partage du blog) : chaque jour à 9h15
    scheduler.add_job(
        _single_instance("linkedin_connection", 20 * _HOUR)(check_linkedin_connection),
        "cron",
        hour=9,
        minute=15,
        id="linkedin_connection",
        replace_existing=True,
    )
    scheduler.start()


def stop_scheduler() -> None:
    scheduler.shutdown()
