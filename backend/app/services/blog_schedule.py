"""
Publication programmée des articles du blog (migration 090).

Un article en statut « scheduled » porte `scheduled_at` (UTC). La tâche
`blog_scheduled_publish` (toutes les 5 minutes) le passe en « published » à
l'échéance et fait ce que fait une publication manuelle : revalidation de
l'article, de la liste du blog et du sitemap, signalement à Google. Si un texte
LinkedIn a été enregistré, l'article est ensuite partagé sur la page Klientys ;
un échec n'annule jamais la publication (motif dans `linkedin_share_error`,
email à l'opérateur).

Règles pures (`parse_schedule`, `paris_date`) testées dans tests/test_blog_schedule.py.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

logger = logging.getLogger(__name__)

PARIS = ZoneInfo("Europe/Paris")
# Une heure saisie à la minute près, enregistrée quelques secondes plus tard,
# ne doit pas être refusée comme « passée ».
PAST_TOLERANCE = timedelta(minutes=1)
BATCH = 20


class ScheduleError(ValueError):
    """Heure de mise en ligne refusée, avec un message lisible par l'opérateur."""


def _parse(value: str) -> datetime:
    dt = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=PARIS)


def parse_schedule(value: str | None, now: datetime | None = None,
                   current: str | None = None) -> datetime:
    """Heure de mise en ligne en UTC. Sans fuseau, elle est lue à l'heure de Paris.

    Une heure passée est refusée, sauf si c'est celle déjà enregistrée : un article
    programmé, réenregistré après son échéance, garde son heure (la tâche le publie
    à son prochain passage)."""
    if not value or not str(value).strip():
        raise ScheduleError("Indiquez la date et l'heure de mise en ligne.")
    try:
        dt = _parse(value).astimezone(timezone.utc)
    except ValueError:
        raise ScheduleError("Date et heure de mise en ligne illisibles.") from None
    now = now or datetime.now(timezone.utc)
    if dt < now - PAST_TOLERANCE and not _same_instant(dt, current):
        raise ScheduleError("Cette heure est déjà passée : choisissez une heure future, ou publiez directement.")
    return dt


def _same_instant(dt: datetime, current: str | None) -> bool:
    if not current:
        return False
    try:
        return abs((_parse(current) - dt).total_seconds()) < 1
    except ValueError:
        return False


def paris_date(dt: datetime) -> str:
    """Date affichée sur l'article : le jour de la mise en ligne, à Paris."""
    return dt.astimezone(PARIS).date().isoformat()


async def publish_due_posts(now: datetime | None = None) -> int:
    """Met en ligne les articles programmés arrivés à échéance. Renvoie leur nombre."""
    # Imports différés : le module est chargé par le scheduler au démarrage.
    from app.api.v1.admin import _blog_path, _revalidate_blog_change
    from app.core.supabase import get_supabase_admin
    from app.core.urls import default_frontend
    from app.services.google_indexing import notify_url_updated

    sb = get_supabase_admin()
    now = now or datetime.now(timezone.utc)
    due = (
        sb.table("blog_post")
        .select("id, slug, lang, title, linkedin_pending_commentary, linkedin_post_urn")
        .eq("status", "scheduled").lte("scheduled_at", now.isoformat())
        .order("scheduled_at").limit(BATCH).execute().data or []
    )
    published = 0
    for post in due:
        # Mise à jour conditionnelle : si l'article a été déprogrammé entre-temps, ou
        # publié par une autre instance, aucune ligne ne revient et on passe.
        claimed = (
            sb.table("blog_post")
            .update({"status": "published", "published_at": paris_date(now), "updated_at": now.isoformat()})
            .eq("id", post["id"]).eq("status", "scheduled").execute().data
        )
        if not claimed:
            continue
        published += 1
        lang = post.get("lang") or "fr"
        path = _blog_path(lang, post["slug"])
        logger.info("Blog : article programmé mis en ligne (%s)", path)
        try:
            await _revalidate_blog_change(path)
            await notify_url_updated(f"{default_frontend()}{path}")
        except Exception:
            logger.warning("Blog : revalidation ou signalement Google échoué (%s)", path, exc_info=True)

        commentary = (post.get("linkedin_pending_commentary") or "").strip()
        if commentary and lang == "fr" and not post.get("linkedin_post_urn"):
            await _share_on_linkedin(sb, post["id"], commentary)
    return published


async def _share_on_linkedin(sb, post_id: str, commentary: str) -> None:
    from app.api.v1.admin_linkedin import share_post
    from app.core.urls import default_frontend

    try:
        await share_post(sb, post_id, commentary)
        logger.info("Blog : article %s partagé sur LinkedIn à sa mise en ligne", post_id)
    except Exception as exc:
        reason = str(getattr(exc, "detail", None) or exc)[:500]
        logger.warning("Blog : partage LinkedIn programmé échoué (article %s) : %s", post_id, reason)
        sb.table("blog_post").update({"linkedin_share_error": reason}).eq("id", post_id).execute()
        try:
            from app.services.email import send_scheduled_share_failed_admin
            row = sb.table("blog_post").select("title").eq("id", post_id).limit(1).execute().data or [{}]
            await asyncio.to_thread(
                send_scheduled_share_failed_admin,
                row[0].get("title") or post_id, reason, f"{default_frontend()}/admin/content",
            )
        except Exception:
            logger.warning("Blog : alerte d'échec LinkedIn non envoyée", exc_info=True)
