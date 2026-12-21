--liquibase formatted sql

--changeset vroam:011-fix-upi-id-format-check
--comment: PostgreSQL regex repetition bounds are limited to 255, so the {2,256} quantifier in changeset 006 fails with "invalid repetition count(s)" whenever a UPI ID is written. Replace it with an equivalent check: same characters, exactly one @, and a 2-256 character name part checked with length().
ALTER TABLE public.user_private_details DROP CONSTRAINT user_private_details_upi_id_format;
ALTER TABLE public.user_private_details
    ADD CONSTRAINT user_private_details_upi_id_format
    CHECK (
        upi_id IS NULL
        OR (
            upi_id ~ '^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$'
            AND length(split_part(upi_id, '@', 1)) BETWEEN 2 AND 256
        )
    ) NOT VALID;
--rollback ALTER TABLE public.user_private_details DROP CONSTRAINT user_private_details_upi_id_format;
--rollback ALTER TABLE public.user_private_details ADD CONSTRAINT user_private_details_upi_id_format CHECK (upi_id IS NULL OR upi_id ~ '^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]+$') NOT VALID;
