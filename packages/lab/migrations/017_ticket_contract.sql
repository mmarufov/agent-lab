-- NULL keeps historical runs distinct from newly checked candidates.
ALTER TABLE verification_runs ADD COLUMN mapper_contract jsonb;
ALTER TABLE verification_launches ADD COLUMN tool_path text, ADD COLUMN original_source text;
ALTER TABLE verification_proposals ADD COLUMN tool_path text, ADD COLUMN original_source text;
