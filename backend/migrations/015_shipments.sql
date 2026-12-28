ALTER TABLE orders ADD COLUMN shipment jsonb, ADD COLUMN package_photo text, ADD COLUMN delivery_photo text;
-- Demo orders are inserted after migrations on a clean installation.
CREATE FUNCTION demo_shipment(n int) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_build_object('quantity',(ARRAY[1,1,1,1,2,1,1,1,8,1,1,1])[n],
 'weight',(ARRAY[0.5,4,0.3,1,1.2,0.2,2,0.4,5,0.6,2,4])[n],
 'unitPrice',(ARRAY[145,690,320,2499,130,0,920,1800,165,0,860,1450])[n],
 'fare',(ARRAY[49,65,59,85,55,72,95,119,125,92,69,65])[n],
 'payment',CASE WHEN n IN (2,5,12) THEN 'Cash on delivery' ELSE 'Prepaid' END,
 'phone','','notes','')
$$;
UPDATE orders SET shipment=demo_shipment(right(code,2)::int) WHERE idempotency_key LIKE 'demo-PN-21%' AND code ~ '^PN-21(0[1-9]|1[012])$';
