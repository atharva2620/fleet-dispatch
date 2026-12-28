-- Reserve the demo prefix range and continue beyond any pre-existing codes.
CREATE SEQUENCE IF NOT EXISTS fleet_order_code;
SELECT setval('fleet_order_code',greatest(3000,coalesce(max(substring(code from 4)::bigint),0)))
FROM orders WHERE code ~ '^PN-[0-9]+$';
CREATE INDEX IF NOT EXISTS desk_event_cursor ON events(seq) WHERE entity_type IN ('order','assignment');
