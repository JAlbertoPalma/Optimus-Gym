-- OptimusGym · Migración 0007 · Código de cliente de 5 dígitos, solo números (00001 … 99999).
-- Antes: 'OG-00001'. Ahora: '00001'. Se conserva el mismo número, solo se quita el prefijo.

-- 1) Códigos existentes: se quita el prefijo "OG-"
UPDATE persona SET codigo = substring(codigo FROM 4) WHERE codigo LIKE 'OG-%';

-- 2) Nuevo valor por defecto y tope de la secuencia: al pasar de 99999 la BD falla en vez de crear un código de 6 dígitos
ALTER SEQUENCE seq_codigo_persona MAXVALUE 99999 NO CYCLE;
ALTER TABLE persona ALTER COLUMN codigo SET DEFAULT lpad(nextval('seq_codigo_persona')::text, 5, '0');
ALTER TABLE persona ALTER COLUMN codigo TYPE VARCHAR(5);

-- 3) Regla en la BD: exactamente 5 dígitos
ALTER TABLE persona ADD CONSTRAINT ck_persona_codigo CHECK (codigo ~ '^[0-9]{5}$');
