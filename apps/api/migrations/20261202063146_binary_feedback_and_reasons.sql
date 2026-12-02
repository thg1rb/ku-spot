-- +goose Up
ALTER TABLE feedback_submissions
    ADD COLUMN speed_satisfied boolean,
    ADD COLUMN quality_satisfied boolean,
    ADD COLUMN communication_satisfied boolean,
    ADD COLUMN overall_satisfied boolean;
UPDATE feedback_submissions SET
    speed_satisfied = speed_rating >= 4,
    quality_satisfied = quality_rating >= 4,
    communication_satisfied = communication_rating >= 4,
    overall_satisfied = overall_rating >= 4;
ALTER TABLE feedback_submissions
    ALTER COLUMN speed_satisfied SET NOT NULL,
    ALTER COLUMN quality_satisfied SET NOT NULL,
    ALTER COLUMN communication_satisfied SET NOT NULL,
    ALTER COLUMN overall_satisfied SET NOT NULL,
    DROP COLUMN speed_rating,
    DROP COLUMN quality_rating,
    DROP COLUMN communication_rating,
    DROP COLUMN overall_rating;

CREATE TABLE feedback_dissatisfaction_reasons (
    feedback_id uuid NOT NULL REFERENCES feedback_submissions(id) ON DELETE CASCADE,
    dimension text NOT NULL CHECK (dimension IN ('speed', 'quality', 'communication')),
    reason_code text NOT NULL,
    PRIMARY KEY (feedback_id, dimension, reason_code),
    CHECK (
        (dimension = 'speed' AND reason_code IN ('SLOW_REVIEW', 'SLOW_START', 'SLOW_RESOLUTION', 'OTHER')) OR
        (dimension = 'quality' AND reason_code IN ('NOT_FIXED', 'UNTIDY_OR_UNSAFE', 'WRONG_LOCATION_OR_SCOPE', 'RECURRING_ISSUE', 'OTHER')) OR
        (dimension = 'communication' AND reason_code IN ('LACK_OF_UPDATES', 'UNCLEAR_SUMMARY', 'INSUFFICIENT_EVIDENCE', 'UNCLEAR_THREAD_COMMUNICATION', 'OTHER'))
    )
);
CREATE INDEX feedback_dissatisfaction_reasons_dim_code_idx
    ON feedback_dissatisfaction_reasons (dimension, reason_code);

INSERT INTO feedback_dissatisfaction_reasons (feedback_id, dimension, reason_code)
SELECT id, 'speed', 'OTHER' FROM feedback_submissions WHERE NOT speed_satisfied
UNION ALL
SELECT id, 'quality', 'OTHER' FROM feedback_submissions WHERE NOT quality_satisfied
UNION ALL
SELECT id, 'communication', 'OTHER' FROM feedback_submissions WHERE NOT communication_satisfied;

-- +goose Down
ALTER TABLE feedback_submissions
    ADD COLUMN speed_rating smallint CHECK (speed_rating BETWEEN 1 AND 5),
    ADD COLUMN quality_rating smallint CHECK (quality_rating BETWEEN 1 AND 5),
    ADD COLUMN communication_rating smallint CHECK (communication_rating BETWEEN 1 AND 5),
    ADD COLUMN overall_rating smallint CHECK (overall_rating BETWEEN 1 AND 5);
UPDATE feedback_submissions SET
    speed_rating = CASE WHEN speed_satisfied THEN 5 ELSE 1 END,
    quality_rating = CASE WHEN quality_satisfied THEN 5 ELSE 1 END,
    communication_rating = CASE WHEN communication_satisfied THEN 5 ELSE 1 END,
    overall_rating = CASE WHEN overall_satisfied THEN 5 ELSE 1 END;
ALTER TABLE feedback_submissions
    ALTER COLUMN speed_rating SET NOT NULL,
    ALTER COLUMN quality_rating SET NOT NULL,
    ALTER COLUMN communication_rating SET NOT NULL,
    ALTER COLUMN overall_rating SET NOT NULL,
    DROP COLUMN speed_satisfied,
    DROP COLUMN quality_satisfied,
    DROP COLUMN communication_satisfied,
    DROP COLUMN overall_satisfied;
DROP TABLE feedback_dissatisfaction_reasons;
