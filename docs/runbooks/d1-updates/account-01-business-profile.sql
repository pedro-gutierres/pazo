-- Converte respostas antigas em informações livres. Contagem de pessoas e ofertas
-- passam a vir de business_people e do catálogo. Pode rodar novamente após a conversão.
WITH legacy AS (
  SELECT id, business_profile AS profile,
    json_extract(business_profile,'$.in_person_location') AS location,
    EXISTS (SELECT 1 FROM json_each(business_profile,'$.product_delivery') WHERE value='shipping') AS shipping,
    EXISTS (SELECT 1 FROM json_each(business_profile,'$.product_delivery') WHERE value='pickup') AS pickup,
    EXISTS (SELECT 1 FROM json_each(business_profile,'$.offerings') WHERE value='in_person_services') AS in_person,
    EXISTS (SELECT 1 FROM json_each(business_profile,'$.offerings') WHERE value='online_services') AS online,
    EXISTS (SELECT 1 FROM json_each(business_profile,'$.offerings') WHERE value='physical_products') AS physical
  FROM tenants
  WHERE json_valid(business_profile)
    AND (json_type(business_profile,'$.offerings') IS NOT NULL
      OR json_type(business_profile,'$.in_person_location') IS NOT NULL
      OR json_type(business_profile,'$.product_delivery') IS NOT NULL
      OR json_type(business_profile,'$.team_structure') IS NOT NULL)
), converted AS (
  SELECT id, profile,
    CASE WHEN in_person THEN CASE location
      WHEN 'own_place' THEN 'No endereço do negócio.'
      WHEN 'client_place' THEN 'No local do cliente. O negócio não recebe clientes em um endereço fixo.'
      WHEN 'both' THEN 'No endereço do negócio ou no local do cliente.'
    END END AS service_location,
    CASE WHEN physical THEN CASE
      WHEN pickup AND shipping THEN 'Enviamos e também temos retirada no endereço do negócio.'
      WHEN shipping THEN 'Enviamos. Não temos retirada no local.'
      WHEN pickup THEN 'Retirada no endereço do negócio. Não fazemos envio.'
    END END AS delivery,
    (json_type(profile,'$.offerings') IS 'array' AND NOT (in_person AND coalesce(location,'') IN ('own_place','both'))
      AND NOT (physical AND pickup)) AS private_address,
    (json_type(profile,'$.offerings') IS 'array' AND NOT (physical AND shipping)) AS private_delivery_note,
    (json_type(profile,'$.offerings') IS 'array' AND NOT online) AS private_online_note
  FROM legacy
), notes AS (
  SELECT id, profile, private_address, private_delivery_note, private_online_note, service_location, delivery,
    CASE WHEN private_delivery_note THEN '' ELSE trim(coalesce(json_extract(profile,'$.delivery_details'),'')) END AS delivery_note
  FROM converted
), merged AS (
  SELECT id, private_address,
    json_patch(
      profile,
      json_object(
        'service_location_details', coalesce(json_extract(profile,'$.service_location_details'), service_location),
        'delivery_details', CASE
          WHEN delivery IS NOT NULL THEN delivery || CASE WHEN delivery_note='' THEN '' ELSE char(10) || delivery_note END
          WHEN NOT private_delivery_note THEN json_extract(profile,'$.delivery_details')
        END,
        'online_service_details', CASE WHEN NOT private_online_note THEN json_extract(profile,'$.online_service_details') END,
        'internal_address', CASE WHEN private_address THEN json_extract(profile,'$.address') ELSE json_extract(profile,'$.internal_address') END,
        'internal_parking', CASE WHEN private_address THEN json_extract(profile,'$.parking') ELSE json_extract(profile,'$.internal_parking') END,
        'internal_delivery_details', CASE WHEN private_delivery_note THEN json_extract(profile,'$.delivery_details') ELSE json_extract(profile,'$.internal_delivery_details') END,
        'internal_online_service_details', CASE WHEN private_online_note THEN json_extract(profile,'$.online_service_details') ELSE json_extract(profile,'$.internal_online_service_details') END
      )
    ) AS profile
  FROM notes
)
UPDATE tenants
SET business_profile=(
  SELECT json_remove(
    CASE WHEN private_address THEN json_remove(profile,'$.address','$.parking') ELSE profile END,
    '$.team_structure','$.offerings','$.in_person_location','$.product_delivery'
  ) FROM merged WHERE merged.id=tenants.id
)
WHERE id IN (SELECT id FROM merged);
