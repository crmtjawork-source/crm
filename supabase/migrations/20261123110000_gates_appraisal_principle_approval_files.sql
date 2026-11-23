-- Appraisal and principle approval must be uploaded as documents (not just ticked).
-- Data change on stage-gate configuration only (the check turns green once the file is uploaded).
update record_stage_gates set kind = 'file' where label in ('שמאות', 'אישור עקרוני') and kind = 'check';
update stage_gates set kind = 'file' where label in ('שמאות', 'אישור עקרוני') and kind = 'check';
