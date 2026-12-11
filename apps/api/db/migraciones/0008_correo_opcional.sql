-- OptimusGym · Migración 0008 · El correo del cliente pasa a ser opcional.
-- El índice único ux_persona_correo se conserva: no se repiten correos, pero varias personas pueden no tener (NULL).
ALTER TABLE persona ALTER COLUMN correo DROP NOT NULL;
