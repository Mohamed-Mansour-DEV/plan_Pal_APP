-- DC-011: classification clarification, override and refresh lifecycle.
--
-- Internal state the deterministic policy needs to re-evaluate a task WITHOUT a
-- provider call, plus the user's clarification answers and the next time-based
-- refresh. This is not part of the DC-002 API contract: GET /tasks/:id still
-- returns the unchanged `classifications` row, so its shape stays exactly
-- `#/$defs/Classification`.
CREATE TABLE classification_inputs (
  task_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  -- From the last provider extraction (DC-009 trace), kept so a refresh needs no new call.
  consequence_times timestamptz[] NOT NULL DEFAULT '{}',
  timing_questions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(timing_questions) = 'array'),
  duration_questions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(duration_questions) = 'array'),
  -- True after the title, notes or consequence changed: the stored evidence no longer matches
  -- the text, so only a new provider extraction (DC-010) may re-evaluate this task.
  evidence_outdated boolean NOT NULL DEFAULT false,
  -- Questions currently blocking the classification; only these can be answered.
  open_questions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(open_questions) = 'array'),
  -- The user's clarification answers (Section 4.4 rule 5 and resolved conflicts).
  no_deadline boolean NOT NULL DEFAULT false,
  no_time_sensitive_consequence boolean NOT NULL DEFAULT false,
  stated_important boolean,
  stated_urgent boolean,
  answered_consequence_at timestamptz,
  -- The user said the date in the text is not the deadline / the consequence is not time-sensitive.
  ignore_text_deadline boolean NOT NULL DEFAULT false,
  ignore_text_consequence boolean NOT NULL DEFAULT false,
  -- Earliest moment the result can change only because time passes (deadline entering the window).
  refresh_due_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, task_id) REFERENCES tasks(owner_id, id) ON DELETE CASCADE
);
CREATE INDEX classification_inputs_refresh_due ON classification_inputs(refresh_due_at) WHERE refresh_due_at IS NOT NULL;
CREATE INDEX classifications_stale ON classifications(owner_id, task_id) WHERE stale;
