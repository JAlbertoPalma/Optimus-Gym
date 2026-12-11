// SERVICIO DEL SALUDO DEL PANEL. Reúne lo que ya existe: buscar por huella o código (clientes) y estado de membresía (ventas).
// Es SOLO INFORMATIVO: no guarda la visita ni abre el torniquete (eso es del control de acceso, aún sin integrar).
// La pantalla está a la vista de todos, así que solo devuelve lo que se muestra: ni código, ni teléfono, ni motivos de bloqueo.
import { Injectable } from '@nestjs/common';
import { ClientesService } from '../clientes/clientes.service';
import { VentasService } from '../ventas/ventas.service';
import { SaludoDto } from './saludo.dto';

const DIA_MS = 86_400_000;
/** Días de calendario de una fecha a otra ('AAAA-MM-DD'). */
const diasEntre = (desde: string, hasta: string) => Math.round((Date.parse(hasta) - Date.parse(desde)) / DIA_MS);

/** VIGENTE: puede entrar · VENCIDA: ya terminó · SIN_MEMBRESIA: nunca ha tenido · RECEPCION: inactivo o vetado (no se dice por qué). */
type EstadoSaludo = 'VIGENTE' | 'VENCIDA' | 'SIN_MEMBRESIA' | 'RECEPCION';

@Injectable()
export class AccesoService {
  constructor(private readonly clientes: ClientesService, private readonly ventas: VentasService) {}

  async saludo(dto: SaludoDto) {
    const codigo = dto.codigo ?? (await this.clientes.identificarPorHuella({ plantillaBase64: dto.plantillaBase64! })).codigo;
    const c = await this.ventas.estadoCliente(codigo);
    const base = { nombre: c.nombre.trim().split(/\s+/)[0] };
    if (!c.puedeComprar) return { ...base, estado: 'RECEPCION' as EstadoSaludo };

    const m = c.membresiaVigente;
    if (m) return {
      ...base, estado: 'VIGENTE' as EstadoSaludo, plan: m.plan, fechaFin: m.fechaFin,
      diasRestantes: diasEntre(c.hoy, m.fechaFin), // 0 = hoy es el último día
    };
    return c.ultimoFin
      ? { ...base, estado: 'VENCIDA' as EstadoSaludo, fechaFin: c.ultimoFin }
      : { ...base, estado: 'SIN_MEMBRESIA' as EstadoSaludo };
  }
}
