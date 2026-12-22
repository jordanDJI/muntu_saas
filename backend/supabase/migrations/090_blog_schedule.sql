-- ============================================================
-- Migration 090 — Publication programmée des articles du blog
-- ============================================================
-- Un article en statut « scheduled » est mis en ligne par la tâche
-- `blog_scheduled_publish` (toutes les 5 minutes) quand `scheduled_at` est
-- atteint. `published_at` (date affichée sur l'article) reste une date : elle
-- est posée au moment de la mise en ligne réelle.
--
-- Le partage sur la page LinkedIn peut suivre à la même heure : son texte est
-- gardé dans `linkedin_pending_commentary` jusqu'au partage. En cas d'échec,
-- l'article reste publié et le motif est conservé dans `linkedin_share_error`.

ALTER TABLE blog_post ADD COLUMN IF NOT EXISTS scheduled_at                timestamptz;
ALTER TABLE blog_post ADD COLUMN IF NOT EXISTS linkedin_pending_commentary text;
ALTER TABLE blog_post ADD COLUMN IF NOT EXISTS linkedin_share_error        text;

COMMENT ON COLUMN blog_post.scheduled_at IS
  'Heure de mise en ligne prévue (statut scheduled), en UTC';
COMMENT ON COLUMN blog_post.linkedin_pending_commentary IS
  'Texte du post LinkedIn à publier à la mise en ligne programmée';
COMMENT ON COLUMN blog_post.linkedin_share_error IS
  'Dernier échec du partage LinkedIn programmé (vidé au partage réussi)';

-- La tâche ne lit que les articles programmés arrivés à échéance.
CREATE INDEX IF NOT EXISTS blog_post_scheduled_idx
  ON blog_post (scheduled_at) WHERE status = 'scheduled';
