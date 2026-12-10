// Zona horaria del gimnasio (CU-10 RE-05). Se aplica a cada conexión con PostgreSQL (app.module.ts),
// así "hoy" y los límites de cada día son los de Hermosillo aunque el servidor tenga otra zona.
export const ZONA_HORARIA = () => process.env.ZONA_HORARIA || 'America/Hermosillo';
