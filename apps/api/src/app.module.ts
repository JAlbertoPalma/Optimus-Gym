// MÓDULO RAÍZ: lo carga main.ts.
// En NestJS un "módulo" agrupa controladores y servicios relacionados.
// Aquí se configura la conexión a la base de datos y se registran los módulos de cada funcionalidad.
import 'dotenv/config';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccesoModule } from './acceso/acceso.module';
import { AuthModule } from './auth/auth.module';
import { ClientesModule } from './clientes/clientes.module';
import { PlanesModule } from './planes/planes.module';
import { ReportesModule } from './reportes/reportes.module';
import { SaludController } from './salud/salud.controller';
import { LectorController } from './lector/lector.controller';
import { ZONA_HORARIA } from './comun/zona-horaria';
import { VentasModule } from './ventas/ventas.module';

@Module({
  imports: [
    // Conexión a PostgreSQL con DATABASE_URL del .env.
    // synchronize: false → TypeORM NO modifica las tablas; se crean con las migraciones (db/migraciones).
    // autoLoadEntities: carga las entidades de los módulos (por ahora se usa SQL directo, sin entidades).
    // Esta conexión crea el objeto DataSource que reciben los servicios para hacer consultas.
    // extra.options fija la zona horaria de cada conexión: CURRENT_DATE, now() y los límites del día del reporte
    // (CU-10 RE-05) quedan en la hora local del gimnasio, aunque el servidor de PostgreSQL esté en otra zona.
    TypeOrmModule.forRoot({
      type: 'postgres', url: process.env.DATABASE_URL, synchronize: false, autoLoadEntities: true,
      extra: { options: `-c timezone=${ZONA_HORARIA()}` },
    }),
    // CU-01 Iniciar sesión → registra el guard global que protege todas las rutas (ver auth/auth.module.ts)
    AuthModule,
    // CU-02 Administrar Clientes → ver clientes/clientes.module.ts
    ClientesModule,
    // CU-04 Registrar venta de membresía → ver ventas/ventas.module.ts
    VentasModule,
    // CU-03 Administrar membresías → ver planes/planes.module.ts
    PlanesModule,
    // Saludo del Panel (reconoce al cliente por su huella) → ver acceso/acceso.service.ts
    AccesoModule,
    // CU-10 Generar reporte de ventas → ver reportes/reportes.module.ts
    ReportesModule,
  ],
  // GET /health: sirve para comprobar que la API y la base de datos funcionan
  controllers: [SaludController, LectorController],
})
export class AppModule {}
