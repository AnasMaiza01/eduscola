-- « Fiche d’évaluation signée par l’entreprise (scan) » (feedback #652). Mirrors plugin migration
-- 0020_eval_scan_label_652; only a row still at the shipped label is touched. Idempotent.
UPDATE internships__document_type
   SET label = 'Fiche d’évaluation signée par l’entreprise (scan)',
       label_en = 'Evaluation sheet signed by the company (scan)', updated_at = now()
 WHERE code = 'fiche-eval-scan' AND label = 'Fiche d’évaluation signée (scan)';
